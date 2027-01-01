import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";
import { CLIENT_CAPABILITIES_META_KEY, type McpServer } from "@modelcontextprotocol/server";
import { declaresTasksExtension, type TasksExtension } from "@modelcontextprotocol/server/ext/tasks";
import { CONFIRM_KEY, TASK_TTL_MS, POLL_INTERVAL_MS } from "./tasks";
import { z } from "zod";
import { approvalFields } from "./approval-fields";
import { untrustedData } from "./untrusted-data";
import { env } from "cloudflare:workers";
import { databaseErrorCategory, forTenant, forTenantReportSnapshot, tenantQuery, type TenantQueryValue } from "./postgres";
import { tenantDatabaseRoute, type TenantContext, type TenantEnvelope } from "./tenant";
import { widgetToolMeta } from "./order-widgets";
import { TASK_STATUS_WIDGET_URI } from "./task-widgets";
import { pseudonym, traceReportWorkflow, withSpan } from "./observability";
import { currentPlan } from "./billing";
import { canRunPaidJob } from "./billing-plans";

const PAGE_SIZE = 250;
const APPROVAL_WINDOW_MS = 24 * 60 * 60 * 1000;

const reportStatuses = ["queued", "running", "awaiting_approval", "approval_delivery_pending", "published", "refused", "approval_timed_out", "failed", "awaiting_input", "cancelled"] as const;
type ReportStatus = typeof reportStatuses[number];
type ReportPayload = TenantEnvelope & { runId: string; year: number };
type ApprovalPayload = { approverUserId: string };
type ConfirmationPayload = { confirmed: boolean; userId: string };

type WorkflowInstance = {
  id: string;
  status(): Promise<{ status: string; error?: { name: string; message: string }; output?: unknown }>;
  sendEvent(event: { type: string; payload: unknown }): Promise<void>;
  terminate(): Promise<void>;
};

export type SalesReportWorkflowBinding = {
  create(options: { id: string; params: ReportPayload }): Promise<WorkflowInstance>;
  get(id: string): Promise<WorkflowInstance>;
};

async function ensureWorkflowInstance(workflow: SalesReportWorkflowBinding, runId: string, params: ReportPayload): Promise<WorkflowInstance> {
  try {
    return await traceReportWorkflow("get", () => workflow.get(runId));
  } catch { /* A reserved run has no instance yet, so create it with that same stable ID. */ }
  try {
    return await traceReportWorkflow("create", () => workflow.create({ id: runId, params }));
  } catch (createError) {
    // A create response can be lost after Cloudflare accepted it; confirm by the deterministic ID before declaring failure.
    try { return await traceReportWorkflow("get", () => workflow.get(runId)); } catch { throw createError; }
  }
}

// Why: A module-level `new Date()` evaluates to 1970 during Worker startup, so keep the schema static and check the current year per request.
// Kyun: Module-level `new Date()` Worker startup par 1970 deta hai, is liye schema static rakhein aur current year request ke waqt check karein.
// Does: Allows a wide year range in the schema; the handler rejects future years with a clear message.
// Kya karta hai: Schema mein wide year range rakhta hai; handler future years ko clear message ke sath reject karta hai.
// If removed: A static maximum can drift, or a startup-time date breaks every report year.
// Agar hata dein: Static maximum purana ho sakta hai, ya startup-time date har report year ko tor sakti hai.
const startInput = z.strictObject({
  year: z.number().int().min(2000).max(2100),
  idempotencyKey: z.string().trim().min(8).max(128).regex(/^[A-Za-z0-9._:-]+$/),
});
const statusInput = z.strictObject({
  runId: z.string().uuid(),
  dimension: z.enum(["month", "product", "customer"]).optional(),
  page: z.number().int().min(1).max(10000).default(1),
});
const approvalInput = z.strictObject({ runId: z.string().uuid() });

// Why: Polling clients need a clear step, safe error, and bounded result instead of raw report JSON.
// Kyun: Polling client ko raw report JSON ke bajaye step, safe error aur chhota result chahiye.
// Does: Validates the status fields returned to the signed-in caller.
// Kya karta hai: Signed-in caller ko milne wale status fields validate karta hai.
// If removed: Clients cannot reliably tell progress, failure, or the final short summary apart.
// Agar hata dein: Client progress, failure aur final short summary ko reliably alag nahi samjhega.
const reportToolOutput = z.object({
  runId: z.string(), status: z.enum(reportStatuses), currentStage: z.string(), currentStep: z.string(),
  year: z.number().int(), error: z.string().nullable(),
  summary: z.object({
    revenueUsd: z.string(), monthCount: z.number().int().nonnegative(),
    productCount: z.number().int().nonnegative(), customerCount: z.number().int().nonnegative(),
  }).nullable(),
  results: z.array(z.object({ id: z.string(), label: z.string(), total: z.string() })).max(50),
  dimension: z.enum(["month", "product", "customer"]).nullable(),
  page: z.number().int().positive().nullable(), nextPage: z.number().int().positive().nullable(),
  message: z.string(),
});

type ReportRow = Record<string, unknown> & {
  run_id: string; starter_user_id: string; report_year: number; status: ReportStatus;
  current_stage: string; approval_expires_at: string | null; approved_by: string | null;
  summary: Record<string, unknown> | null; failure_message: string | null; prepared_at: string | null;
};

function reportContext(payload: ReportPayload, role: "member" | "admin", tier: "shared" | "enterprise"): TenantContext {
  return { orgId: payload.orgId, userId: payload.userId, role, tier, requestId: payload.requestId };
}

async function currentTenant(payload: ReportPayload): Promise<TenantContext | null> {
  const membership = await env.AUTH_DB.prepare(
    "SELECT role FROM member WHERE userId = ?1 AND organizationId = ?2 LIMIT 1",
  ).bind(payload.userId, payload.orgId).first<{ role: string }>();
  if (membership?.role !== "member" && membership?.role !== "admin") return null;
  const route = await env.AUTH_DB.prepare(
    "SELECT tier, bindingName FROM tenantDatabase WHERE organizationId = ?1 LIMIT 1",
  ).bind(payload.orgId).first<{ tier: string; bindingName: string }>();
  const tier = route?.tier === "enterprise" ? "enterprise" : "shared";
  if (route && (route.tier !== tier || route.bindingName !== (tier === "enterprise" ? "ENTERPRISE_HYPERDRIVE" : "HYPERDRIVE"))) return null;
  const tenant = reportContext(payload, membership.role, tier);
  const database = tenantDatabaseRoute(tenant, dbBindings());
  if (!database || !canRunPaidJob(await currentPlan(tenant, database))) return null;
  return tenant;
}

function dbBindings() {
  const withEnterprise = env as Env & { ENTERPRISE_HYPERDRIVE?: Hyperdrive };
  return { shared: env.HYPERDRIVE, enterprise: withEnterprise.ENTERPRISE_HYPERDRIVE, viaHyperdrive: env.DATABASE_MODE === "production" };
}

function declaresElicitationExtension(ctx: { mcpReq?: { envelope?: Record<string, unknown> } }): boolean {
  const capabilities = ctx.mcpReq?.envelope?.[CLIENT_CAPABILITIES_META_KEY];
  if (!capabilities || typeof capabilities !== "object" || Array.isArray(capabilities)) return false;
  const extensions = (capabilities as Record<string, unknown>).extensions;
  return Boolean(extensions && typeof extensions === "object" && !Array.isArray(extensions)
    && Object.hasOwn(extensions, "io.modelcontextprotocol/elicitation"));
}

async function tenantQueryRows<T extends Record<string, unknown>>(
  tenant: TenantContext,
  sql: string,
  values: TenantQueryValue[],
): Promise<T[]> {
  const route = tenantDatabaseRoute(tenant, dbBindings());
  if (!route) throw new Error("The company's database route is unavailable.");
  return forTenant({ connectionString: route.connectionString, orgId: tenant.orgId, viaHyperdrive: route.viaHyperdrive, onError: () => {} }, async (client) => {
    const result = await tenantQuery<T>(
      { connectionString: route.connectionString, orgId: tenant.orgId, viaHyperdrive: route.viaHyperdrive, onError: () => {} },
      client, sql, values,
    );
    return result.rows;
  });
}

async function withReportTransaction<T>(tenant: TenantContext, work: Parameters<typeof forTenantReportSnapshot<T>>[1]): Promise<T> {
  const route = tenantDatabaseRoute(tenant, dbBindings());
  if (!route) throw new Error("The company's database route is unavailable.");
  return forTenantReportSnapshot({ ...route, orgId: tenant.orgId, onError: () => {} }, work);
}

async function recordTerminal(
  tenant: TenantContext,
  runId: string,
  status: Extract<ReportStatus, "refused" | "approval_timed_out" | "failed">,
  reason: string,
): Promise<void> {
  await tenantQueryRows(tenant,
    `UPDATE sales.reports SET status = $2, current_stage = $2, failure_message = $3, updated_at = now()
     WHERE org_id = $1 AND run_id = $4 AND status IN ('queued','running','awaiting_approval','approval_delivery_pending') RETURNING run_id`,
    [tenant.orgId, status, reason, runId]);
}

export class SalesReportWorkflow extends WorkflowEntrypoint<Env, ReportPayload> {
  async run(event: WorkflowEvent<ReportPayload>, step: WorkflowStep): Promise<{ runId: string; outcome: string }> {
    return withSpan("workflow.sales_report.run", {
      "workflow.name": "sales-report",
      "tenant": pseudonym(event.payload.orgId),
    }, async () => {
    const payload = event.payload;
    let tenant = await currentTenant(payload);
    if (!tenant) throw new NonRetryableError("The report starter is no longer a member of this company.");

    // Why: A very large report waits for a Tasks client's confirmation before reading any orders.
    // Kyun: Bara report kisi bhi order ko parhne se pehle Tasks client ki tasdeeq ka intezar karta hai.
    // Does: Hibernates on step.waitForEvent until tasks/update sends the durable confirmation.
    // Agar hata dein: Unconfirmed large reports could spend time and money without permission.
    const needsConfirmation = await step.do("check-large-report-confirmation", { retries: { limit: 3, delay: "10 seconds" } }, async () => {
      tenant = await currentTenant(payload);
      if (!tenant) throw new NonRetryableError("The report starter is no longer a member of this company.");
      const rows = await tenantQueryRows<{ status: ReportStatus }>(tenant,
        "SELECT status FROM sales.reports WHERE org_id = $1 AND run_id = $2", [tenant.orgId, payload.runId]);
      return rows[0]?.status === "awaiting_input";
    });
    if (needsConfirmation) {
      let confirmation: ConfirmationPayload;
      try {
        confirmation = (await step.waitForEvent<ConfirmationPayload>("wait-for-large-report-confirmation", {
          type: "confirm-large-report", timeout: "24 hours",
        })).payload;
      } catch {
        await step.do("record-confirmation-timeout", async () => {
          await tenantQueryRows(tenant!, `UPDATE sales.reports SET status = 'cancelled', current_stage = 'cancelled', updated_at = now()
            WHERE org_id = $1 AND run_id = $2 AND status IN ('awaiting_input','running')`, [tenant!.orgId, payload.runId]);
        });
        return { runId: payload.runId, outcome: "cancelled" };
      }
      const confirmed = await step.do("record-large-report-confirmation", async () => {
        tenant = await currentTenant(payload);
        if (!tenant) return false;
        // Why: The answer must come from the same company+user who started the task.
        // Does: Refuses a different user, and cancels with a clear reason if the starter was removed.
        if (confirmation.userId !== payload.userId) {
          await tenantQueryRows(tenant, `
            UPDATE sales.reports SET status = 'cancelled', current_stage = 'cancelled',
              failure_message = 'The confirmation did not come from the user who started this task.', updated_at = now()
            WHERE org_id = $1 AND run_id = $2 AND status IN ('awaiting_input','running')`,
          [tenant.orgId, payload.runId]);
          return false;
        }
        const starter = await env.AUTH_DB.prepare("SELECT role FROM member WHERE userId = ?1 AND organizationId = ?2 LIMIT 1")
          .bind(payload.userId, payload.orgId).first<{ role: string }>();
        if (starter?.role !== "member" && starter?.role !== "admin") {
          await tenantQueryRows(tenant, `
            UPDATE sales.reports SET status = 'cancelled', current_stage = 'cancelled',
              failure_message = 'The user who started this task is no longer a member of this company; the task was cancelled.', updated_at = now()
            WHERE org_id = $1 AND run_id = $2 AND status IN ('awaiting_input','running')`,
          [tenant.orgId, payload.runId]);
          return false;
        }
        const allowed = confirmation.confirmed;
        await tenantQueryRows(tenant, `
          UPDATE sales.reports SET status = $3, current_stage = $4, failure_message = $5, updated_at = now()
          WHERE org_id = $1 AND run_id = $2 AND status IN ('awaiting_input','running')`,
        [tenant.orgId, payload.runId, allowed ? "running" : "cancelled",
          allowed ? "read-year-orders-in-pages" : "cancelled",
          allowed ? null : "Large report was declined by the user who started the task."]);
        return allowed;
      });
      if (!confirmed) return { runId: payload.runId, outcome: "cancelled" };
    }

    try {
      // Why: A year can exceed one query, and retries must use one consistent set of orders.
      // Kyun: Saal ka data aik query se bara ho sakta hai, aur retry ko aik hi snapshot chahiye.
      // Does: Copies 250 orders at a time into Neon, then commits a completion marker with the pages.
      // Kya karta hai: 250 orders ke pages Neon mein rakhta hai aur completion marker sath commit karta hai.
      // If removed: Changed orders or a retry could produce incomplete or mixed-year totals.
      // Agar hata dein: Badlay hue orders ya retry se totals adhooray ya mixed ho sakte hain.
      await step.do("read-year-orders-in-pages", { retries: { limit: 3, delay: "10 seconds", backoff: "exponential" }, timeout: "10 minutes" }, async () => {
        tenant = await currentTenant(payload);
        if (!tenant) throw new NonRetryableError("The report starter is no longer a member of this company.");
        // Why: A long page scan must show its current step before its snapshot transaction commits.
        // Kyun: Lambi page scan ka step snapshot transaction commit se pehle dikhna chahiye.
        // Does: Marks the read step active; setting the same stage again on retry is harmless.
        // Kya karta hai: Read step active mark karta hai; retry par wahi stage dobara set karna safe hai.
        // If removed: A running report could appear queued for the entire scan.
        // Agar hata dein: Running report poori scan ke dauran queued nazar aa sakti hai.
        await tenantQueryRows(tenant,
          `UPDATE sales.reports SET status = 'running', current_stage = 'read-year-orders-in-pages', failure_message = NULL, updated_at = now()
           WHERE org_id = $1 AND run_id = $2 AND status IN ('queued','running') AND source_prepared_at IS NULL`,
          [tenant.orgId, payload.runId]);
        await withReportTransaction(tenant, async (client) => {
          const report = await tenantQuery<{ status: ReportStatus; source_prepared_at: string | null }>(
            { connectionString: "", orgId: tenant!.orgId, onError: () => {} }, client,
            "SELECT status, source_prepared_at FROM sales.reports WHERE org_id = $1 AND run_id = $2 FOR UPDATE", [tenant!.orgId, payload.runId]);
          if (report.rows[0]?.source_prepared_at) return;
          if (!report.rows[0] || !["queued", "running"].includes(report.rows[0].status)) {
            throw new NonRetryableError("The report is no longer eligible for preparation.");
          }
          const start = `${payload.year}-01-01`;
          const end = `${payload.year + 1}-01-01`;
          let afterSoldAt: string | null = null;
          let afterOrderId: string | null = null;
          let pageNumber = 0;
          for (;;) {
            const page: { rows: Array<{ order_id: string; sold_at: string }> } = await tenantQuery<{ order_id: string; sold_at: string }>(
              { connectionString: "", orgId: tenant!.orgId, onError: () => {} }, client, `
                SELECT o.order_id, o.sold_at::text AS sold_at FROM sales.orders o
                WHERE o.org_id = $1 AND o.sold_at >= ($2::date::timestamp AT TIME ZONE 'UTC')
                  AND o.sold_at < ($3::date::timestamp AT TIME ZONE 'UTC')
                  AND ($4::timestamptz IS NULL OR (o.sold_at, o.order_id) > ($4::timestamptz, $5::text))
                ORDER BY o.sold_at, o.order_id LIMIT ${PAGE_SIZE}
              `, [tenant!.orgId, start, end, afterSoldAt, afterOrderId]);
            if (!page.rows.length) break;
            const orderIds = page.rows.map((row) => row.order_id);
            if (!await currentTenant(payload)) throw new NonRetryableError("The report starter lost company membership during the order scan.");
            await tenantQuery({ connectionString: "", orgId: tenant!.orgId, onError: () => {} }, client, `
              INSERT INTO sales.report_source_lines
                (org_id, run_id, page_number, source_row_id, item_no, order_id, sold_at,
                 customer_id, customer_name, product_id, product_name, line_total)
              SELECT $1, $2, $3, i.source_row_id, i.item_no, o.order_id, o.sold_at,
                c.customer_id, c.name, p.product_id, p.name, (i.quantity * i.unit_price)::numeric(20,2)
              FROM sales.orders o
              JOIN sales.order_items i ON i.org_id = o.org_id AND i.order_id = o.order_id
              JOIN sales.customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
              JOIN sales.products p ON p.org_id = i.org_id AND p.product_id = i.product_id
              WHERE o.org_id = $1 AND o.order_id = ANY($4::text[])
            `, [tenant!.orgId, payload.runId, pageNumber, orderIds]);
            const last = page.rows[page.rows.length - 1]!;
            // Keep Postgres microseconds: Date.toISOString() truncates the keyset cursor to milliseconds.
            afterSoldAt = last.sold_at;
            afterOrderId = last.order_id;
            pageNumber++;
          }
          await tenantQuery({ connectionString: "", orgId: tenant!.orgId, onError: () => {} }, client,
            `UPDATE sales.reports SET status = 'running', current_stage = 'compute-month-product-customer-totals', source_prepared_at = now(), failure_message = NULL, updated_at = now()
             WHERE org_id = $1 AND run_id = $2 AND status IN ('queued','running')`, [tenant!.orgId, payload.runId]);
        });
      });

      // Why: Raw lines must become month, product, and customer totals without a partial replay.
      // Kyun: Raw lines se month, product aur customer totals partial retry ke baghair banana hain.
      // Does: Replaces all page totals and marks them prepared in one Neon transaction.
      // Kya karta hai: Tamam page totals replace karke prepared marker aik transaction mein save karta hai.
      // If removed: A retried aggregation could leave duplicated or stale totals.
      // Agar hata dein: Retry par totals duplicate ya puranay reh sakte hain.
      await step.do("compute-month-product-customer-totals", { retries: { limit: 3, delay: "10 seconds", backoff: "exponential" }, timeout: "3 minutes" }, async () => {
        tenant = await currentTenant(payload);
        if (!tenant) throw new NonRetryableError("The report starter is no longer a member of this company.");
        await withReportTransaction(tenant, async (client) => {
          const report = await tenantQuery<{ status: ReportStatus; source_prepared_at: string | null; prepared_at: string | null }>(
            { connectionString: "", orgId: tenant!.orgId, onError: () => {} }, client,
            "SELECT status, source_prepared_at, prepared_at FROM sales.reports WHERE org_id = $1 AND run_id = $2 FOR UPDATE", [tenant!.orgId, payload.runId]);
          if (report.rows[0]?.prepared_at) return;
          if (report.rows[0]?.status !== "running" || !report.rows[0].source_prepared_at) {
            throw new NonRetryableError("The order snapshot is not ready for aggregation.");
          }
          if (!await currentTenant(payload)) throw new NonRetryableError("The report starter lost company membership before aggregation.");
          await tenantQuery({ connectionString: "", orgId: tenant!.orgId, onError: () => {} }, client,
            "DELETE FROM sales.report_page_totals WHERE org_id = $1 AND run_id = $2", [tenant!.orgId, payload.runId]);
          await tenantQuery({ connectionString: "", orgId: tenant!.orgId, onError: () => {} }, client, `
            INSERT INTO sales.report_page_totals (org_id, run_id, page_number, dimension, item_key, label, total)
            SELECT org_id, run_id, page_number, 'month',
              to_char(sold_at AT TIME ZONE 'UTC', 'YYYY-MM'),
              to_char(sold_at AT TIME ZONE 'UTC', 'YYYY-MM'), sum(line_total)
            FROM sales.report_source_lines WHERE org_id = $1 AND run_id = $2
            GROUP BY org_id, run_id, page_number, to_char(sold_at AT TIME ZONE 'UTC', 'YYYY-MM')
            UNION ALL
            SELECT org_id, run_id, page_number, 'product', product_id, product_name, sum(line_total)
            FROM sales.report_source_lines WHERE org_id = $1 AND run_id = $2
            GROUP BY org_id, run_id, page_number, product_id, product_name
            UNION ALL
            SELECT org_id, run_id, page_number, 'customer', customer_id, customer_name, sum(line_total)
            FROM sales.report_source_lines WHERE org_id = $1 AND run_id = $2
            GROUP BY org_id, run_id, page_number, customer_id, customer_name
          `, [tenant!.orgId, payload.runId]);
          await tenantQuery({ connectionString: "", orgId: tenant!.orgId, onError: () => {} }, client,
            "DELETE FROM sales.report_source_lines WHERE org_id = $1 AND run_id = $2", [tenant!.orgId, payload.runId]);
          await tenantQuery({ connectionString: "", orgId: tenant!.orgId, onError: () => {} }, client,
            `UPDATE sales.reports SET current_stage = 'save-report-to-neon', prepared_at = now(), updated_at = now()
             WHERE org_id = $1 AND run_id = $2 AND status = 'running'`, [tenant!.orgId, payload.runId]);
        });
      });

      // Why: The report owner needs durable results even if the Workflow restarts.
      // Kyun: Workflow restart ho to bhi user ke report results Neon mein rehne chahiye.
      // Does: Saves a compact summary on the owner's report row and opens a fixed approval window.
      // Kya karta hai: User ki report row mein summary aur fixed approval deadline save karta hai.
      // If removed: Results stay unpublished and a retry cannot recover the saved report state.
      // Agar hata dein: Results publish nahi honge aur retry saved report state recover nahi kar sakega.
      const summary = await step.do("save-report-to-neon", { retries: { limit: 3, delay: "10 seconds", backoff: "exponential" }, timeout: "3 minutes" }, async () => {
        tenant = await currentTenant(payload);
        if (!tenant) throw new NonRetryableError("The report starter is no longer a member of this company.");
        const rows = await tenantQueryRows<{ dimension: string; grand_total: string; item_count: number }>(tenant!, `
          SELECT dimension, sum(total)::numeric(20,2)::text AS grand_total,
            count(DISTINCT item_key)::integer AS item_count
          FROM sales.report_page_totals WHERE org_id = $1 AND run_id = $2
          GROUP BY dimension ORDER BY dimension
        `, [tenant!.orgId, payload.runId]);
        const compact = Object.fromEntries(rows.map((row) => [row.dimension, { total: row.grand_total, itemCount: row.item_count }]));
        const monthTotal = String((compact.month as { total?: string } | undefined)?.total ?? "0.00");
        if (!await currentTenant(payload)) throw new NonRetryableError("The report starter lost company membership before saving the report.");
        const saved = await tenantQueryRows<{ run_id: string }>(tenant!, `
          UPDATE sales.reports SET status = 'awaiting_approval', current_stage = 'wait-for-report-approval',
            approval_expires_at = COALESCE(approval_expires_at, now() + interval '24 hours'), summary = $3::jsonb, failure_message = NULL, updated_at = now()
          WHERE org_id = $1 AND run_id = $2 AND status = 'running' AND prepared_at IS NOT NULL RETURNING run_id
        `, [tenant!.orgId, payload.runId, JSON.stringify({ revenueUsd: monthTotal, dimensions: compact })]);
        if (!saved.length) {
          const existing = (await tenantQueryRows<{ status: ReportStatus; summary: { revenueUsd?: string } | null }>(tenant!,
            "SELECT status, summary FROM sales.reports WHERE org_id = $1 AND run_id = $2", [tenant!.orgId, payload.runId]))[0];
          if (existing?.summary && ["awaiting_approval", "approval_delivery_pending", "published"].includes(existing.status)) {
            return { revenueUsd: String(existing.summary.revenueUsd ?? "0.00") };
          }
          throw new NonRetryableError("The report is no longer eligible for approval.");
        }
        return { revenueUsd: monthTotal };
      });

      // Why: A report must wait for a real company admin's decision, with a finite deadline.
      // Kyun: Report ko asli company admin ke faislay ka intezar aur deadline chahiye.
      // Does: Hibernates the instance without running CPU, then resumes on approval or times out after 24 hours.
      // Kya karta hai: Instance CPU chalaye baghair wait karti hai; approval par resume ya 24 ghantay baad timeout hota hai.
      // If removed: Reports could publish without approval or wait forever.
      // Agar hata dein: Reports approval ke baghair publish ho sakti hain ya hamesha wait karengi.
      const expiryRow = (await tenantQueryRows<{ approval_expires_at: string | null }>(tenant!,
        "SELECT approval_expires_at FROM sales.reports WHERE org_id = $1 AND run_id = $2", [tenant!.orgId, payload.runId]))[0];
      const approvalDeadline = expiryRow?.approval_expires_at ? Date.parse(expiryRow.approval_expires_at) : 0;
      let approval: ApprovalPayload;
      try {
        // Why: Cloudflare returns an event wrapper, while approval checks need its payload.
        // Kyun: Cloudflare event wrapper deta hai, aur approval ko us ka payload chahiye.
        // Does: Reads the approver ID from the durable event payload.
        // Kya karta hai: Durable event payload se approver ka ID leta hai.
        // If removed: The approver ID is missing and publishing cannot verify approval.
        // Agar hata dein: Approver ID nahi milega aur publish se pehle approval verify nahi hoga.
        approval = (await step.waitForEvent<ApprovalPayload>("wait-for-report-approval", { type: "approve-report", timeout: "24 hours" })).payload;
      } catch (error) {
        if (Date.now() < approvalDeadline) throw error;
        await step.do("record-approval-timeout", async () => {
          await recordTerminal(tenant!, payload.runId, "approval_timed_out", "No admin approval arrived before the 24-hour deadline.");
        });
        return { runId: payload.runId, outcome: "approval_timed_out" };
      }

      // Why: An admin or starter can lose company access while the Workflow is waiting.
      // Kyun: Intezar ke dauran admin ya starter ki company access khatam ho sakti hai.
      // Does: Checks both current roles immediately before the conditional publish write.
      // Kya karta hai: Conditional publish write se foran pehle dono ke current roles check karta hai.
      // If removed: An old approval could publish a report after either person lost access.
      // Agar hata dein: Access khatam hone ke baad bhi purana approval report publish kar sakta hai.
      const outcome = await step.do("publish-approved-report", async () => {
        // Why: The status tool should show publication only after the approval event arrives.
        // Kyun: Status tool ko publish step approval event aane ke baad hi dikhana chahiye.
        // Does: Advances this run's visible step; repeating the same update is harmless.
        // Kya karta hai: Is run ka visible step aagay karta hai; wahi update dobara safe hai.
        // If removed: An approved run may still appear to be delivering its event.
        // Agar hata dein: Approved run ab bhi event deliver karte hue nazar aa sakta hai.
        await tenantQueryRows(tenant!,
          `UPDATE sales.reports SET current_stage = 'publish-approved-report', updated_at = now()
           WHERE org_id = $1 AND run_id = $2 AND status = 'approval_delivery_pending'`,
          [tenant!.orgId, payload.runId]);
        const report = await tenantQueryRows<ReportRow>(tenant!,
          `SELECT run_id, starter_user_id, report_year, status, current_stage, approval_expires_at, approved_by, summary, failure_message, prepared_at
           FROM sales.reports WHERE org_id = $1 AND run_id = $2`, [tenant!.orgId, payload.runId]);
        const row = report[0];
        if (!row) throw new NonRetryableError("The report no longer exists in this company.");
        if (row.status === "published") return "published";
        if (row.status === "refused" || row.status === "approval_timed_out") return row.status;
        if (row.status !== "approval_delivery_pending" || !row.approved_by || row.approved_by !== approval.approverUserId) {
          await recordTerminal(tenant!, payload.runId, "refused", "Approval event did not match the admin who claimed this report.");
          return "refused";
        }
        if (!row.approval_expires_at || Date.now() >= Date.parse(row.approval_expires_at)) {
          await recordTerminal(tenant!, payload.runId, "approval_timed_out", "Approval arrived after the report deadline.");
          return "approval_timed_out";
        }
        const approver = await env.AUTH_DB.prepare("SELECT role FROM member WHERE userId = ?1 AND organizationId = ?2 LIMIT 1")
          .bind(row.approved_by, tenant!.orgId).first<{ role: string }>();
        const starter = await env.AUTH_DB.prepare("SELECT role FROM member WHERE userId = ?1 AND organizationId = ?2 LIMIT 1")
          .bind(row.starter_user_id, tenant!.orgId).first<{ role: string }>();
        if (approver?.role !== "admin") {
          await recordTerminal(tenant!, payload.runId, "refused", "The approver is no longer an admin of this company.");
          return "refused";
        }
        if (starter?.role !== "member" && starter?.role !== "admin") {
          await recordTerminal(tenant!, payload.runId, "refused", "The report starter is no longer a member of this company.");
          return "refused";
        }
        const published = await tenantQueryRows<{ run_id: string }>(tenant!, `
          UPDATE sales.reports SET status = 'published', current_stage = 'published', updated_at = now()
          WHERE org_id = $1 AND run_id = $2 AND status = 'approval_delivery_pending' AND approved_by = $3 RETURNING run_id
        `, [tenant!.orgId, payload.runId, row.approved_by]);
        if (published.length) return "published";
        const latest = (await tenantQueryRows<{ status: ReportStatus }>(tenant!,
          "SELECT status FROM sales.reports WHERE org_id = $1 AND run_id = $2", [tenant!.orgId, payload.runId]))[0];
        if (latest && ["published", "refused", "approval_timed_out"].includes(latest.status)) return latest.status;
        throw new Error("The report status changed before publication; retry the publish step.");
      });
      return { runId: payload.runId, outcome: `${outcome}:${summary.revenueUsd}` };
    } catch (error) {
      try {
        await step.do("record-report-failure", { retries: { limit: 5, delay: "10 seconds", backoff: "exponential" } }, async () => {
          await recordTerminal(tenant!, payload.runId, "failed", databaseErrorCategory(error) === "timeout" ? "Report processing timed out after retries." : "Report processing failed after retries.");
        });
      } catch { /* If Neon is unavailable, status lookup will use the authorized Cloudflare instance state. */ }
      // A Workflow engine may record an unhandled exception. Database errors can include
      // query values or connection details, so expose only a fixed failure category.
      throw new NonRetryableError("Sales report workflow failed.");
    }
    });
  }
}

function safeMessage(status: ReportStatus, stored: string | null): string {
  if (stored) return stored;
  if (status === "published") return "The report is published and available to company members.";
  if (status === "awaiting_approval" || status === "approval_delivery_pending") return "An admin approval is required before the report is available to everyone.";
  if (status === "approval_timed_out") return "The approval window expired; start a new report if it is still needed.";
  if (status === "awaiting_input") return "Confirm the large report before it runs.";
  if (status === "cancelled") return "The report was cancelled.";
  if (status === "failed") return "The report could not be completed; check configuration and start a new run.";
  return "The report is being prepared.";
}

function reportMessage(status: ReportStatus, stored: string | null) {
  return safeMessage(status, stored);
}

export function registerSalesReportTools(
  server: McpServer,
  tenant: TenantContext,
  workflow: SalesReportWorkflowBinding,
  tasksExtension: TasksExtension,
) {
  type PollableReportResult = {
    content: Array<{ type: "text"; text: string }>;
    isError?: boolean;
    structuredContent?: { runId: string; status: ReportStatus; message: string };
  };
  // Both public tools use this one idempotent Workflow starter. The gateway has
  // already consumed the GENERATE confirmation before either handler runs.
  let startPollableReport: (raw: z.infer<typeof startInput>) => Promise<PollableReportResult>;
  server.registerTool("generate_sales_report", {
    title: "Generate a sales report as an MCP task",
    description: "Start a durable year-end sales report. Clients declaring MCP Tasks receive a task handle; other clients receive a run ID to poll with get_report_status. The report starts after GENERATE confirmation in either mode.",
    inputSchema: startInput.safeExtend(approvalFields),
    // Why: A task handle outlives this call, so a plain tool that cannot track it is not useful.
    // Kyun: Task handle is call se zyada waqt rehta hai, is liye simple tool ka fayda nahi.
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    // Why: The TaskStatus widget follows this task from working to the saved report.
    // Does: Links the tool result to the widget resource the client loads.
    _meta: widgetToolMeta(TASK_STATUS_WIDGET_URI),
  }, async (raw, ctx) => {
    if (!declaresTasksExtension(ctx)) {
      return startPollableReport(raw);
    }
    const input = startInput.parse(raw);
    if (input.year > new Date().getUTCFullYear()) {
      return { isError: true, content: [{ type: "text", text: "The report year cannot be later than the current UTC year." }] };
    }
    const active = await env.AUTH_DB.prepare("SELECT role FROM member WHERE userId = ?1 AND organizationId = ?2 LIMIT 1")
      .bind(tenant.userId, tenant.orgId).first<{ role: string }>();
    if (active?.role !== "member" && active?.role !== "admin") {
      return { isError: true, content: [{ type: "text", text: "Your company membership is no longer active." }] };
    }
    const scoped: TenantContext = { ...tenant, role: active.role };
    const route = tenantDatabaseRoute(scoped, dbBindings());
    if (!route) return { isError: true, content: [{ type: "text", text: "The company's database route is unavailable." }] };

    const counted = await tenantQueryRows<{ order_count: number; covered_months: number }>(scoped, `
      SELECT count(*)::integer AS order_count,
             count(DISTINCT to_char(sold_at AT TIME ZONE 'UTC', 'YYYY-MM'))::integer AS covered_months
      FROM sales.orders
      WHERE org_id = $1 AND sold_at >= ($2::date::timestamp AT TIME ZONE 'UTC')
        AND sold_at < ($3::date::timestamp AT TIME ZONE 'UTC')`,
    [scoped.orgId, `${input.year}-01-01`, `${input.year + 1}-01-01`]);
    const orderCount = Number(counted[0]?.order_count ?? 0);
    const coveredMonths = Number(counted[0]?.covered_months ?? 0);
    // Why: A large report (more than a year of orders at the page size) can take long and cost more.
    // Does: Requires an explicit confirmation before the Workflow reads any orders.
    const large = orderCount > PAGE_SIZE;
    if (large && !declaresElicitationExtension(ctx)) {
      return { isError: true, content: [{ type: "text", text: `This report covers ${orderCount} orders across ${coveredMonths} months. Your client must declare the elicitation extension to confirm a large report; otherwise use start_sales_report.` }] };
    }

    const candidateId = crypto.randomUUID();
    const params: ReportPayload = { orgId: scoped.orgId, userId: scoped.userId, requestId: scoped.requestId, runId: candidateId, year: input.year };
    const inserted = await tenantQueryRows<{ run_id: string }>(scoped, `
      INSERT INTO sales.reports (org_id, run_id, starter_user_id, idempotency_key, report_year, status, current_stage)
      VALUES ($1,$2,$3,$4,$5,'queued','queued')
      ON CONFLICT (org_id, starter_user_id, idempotency_key) DO NOTHING RETURNING run_id
    `, [scoped.orgId, candidateId, scoped.userId, input.idempotencyKey, input.year]);
    const existing = inserted[0] ? null : (await tenantQueryRows<{ run_id: string; report_year: number; status: ReportStatus }>(scoped,
      "SELECT run_id, report_year, status FROM sales.reports WHERE org_id = $1 AND starter_user_id = $2 AND idempotency_key = $3",
      [scoped.orgId, scoped.userId, input.idempotencyKey]))[0];
    if (existing && existing.report_year !== input.year) {
      return { isError: true, content: [{ type: "text", text: "This idempotency key was already used for another year. Choose a new key." }] };
    }
    const runId = inserted[0]?.run_id ?? existing?.run_id;
    if (!runId) {
      return { isError: true, content: [{ type: "text", text: "The report could not be reserved. Retry with the same idempotency key." }] };
    }
    const runParams: ReportPayload = { ...params, runId };

    if (large) {
      await tenantQueryRows(scoped, `
        UPDATE sales.reports SET status = 'awaiting_input', current_stage = 'wait-for-large-report-confirmation',
          failure_message = NULL, updated_at = now()
        WHERE org_id = $1 AND run_id = $2 AND status = 'queued'`, [scoped.orgId, runId]);
    }

    const inputRequests = large ? {
      [CONFIRM_KEY]: {
        method: "elicitation/create",
        params: {
          message: `This report covers ${orderCount} orders across ${coveredMonths} months and is large enough to need confirmation before it runs. It may take longer and cost more. Confirm to generate it, or decline to cancel.`,
          requestedSchema: {
            type: "object",
            properties: { confirmLargeReport: { type: "boolean", description: `Confirm generation of this large report (${orderCount} orders across ${coveredMonths} months).` } },
            required: ["confirmLargeReport"],
          },
        },
      },
    } : {};

    // Why: Create the durable Workflow first so every returned task handle has an instance to poll.
    // Kyun: Har task handle ke saath poll karne ke liye instance ho, is liye pehle Workflow create karte hain.
    let instance: WorkflowInstance;
    try {
      instance = await ensureWorkflowInstance(workflow, runId, runParams);
    } catch {
      await tenantQueryRows(scoped, `UPDATE sales.reports SET status = 'failed', current_stage = 'failed',
        failure_message = 'Workflow launch failed; retry with the same idempotency key.', updated_at = now()
        WHERE org_id = $1 AND run_id = $2`, [scoped.orgId, runId]).catch(() => {});
      return { isError: true, content: [{ type: "text", text: "Workflow launch failed. Retry using the same idempotency key." }] };
    }

    try {
      return await tasksExtension.create(ctx, {
        ttlMs: TASK_TTL_MS,
        pollIntervalMs: POLL_INTERVAL_MS,
        context: { runId, starterUserId: scoped.userId, toolName: "generate_sales_report", inputRequests },
      });
    } catch {
      await traceReportWorkflow("terminate", () => instance.terminate()).catch(() => {});
      await tenantQueryRows(scoped, `UPDATE sales.reports SET status = 'failed', current_stage = 'failed',
        failure_message = 'Task creation failed; retry with the same idempotency key.', updated_at = now()
        WHERE org_id = $1 AND run_id = $2`, [scoped.orgId, runId]).catch(() => {});
      return { isError: true, content: [{ type: "text", text: "The task handle could not be created. Retry using the same idempotency key." }] };
    }
  });

  server.registerTool("start_sales_report", {
    title: "Start a year-end sales report",
    _meta: widgetToolMeta(TASK_STATUS_WIDGET_URI),
    description: "Start a durable report for one UTC calendar year. Returns a run ID immediately; use get_report_status to check progress. Reuse idempotencyKey if the request outcome is uncertain.",
    inputSchema: startInput.safeExtend(approvalFields),
    outputSchema: z.object({ runId: z.string(), status: z.enum(reportStatuses), message: z.string() }),
    // Why: Starting a run writes one reserved row, while the required key makes retries safe.
    // Kyun: Run start karna row likhta hai, aur required key retry ko safe banati hai.
    // Does: Marks this tool as additive, idempotent, and limited to our own service.
    // Kya karta hai: Tool ko additive, idempotent aur apni service tak limited batata hai.
    // If removed: MCP clients may treat a safe retry as an unknown destructive action.
    // Agar hata dein: MCP client safe retry ko unknown destructive action samajh sakta hai.
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, startPollableReport = async (raw) => {
    const input = startInput.parse(raw);
    if (input.year > new Date().getUTCFullYear()) {
      return { isError: true, content: [{ type: "text", text: "The report year cannot be later than the current UTC year." }] };
    }
    const active = await env.AUTH_DB.prepare("SELECT role FROM member WHERE userId = ?1 AND organizationId = ?2 LIMIT 1")
      .bind(tenant.userId, tenant.orgId).first<{ role: string }>();
    if (active?.role !== "member" && active?.role !== "admin") return { isError: true, content: [{ type: "text", text: "Your company membership is no longer active." }] };
    const ctx: TenantContext = { ...tenant, role: active.role };
    const route = tenantDatabaseRoute(ctx, dbBindings());
    if (!route) return { isError: true, content: [{ type: "text", text: "The company's database route is unavailable." }] };
    const candidateId = crypto.randomUUID();
    const params: ReportPayload = { orgId: ctx.orgId, userId: ctx.userId, requestId: ctx.requestId, runId: candidateId, year: input.year };
    const inserted = await tenantQueryRows<{ run_id: string }>(ctx, `
      INSERT INTO sales.reports (org_id, run_id, starter_user_id, idempotency_key, report_year, status, current_stage)
      VALUES ($1,$2,$3,$4,$5,'queued','queued') ON CONFLICT (org_id, starter_user_id, idempotency_key) DO NOTHING RETURNING run_id
    `, [ctx.orgId, candidateId, ctx.userId, input.idempotencyKey, input.year]);
    const existing = inserted[0] ? null : (await tenantQueryRows<{ run_id: string; report_year: number; status: ReportStatus }>(ctx,
      "SELECT run_id, report_year, status FROM sales.reports WHERE org_id = $1 AND starter_user_id = $2 AND idempotency_key = $3",
      [ctx.orgId, ctx.userId, input.idempotencyKey]))[0];
    if (existing && existing.report_year !== input.year) return { isError: true, content: [{ type: "text", text: "This idempotency key was already used for another year. Choose a new key." }] };
    const runId = inserted[0]?.run_id ?? existing?.run_id;
    if (!runId) return { isError: true, content: [{ type: "text", text: "The report could not be reserved. Retry with the same idempotency key." }] };
    const runParams = { ...params, runId };
    try {
      await ensureWorkflowInstance(workflow, runId, runParams);
    } catch {
      try { await tenantQueryRows(ctx, "UPDATE sales.reports SET current_stage='queued', failure_message='Workflow launch failed; retry with the same idempotency key.', updated_at=now() WHERE org_id=$1 AND run_id=$2 AND status='queued'", [ctx.orgId, runId]); } catch { /* Keep the row reserved; the same key can retry launch. */ }
      return { isError: true, content: [{ type: "text", text: "Workflow launch failed. Retry using the same idempotency key." }] };
    }
    return { content: [{ type: "text", text: `Sales report started. Run ID: ${runId}` }], structuredContent: { runId, status: existing?.status ?? "queued", message: "Check progress with get_report_status." } };
  });

  server.registerTool("get_report_status", {
    title: "Check a sales report",
    description: "For a year-end report's status and saved monthly figures in one composed card, use show_sales_dashboard view reports. Use this standalone tool for a specific report's current step, safe error, and short summary. Drafts are visible to the starter and company admins; published results are visible to active company members.",
    inputSchema: statusInput,
    outputSchema: reportToolOutput,
    // Why: Checking report status only reads verified company data and Workflow state.
    // Kyun: Report status dekhna sirf verified company data aur Workflow state parhta hai.
    // Does: Tells MCP clients that polling is read-only and safe to repeat.
    // Kya karta hai: MCP client ko batata hai ke polling read-only aur repeat karna safe hai.
    // If removed: A client may ask for write approval on every status poll.
    // Agar hata dein: Client har status poll par write approval mang sakta hai.
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (raw) => {
    const input = statusInput.parse(raw);
    const active = await env.AUTH_DB.prepare("SELECT role FROM member WHERE userId = ?1 AND organizationId = ?2 LIMIT 1")
      .bind(tenant.userId, tenant.orgId).first<{ role: string }>();
    if (active?.role !== "member" && active?.role !== "admin") return { isError: true, content: [{ type: "text", text: "The report was not found." }] };
    const ctx: TenantContext = { ...tenant, role: active.role };
    let rows: ReportRow[];
    try {
      rows = await tenantQueryRows<ReportRow>(ctx,
        `SELECT run_id, starter_user_id, report_year, status, current_stage, approval_expires_at, approved_by, summary, failure_message, prepared_at
         FROM sales.reports WHERE org_id = $1 AND run_id = $2`, [ctx.orgId, input.runId]);
    } catch {
      return { isError: true, content: [{ type: "text", text: "Report status is temporarily unavailable. Retry shortly." }] };
    }
    const row = rows[0];
    if (!row || (row.starter_user_id !== ctx.userId && active.role !== "admin" && row.status !== "published")) return { isError: true, content: [{ type: "text", text: "The report was not found." }] };
    // Why: Cloudflare may finish with an error before Neon records it, but polling must stay read-only.
    // Kyun: Cloudflare error Neon se pehle aa sakta hai, magar polling read-only rehni chahiye.
    // Does: Shows a safe terminal error for an unfinished row without changing saved report state.
    // Kya karta hai: Unfinished row par safe terminal error dikhata hai, saved state nahi badalta.
    // If removed: A stopped run could look stuck, or a status read could quietly write to Neon.
    // Agar hata dein: Ruka hua run stuck lagega, ya status read chupke se Neon mein likhega.
    let effective = row.status;
    let platformState: string | null = null;
    try {
      const instance = await traceReportWorkflow("get", () => workflow.get(row.run_id));
      platformState = (await traceReportWorkflow("status", () => instance.status())).status;
    } catch { /* Retained Neon state remains authoritative after Cloudflare retention expires. */ }
    const platformFailed = (platformState === "errored" || platformState === "terminated") &&
      ["queued", "running", "awaiting_approval", "approval_delivery_pending"].includes(row.status);
    if (platformFailed) effective = "failed";

    const selected = input.dimension;
    let results: Array<{ id: string; label: string; total: string }> = [];
    let nextPage: number | null = null;
    if (selected && effective === "published") {
      const data = await tenantQueryRows<{ id: string; label: string; total: string }>(ctx, `
        SELECT item_key AS id, label, sum(total)::numeric(20,2)::text AS total
        FROM sales.report_page_totals WHERE org_id = $1 AND run_id = $2 AND dimension = $3
        GROUP BY item_key, label ORDER BY sum(total) DESC, item_key ASC LIMIT 51 OFFSET $4
      `, [ctx.orgId, row.run_id, selected, (input.page - 1) * 50]);
      results = data.slice(0, 50);
      if (data.length > 50) nextPage = input.page + 1;
    }
    // Why: Stored JSON can grow later; status should only reveal the report's headline totals.
    // Kyun: Saved JSON baad mein bara ho sakta hai; status mein sirf mukhtasar totals chahiye.
    // Does: Returns revenue and dimension counts after preparation, plus a separate safe error.
    // Kya karta hai: Preparation ke baad revenue aur counts, aur alag safe error deta hai.
    // If removed: Callers receive unbounded report data or must infer failures from prose.
    // Agar hata dein: Caller ko bara report data milega ya error prose se samajhna parega.
    const dimensions = row.summary?.dimensions as Record<string, { itemCount?: number }> | undefined;
    const summary = row.summary && !platformFailed ? {
      revenueUsd: String(row.summary.revenueUsd ?? "0.00"),
      monthCount: Number(dimensions?.month?.itemCount ?? 0),
      productCount: Number(dimensions?.product?.itemCount ?? 0),
      customerCount: Number(dimensions?.customer?.itemCount ?? 0),
    } : null;
    const error = platformFailed ? "The Workflow stopped before it completed."
      : row.failure_message ?? (["failed", "refused", "approval_timed_out"].includes(effective)
        ? safeMessage(effective, null) : null);
    const currentStep = platformFailed ? "failed" : row.current_stage;
    const output = reportToolOutput.parse({
      runId: row.run_id, status: effective, currentStage: currentStep, currentStep,
      year: row.report_year, error, summary, results, dimension: selected ?? null,
      page: selected ? input.page : null, nextPage, message: reportMessage(effective, row.failure_message),
    });
    return { content: [{ type: "text", text: untrustedData(`${output.status}: ${output.message}`) }], structuredContent: output };
  });

  server.registerTool("approve_report", {
    title: "Approve a sales report",
    description: "A current company admin approves a pending report. The admin who started it may approve their own report. Reuse the call before its deadline if event delivery was uncertain.",
    inputSchema: approvalInput.safeExtend(approvalFields),
    outputSchema: z.object({ runId: z.string(), status: z.enum(reportStatuses), message: z.string() }),
    // Why: Approval changes who may see the report, but resending one claimed decision is safe.
    // Kyun: Approval se report ki visibility badalti hai, magar claimed decision dobara bhejna safe hai.
    // Does: Marks this company-scoped tool as a repeatable write that needs user attention.
    // Kya karta hai: Is company-scoped tool ko repeatable write batata hai jis par user tawajjoh de.
    // If removed: MCP clients may treat publishing approval like a harmless read.
    // Agar hata dein: MCP client publish approval ko aam read samajh sakta hai.
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, async (raw) => {
    const input = approvalInput.parse(raw);
    // Why: A role in a token may be stale when the approval tool is called.
    // Kyun: Approval ke waqt token ka role purana ho sakta hai.
    // Does: Reads this user's current step 4 membership in the selected company.
    // Kya karta hai: Selected company mein user ki current step 4 membership parhta hai.
    // If removed: A demoted admin could still send an approval event.
    // Agar hata dein: Demote hua admin bhi approval event bhej sakta hai.
    const member = await env.AUTH_DB.prepare("SELECT role FROM member WHERE userId = ?1 AND organizationId = ?2 LIMIT 1")
      .bind(tenant.userId, tenant.orgId).first<{ role: string }>();
    if (member?.role !== "admin") return { isError: true, content: [{ type: "text", text: "Only an active company admin can approve this report." }] };
    const ctx: TenantContext = { ...tenant, role: "admin" };
    const report = (await tenantQueryRows<{ status: ReportStatus; approval_expires_at: string | null; approved_by: string | null }>(ctx,
      "SELECT status, approval_expires_at, approved_by FROM sales.reports WHERE org_id=$1 AND run_id=$2",
      [ctx.orgId, input.runId]))[0];
    if (!report || !report.approval_expires_at) return { isError: true, content: [{ type: "text", text: "The report is not awaiting approval." }] };
    if (Date.now() >= Date.parse(report.approval_expires_at)) {
      await recordTerminal(ctx, input.runId, "approval_timed_out", "No admin approval arrived before the 24-hour deadline.");
      return { isError: true, content: [{ type: "text", text: "The report approval deadline has passed." }] };
    }
    if (report.status === "awaiting_approval") {
      const claimed = await tenantQueryRows<{ run_id: string }>(ctx, `UPDATE sales.reports SET status='approval_delivery_pending', approved_by=$3, current_stage='approval_delivery_pending', updated_at=now()
        WHERE org_id=$1 AND run_id=$2 AND status='awaiting_approval' AND approval_expires_at > now() RETURNING run_id`, [ctx.orgId, input.runId, ctx.userId]);
      if (!claimed.length) {
        const latest = (await tenantQueryRows<{ status: ReportStatus; approved_by: string | null }>(ctx,
          "SELECT status, approved_by FROM sales.reports WHERE org_id=$1 AND run_id=$2", [ctx.orgId, input.runId]))[0];
        if (latest?.status !== "approval_delivery_pending" || latest.approved_by !== ctx.userId) {
          return { isError: true, content: [{ type: "text", text: "Another decision won the approval race, or the deadline passed." }] };
        }
      }
    } else if (report.status !== "approval_delivery_pending" || report.approved_by !== ctx.userId) {
      return { isError: true, content: [{ type: "text", text: "This report already has a decision or another admin is delivering the approval." }] };
    }
    // Why: Only the claimed admin may wake this company's report instance.
    // Kyun: Sirf claimed admin is company ki report instance ko jaga sakta hai.
    // Does: Sends the matching event; the Workflow checks both roles again before publishing.
    // Kya karta hai: Matching event bhejta hai; Workflow publish se pehle dono roles phir check karta hai.
    // If removed: The instance stays waiting until its 24-hour timeout.
    // Agar hata dein: Instance 24 ghantay ke timeout tak waiting mein rahegi.
    try {
      const instance = await traceReportWorkflow("get", () => workflow.get(input.runId));
      await traceReportWorkflow("send_event", () => instance.sendEvent({ type: "approve-report", payload: { approverUserId: ctx.userId } }));
    } catch {
      return { isError: true, content: [{ type: "text", text: "Approval delivery is uncertain. Retry the same report before its deadline." }] };
    }
    return { content: [{ type: "text", text: "Approval sent. The Workflow will re-check access before publishing." }], structuredContent: { runId: input.runId, status: "approval_delivery_pending", message: "The report is being finalized." } };
  });
}
