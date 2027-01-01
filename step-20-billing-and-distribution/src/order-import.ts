import { createHash } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { approvalFields } from "./approval-fields";
import { forTenant, safeErrorDetail, type TenantContext as DbContext } from "./postgres";
import { tenantDatabaseRoute, type TenantContext, type TenantDatabaseRoute, type TenantEnvelope } from "./tenant";
import { pseudonym, traceQueueSend } from "./observability";
import { canRunPaidJob, plans, type PlanName } from "./billing-plans";

// Why: Suffix detection lets each deployment use its own prefixed queue names
// while the Worker still routes the import queue and its dead-letter queue.
// Kyun: Suffix detection har deployment ko apne prefixed queue names dene deta
// hai jabke Worker import queue aur us ke dead-letter queue ko pehchanta hai.
// Does: Exposes the staging names for tests plus suffix-based queue classifiers.
// Kya karta hai: Tests ke liye staging names aur suffix-based queue classifiers deta hai.
// If removed: Production and staging queue batches would be misrouted or treated as imports.
// Agar hata dein: Production aur staging ke queue batches ghalat route ya import samjhe jayenge.
export const IMPORT_QUEUE = "learn-mcp-step-20-order-imports";
export const IMPORT_DLQ = "learn-mcp-step-20-order-imports-dlq";
export function isOrderImportQueue(queueName: string): boolean {
  return queueName.length > "-order-imports".length && queueName.endsWith("-order-imports");
}
export function isOrderImportDlq(queueName: string): boolean {
  return queueName.length > "-order-imports-dlq".length && queueName.endsWith("-order-imports-dlq");
}
const header = ["customer_id", "product_id", "quantity", "unit_price", "sold_at"];
const csvLimit = 64 * 1024;
const chunkSize = 50;
const messageSchema = z.strictObject({
  version: z.literal(1), importId: z.uuid(), chunkNo: z.number().int().nonnegative(),
  envelope: z.strictObject({ orgId: z.string().min(1), userId: z.string().min(1), requestId: z.string().min(1) }),
});
export type ImportMessage = z.infer<typeof messageSchema>;
type RawRow = [string, string, string, string, string];
export type ImportBindings = Pick<Env, "AUTH_DB" | "HYPERDRIVE" | "DATABASE_MODE" | "SETTINGS_KV" | "ORDER_IMPORT_QUEUE"> & { ENTERPRISE_HYPERDRIVE?: Hyperdrive };
const logTenant = (orgId: string) => `org:${pseudonym(orgId)}`;

export function parseImportCsv(csv: string): RawRow[] {
  if (new TextEncoder().encode(csv).length > csvLimit) throw new Error("CSV exceeds 64 KiB.");
  if (csv.charCodeAt(0) === 0xfeff) throw new Error("CSV must not have a byte-order mark.");
  const records: string[][] = [];
  let fields: string[] = [], field = "", quoted = false, closed = false, atStart = true;
  for (let i = 0; i < csv.length; i++) {
    const char = csv[i];
    if (quoted) {
      if (char === '"' && csv[i + 1] === '"') { field += '"'; i++; }
      else if (char === '"') { quoted = false; closed = true; }
      else field += char;
    } else if (char === ',') { fields.push(field); field = ""; closed = false; atStart = true; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && csv[i + 1] === '\n') i++;
      fields.push(field); records.push(fields); fields = []; field = ""; closed = false; atStart = true;
      if (records.length > 501) throw new Error("CSV exceeds 500 data rows.");
    } else if (char === '"' && atStart && !closed) { quoted = true; atStart = false; }
    else if (char === '"' || closed) throw new Error("Malformed quoted CSV field.");
    else { field += char; atStart = false; }
  }
  if (quoted) throw new Error("Unclosed quoted CSV field.");
  if (field || fields.length || (csv.length && !/[\r\n]$/.test(csv))) { fields.push(field); records.push(fields); }
  if (records.length < 2 || records[0]?.length !== 5 || records[0].some((value, i) => value !== header[i])) {
    throw new Error("CSV needs the exact header customer_id,product_id,quantity,unit_price,sold_at and at least one data row.");
  }
  if (records.length > 501) throw new Error("CSV exceeds 500 data rows.");
  if (records.slice(1).some((record) => record.length !== 5)) throw new Error("Every CSV row must have exactly five fields.");
  return records.slice(1) as RawRow[];
}

const rowSchema = z.strictObject({
  customerId: z.string().trim().min(1).max(128).regex(/^[^\u0000-\u001F\u007F]+$/),
  productId: z.string().trim().min(1).max(128).regex(/^[^\u0000-\u001F\u007F]+$/),
  quantity: z.string().regex(/^(?:[1-9]\d{0,3}|10000)$/).transform(Number),
  unitPrice: z.string().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/),
  soldAt: z.iso.datetime({ offset: true }),
});
function validateRow(raw: RawRow) {
  const parsed = rowSchema.safeParse({ customerId: raw[0], productId: raw[1], quantity: raw[2], unitPrice: raw[3], soldAt: raw[4] });
  if (!parsed.success) return { reason: `${parsed.error.issues[0]?.path.join(".")}: ${parsed.error.issues[0]?.message}` } as const;
  return { value: parsed.data } as const;
}
function dbContext(orgId: string, route: TenantDatabaseRoute): DbContext {
  return { orgId, connectionString: route.connectionString, viaHyperdrive: route.viaHyperdrive,
    onError: (error) => console.warn("order_import_database_error", { tenant: logTenant(orgId), category: "database_error", detail: safeErrorDetail(error) }) };
}
function routeFor(tier: "shared" | "enterprise", env: ImportBindings) {
  return tenantDatabaseRoute({ tier, orgId: "", userId: "", role: "admin", requestId: "" },
    { shared: env.HYPERDRIVE, enterprise: env.ENTERPRISE_HYPERDRIVE, viaHyperdrive: env.DATABASE_MODE === "production" });
}
export async function storedRoute(orgId: string, env: ImportBindings) {
  const registry = await env.AUTH_DB.prepare("SELECT tier, bindingName FROM tenantDatabase WHERE organizationId = ?1").bind(orgId).first<{ tier: string; bindingName: string }>();
  if (!registry) return routeFor("shared", env);
  if (registry.tier === "shared" && registry.bindingName === "HYPERDRIVE") return routeFor("shared", env);
  if (registry.tier === "enterprise" && registry.bindingName === "ENTERPRISE_HYPERDRIVE") return routeFor("enterprise", env);
  return null;
}
function pointer(importId: string, chunkNo: number, envelope: TenantEnvelope): ImportMessage {
  return { version: 1, importId, chunkNo, envelope: { orgId: envelope.orgId, userId: envelope.userId, requestId: envelope.requestId } };
}
async function markSent(context: DbContext, importId: string, chunkNo: number, claimToken?: string) {
  await forTenant(context, async (client) => {
    await client.query(`UPDATE sales.order_import_chunks SET next_send_at = clock_timestamp() + interval '30 minutes', claim_until = NULL, claim_token = NULL
      WHERE org_id = $1 AND import_id = $2 AND chunk_no = $3 AND ($4::text IS NULL OR claim_token = $4)`, [context.orgId, importId, chunkNo, claimToken ?? null]);
  });
}
async function sendPointer(queue: Queue, context: DbContext, message: ImportMessage, claimToken?: string) {
  await traceQueueSend("order-imports", () => queue.send(message));
  await markSent(context, message.importId, message.chunkNo, claimToken);
}

export function registerImportTools(server: McpServer, tenant: TenantContext, route: TenantDatabaseRoute, env: ImportBindings) {
  const context = dbContext(tenant.orgId, route);
  server.registerTool("bulk_import_orders", {
    title: "Import historical orders", description: "Admin only. Save up to 500 one-line orders from CSV, enqueue chunks of up to 50 rows, and process them in the background.",
    inputSchema: z.strictObject({
      csv: z.string().min(1).max(65_536).describe("UTF-8 CSV up to 64 KiB with exact header customer_id,product_id,quantity,unit_price,sold_at; at most 500 data rows."),
      idempotencyKey: z.string().min(1).max(128).regex(/^[A-Za-z0-9._:-]+$/).describe("Stable key for retrying the same CSV without creating a second import."),
      ...approvalFields,
    }),
    outputSchema: z.object({ importId: z.string(), acceptedRows: z.number().int() }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ csv, idempotencyKey }) => {
    if (tenant.role !== "admin" || (await env.AUTH_DB.prepare("SELECT role FROM member WHERE userId = ?1 AND organizationId = ?2").bind(tenant.userId, tenant.orgId).first<{ role: string }>())?.role !== "admin") {
      return { isError: true, content: [{ type: "text", text: "Admin membership is required." }] };
    }
    let rows: RawRow[];
    try { rows = parseImportCsv(csv); } catch (error) { return { isError: true, content: [{ type: "text", text: (error as Error).message }] }; }
    const hash = createHash("sha256").update(csv, "utf8").digest("hex");
    const proposedId = crypto.randomUUID();
    const record = await forTenant(context, async (client) => {
      const inserted = await client.query<{ import_id: string; content_hash: string; row_count: number }>(`
        INSERT INTO sales.order_imports (org_id, import_id, user_id, request_id, idempotency_key, content_hash, row_count)
        VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (org_id,user_id,idempotency_key) DO NOTHING
        RETURNING import_id,content_hash,row_count`, [tenant.orgId, proposedId, tenant.userId, tenant.requestId, idempotencyKey, hash, rows.length]);
      if (!inserted.rowCount) {
        const existing = await client.query<{ import_id: string; content_hash: string; row_count: number }>(
          "SELECT import_id,content_hash,row_count FROM sales.order_imports WHERE org_id=$1 AND user_id=$2 AND idempotency_key=$3",
          [tenant.orgId, tenant.userId, idempotencyKey]);
        return { ...existing.rows[0], fresh: false };
      }
      for (let chunkNo = 0; chunkNo < Math.ceil(rows.length / chunkSize); chunkNo++) {
        await client.query("INSERT INTO sales.order_import_chunks (org_id,import_id,chunk_no) VALUES ($1,$2,$3)", [tenant.orgId, proposedId, chunkNo]);
      }
      await client.query(`INSERT INTO sales.order_import_rows (org_id,import_id,row_no,chunk_no,raw_values)
        SELECT $1,$2,ordinality::integer,((ordinality-1)/$4::bigint)::integer,value
        FROM jsonb_array_elements($3::jsonb) WITH ORDINALITY AS data(value,ordinality)`, [tenant.orgId, proposedId, JSON.stringify(rows), chunkSize]);
      return { ...inserted.rows[0], fresh: true };
    });
    if (!record || record.content_hash !== hash) return { isError: true, content: [{ type: "text", text: "Idempotency key already used for different CSV content." }] };
    if (record.fresh) {
      const sent: number[] = [];
      for (let chunkNo = 0; chunkNo < Math.ceil(rows.length / chunkSize); chunkNo++) {
        try { await traceQueueSend("order-imports", () => env.ORDER_IMPORT_QUEUE.send(pointer(record.import_id, chunkNo, tenant))); sent.push(chunkNo); }
        catch { console.warn("order_import_send_uncertain", { tenant: logTenant(tenant.orgId), importId: record.import_id, chunkNo, requestId: tenant.requestId }); }
      }
      if (sent.length) {
        try {
          await forTenant(context, (client) => client.query(`UPDATE sales.order_import_chunks SET next_send_at=clock_timestamp()+interval '30 minutes'
            WHERE org_id=$1 AND import_id=$2 AND chunk_no=ANY($3::integer[])`, [tenant.orgId, record.import_id, sent]));
        } catch { console.warn("order_import_send_receipt_uncertain", { tenant: logTenant(tenant.orgId), importId: record.import_id }); }
      }
    }
    const output = { importId: record.import_id, acceptedRows: record.row_count };
    return { content: [{ type: "text", text: `Accepted ${output.acceptedRows} rows. Import ID: ${output.importId}` }], structuredContent: output };
  });
  server.registerTool("get_import_status", {
    title: "Get order import status", description: "For latest import progress in one composed card, use show_sales_dashboard view imports. Use this standalone tool for a specific import's progress, failure counts by reason, and a page of failed rows.",
    inputSchema: z.strictObject({ importId: z.uuid(), offset: z.number().int().nonnegative().default(0), limit: z.number().int().min(1).max(20).default(10) }),
    outputSchema: z.object({
      importId: z.string(), total: z.number().int(), done: z.number().int(), failed: z.number().int(), pending: z.number().int(),
      finished: z.boolean(), deadline: z.string(),
      failureSummary: z.array(z.object({ reason: z.string(), count: z.number().int() })).max(10),
      otherFailureCount: z.number().int(),
      failedRows: z.array(z.object({ rowNo: z.number().int(), reason: z.string() })).max(20),
      nextFailedOffset: z.number().int().nonnegative().nullable(),
    }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ importId, offset, limit }) => {
    const result = await forTenant(context, async (client) => {
      const imported = await client.query<{ row_count: number; deadline: Date }>("SELECT row_count,deadline FROM sales.order_imports WHERE org_id=$1 AND import_id=$2 AND user_id=$3", [tenant.orgId, importId, tenant.userId]);
      if (!imported.rowCount) return null;
      const snapshot = await client.query<{
        done: string; failed: string; pending: string;
        failure_summary: Array<{ reason: string; count: number }>;
        failed_rows: Array<{ row_no: number; reason: string }>;
      }>(`WITH scoped AS MATERIALIZED (
          SELECT status,reason,row_no FROM sales.order_import_rows WHERE org_id=$1 AND import_id=$2
        ), counts AS (
          SELECT count(*) FILTER (WHERE status='done') AS done,
            count(*) FILTER (WHERE status='failed') AS failed,
            count(*) FILTER (WHERE status='pending') AS pending FROM scoped
        ), reason_counts AS (
          SELECT reason,count(*)::integer AS frequency FROM scoped WHERE status='failed'
          GROUP BY reason ORDER BY count(*) DESC,reason LIMIT 10
        ), page AS (
          SELECT row_no,reason FROM scoped WHERE status='failed' ORDER BY row_no LIMIT $3 OFFSET $4
        ) SELECT counts.done,counts.failed,counts.pending,
          COALESCE((SELECT jsonb_agg(jsonb_build_object('reason',reason,'count',frequency) ORDER BY frequency DESC,reason) FROM reason_counts),'[]'::jsonb) AS failure_summary,
          COALESCE((SELECT jsonb_agg(jsonb_build_object('row_no',row_no,'reason',reason) ORDER BY row_no) FROM page),'[]'::jsonb) AS failed_rows
        FROM counts`, [tenant.orgId, importId, limit, offset]);
      const count = snapshot.rows[0];
      const failed = Number(count.failed);
      const nextOffset = offset + count.failed_rows.length;
      return {
        importId, total: imported.rows[0].row_count, done: Number(count.done), failed, pending: Number(count.pending),
        finished: Number(count.pending) === 0, deadline: imported.rows[0].deadline.toISOString(),
        failureSummary: count.failure_summary, otherFailureCount: failed - count.failure_summary.reduce((sum, row) => sum + row.count, 0),
        failedRows: count.failed_rows.map((row) => ({ rowNo: row.row_no, reason: row.reason })),
        nextFailedOffset: nextOffset < failed ? nextOffset : null,
      };
    });
    return result ? { content: [{ type: "text", text: [
      `${result.done}/${result.total} done; ${result.failed} failed; ${result.pending} pending. Finished: ${result.finished ? "yes" : "no"}.`,
      result.failureSummary.length ? `Failure reasons: ${result.failureSummary.map(({ reason, count }) => `${reason} (${count})`).join(", ")}${result.otherFailureCount ? `, other (${result.otherFailureCount})` : ""}.` : "",
      result.failedRows.length ? `Failed rows: ${result.failedRows.map(({ rowNo, reason }) => `${rowNo}: ${reason}`).join("; ")}.` : "",
      result.nextFailedOffset !== null ? `More failed rows: use offset ${result.nextFailedOffset}.` : "",
    ].filter(Boolean).join("\n") }], structuredContent: result }
      : { isError: true, content: [{ type: "text", text: "Import not found." }] };
  });
}

function transient(error: unknown) {
  const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
  return /^(08|40|53|57|58)/.test(code);
}
async function processRow(context: DbContext, env: ImportBindings, message: ImportMessage, rowNo: number): Promise<"final" | "pending" | "refused" | "deferred"> {
  return forTenant(context, async (client) => {
    // Row writers serialize by import, so a revocation can refuse all pending
    // rows before another chunk writes. Busy chunks defer to scheduled recovery.
    const owned = await client.query(`SELECT 1 FROM sales.order_imports
      WHERE org_id=$1 AND import_id=$2 AND user_id=$3 AND request_id=$4 FOR UPDATE SKIP LOCKED`,
      [context.orgId, message.importId, message.envelope.userId, message.envelope.requestId]);
    if (!owned.rowCount) return "deferred";
    const locked = await client.query<{ status: string; raw_values: RawRow; unexpected_errors: number; active: boolean }>(`
      SELECT r.status,r.raw_values,r.unexpected_errors,(i.deadline > clock_timestamp()) AS active
      FROM sales.order_import_rows r JOIN sales.order_imports i ON i.org_id=r.org_id AND i.import_id=r.import_id
      WHERE r.org_id=$1 AND r.import_id=$2 AND r.row_no=$3 FOR UPDATE OF r`, [context.orgId, message.importId, rowNo]);
    const row = locked.rows[0];
    if (!row || row.status !== "pending") return "final";
    const fail = async (reason: string) => client.query("UPDATE sales.order_import_rows SET status='failed',reason=$4 WHERE org_id=$1 AND import_id=$2 AND row_no=$3 AND status='pending'", [context.orgId, message.importId, rowNo, reason]);
    const refuseImport = async () => client.query(`UPDATE sales.order_import_rows SET status='failed',reason='admin_access_revoked'
      WHERE org_id=$1 AND import_id=$2 AND status='pending'`, [context.orgId, message.importId]);
    const refusePlan = async () => client.query(`UPDATE sales.order_import_rows SET status='failed',reason='plan_inactive'
      WHERE org_id=$1 AND import_id=$2 AND status='pending'`, [context.orgId, message.importId]);
    if (!row.active) { await fail("expired"); return "final"; }
    const membership = await env.AUTH_DB.prepare("SELECT role FROM member WHERE userId=?1 AND organizationId=?2").bind(message.envelope.userId, context.orgId).first<{ role: string }>();
    if (membership?.role !== "admin") { await refuseImport(); return "refused"; }
    const billing = await client.query<{ plan: PlanName }>("SELECT plan FROM sales.company_billing WHERE org_id=$1", [context.orgId]);
    const plan = billing.rows[0]?.plan ?? "free";
    if (!canRunPaidJob(plan)) { await refusePlan(); return "refused"; }
    const orderCount = await client.query<{ count: string }>("SELECT count(*)::text AS count FROM sales.orders WHERE org_id=$1", [context.orgId]);
    if (Number(orderCount.rows[0]?.count ?? 0) >= plans[plan].orders) { await fail("order_limit_reached"); return "refused"; }
    const parsed = validateRow(row.raw_values);
    if ("reason" in parsed) { await fail(parsed.reason ?? "invalid_row"); return "final"; }
    await client.query("SAVEPOINT order_row");
    try {
      const value = parsed.value;
      const related = await client.query<{ customer: boolean; product: boolean }>(`SELECT
        EXISTS(SELECT 1 FROM sales.customers WHERE org_id=$1 AND customer_id=$2) AS customer,
        EXISTS(SELECT 1 FROM sales.products WHERE org_id=$1 AND product_id=$3) AS product`, [context.orgId, value.customerId, value.productId]);
      if (!related.rows[0]?.customer || !related.rows[0]?.product) { await client.query("RELEASE SAVEPOINT order_row"); await fail(!related.rows[0]?.customer ? "customer_not_found" : "product_not_found"); return "final"; }
      const stillAdmin = await env.AUTH_DB.prepare("SELECT role FROM member WHERE userId=?1 AND organizationId=?2")
        .bind(message.envelope.userId, context.orgId).first<{ role: string }>()
        .catch(() => { throw Object.assign(new Error("Membership check unavailable."), { code: "08000" }); });
      if (stillAdmin?.role !== "admin") { await client.query("RELEASE SAVEPOINT order_row"); await refuseImport(); return "refused"; }
      const inTime = await client.query<{ active: boolean }>("SELECT deadline > clock_timestamp() AS active FROM sales.order_imports WHERE org_id=$1 AND import_id=$2", [context.orgId, message.importId]);
      if (!inTime.rows[0]?.active) { await client.query("RELEASE SAVEPOINT order_row"); await fail("expired"); return "final"; }
      const orderId = `import:${message.importId}:${rowNo}`;
      await client.query("INSERT INTO sales.orders (org_id,order_id,customer_id,sold_at) VALUES ($1,$2,$3,$4)", [context.orgId, orderId, value.customerId, value.soldAt]);
      await client.query("INSERT INTO sales.order_items (org_id,source_row_id,item_no,order_id,product_id,quantity,unit_price) VALUES ($1,$2,1,$2,$3,$4,$5)", [context.orgId, orderId, value.productId, value.quantity, value.unitPrice]);
      await client.query("UPDATE sales.order_import_rows SET status='done' WHERE org_id=$1 AND import_id=$2 AND row_no=$3", [context.orgId, message.importId, rowNo]);
      await client.query("RELEASE SAVEPOINT order_row");
      return "final";
    } catch (error) {
      if (transient(error)) throw error;
      await client.query("ROLLBACK TO SAVEPOINT order_row");
      const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
      if (code.startsWith("22") || code.startsWith("23")) { await fail("invalid_order_data"); return "final"; }
      const count = row.unexpected_errors + 1;
      console.warn("order_import_row_unexpected", { tenant: logTenant(context.orgId), importId: message.importId, rowNo, code: /^[A-Z0-9]{5}$/u.test(code) ? code : "unknown" });
      await client.query("UPDATE sales.order_import_rows SET unexpected_errors=$4,status=$5,reason=$6 WHERE org_id=$1 AND import_id=$2 AND row_no=$3", [context.orgId, message.importId, rowNo, count, count >= 3 ? "failed" : "pending", count >= 3 ? "internal_error" : null]);
      return count >= 3 ? "final" : "pending";
    }
  });
}

async function processMessage(message: ImportMessage, env: ImportBindings): Promise<boolean> {
  const route = await storedRoute(message.envelope.orgId, env);
  if (!route) throw new Error("Tenant database route unavailable.");
  const context = dbContext(message.envelope.orgId, route);
  const rows = await forTenant(context, async (client) => {
    const owned = await client.query("SELECT 1 FROM sales.order_imports WHERE org_id=$1 AND import_id=$2 AND user_id=$3 AND request_id=$4", [context.orgId, message.importId, message.envelope.userId, message.envelope.requestId]);
    if (!owned.rowCount) return null;
    const result = await client.query<{ row_no: number }>("SELECT row_no FROM sales.order_import_rows WHERE org_id=$1 AND import_id=$2 AND chunk_no=$3 AND status='pending' ORDER BY row_no", [context.orgId, message.importId, message.chunkNo]);
    return result.rows;
  });
  if (!rows) { console.warn("order_import_message_ownership_mismatch", { tenant: logTenant(context.orgId), importId: message.importId }); return false; }
  let retry = false;
  for (const row of rows) {
    const result = await processRow(context, env, message, row.row_no);
    if (result === "refused") return false;
    if (result === "deferred") {
      await forTenant(context, (client) => client.query(`UPDATE sales.order_import_chunks SET next_send_at=LEAST(next_send_at,clock_timestamp()+interval '1 minute')
        WHERE org_id=$1 AND import_id=$2 AND chunk_no=$3 AND EXISTS (
          SELECT 1 FROM sales.order_import_rows WHERE org_id=$1 AND import_id=$2 AND chunk_no=$3 AND status='pending')`,
        [context.orgId, message.importId, message.chunkNo]));
      return false;
    }
    if (result === "pending") retry = true;
  }
  return retry;
}

export async function consumeImportBatch(batch: MessageBatch<unknown>, env: ImportBindings) {
  for (const item of batch.messages) {
    const parsed = messageSchema.safeParse(item.body);
    if (!parsed.success) { console.warn("order_import_unreadable_message", { queue: batch.queue }); item.ack(); continue; }
    try {
      if (isOrderImportDlq(batch.queue)) {
        const route = await storedRoute(parsed.data.envelope.orgId, env);
        if (!route) throw new Error("Tenant database route unavailable.");
        const context = dbContext(parsed.data.envelope.orgId, route);
        const failedRows = await forTenant(context, async (client) => {
          const owned = await client.query(`SELECT 1 FROM sales.order_imports
            WHERE org_id=$1 AND import_id=$2 AND user_id=$3 AND request_id=$4`,
            [context.orgId, parsed.data.importId, parsed.data.envelope.userId, parsed.data.envelope.requestId]);
          if (!owned.rowCount) return null;
          const chunk = await client.query(`UPDATE sales.order_import_chunks SET exhausted_deliveries=exhausted_deliveries+1,claim_until=NULL,claim_token=NULL
            WHERE org_id=$1 AND import_id=$2 AND chunk_no=$3`, [context.orgId, parsed.data.importId, parsed.data.chunkNo]);
          if (!chunk.rowCount) return null;
          const failed = await client.query(`UPDATE sales.order_import_rows SET status='failed',reason='delivery_exhausted'
            WHERE org_id=$1 AND import_id=$2 AND chunk_no=$3 AND status='pending'`,
            [context.orgId, parsed.data.importId, parsed.data.chunkNo]);
          return failed.rowCount ?? 0;
        });
        if (failedRows === null) console.warn("order_import_dlq_ownership_mismatch", { tenant: logTenant(context.orgId), importId: parsed.data.importId, chunkNo: parsed.data.chunkNo });
        else console.warn("order_import_exhausted_delivery", { tenant: logTenant(context.orgId), importId: parsed.data.importId, chunkNo: parsed.data.chunkNo, failedRows });
      } else if (await processMessage(parsed.data, env)) { item.retry({ delaySeconds: 30 }); continue; }
      item.ack();
    } catch (error) {
      console.warn("order_import_message_retry", { tenant: logTenant(parsed.data.envelope.orgId), importId: parsed.data.importId, category: "delivery_failed" });
      item.retry({ delaySeconds: 30 });
    }
  }
}

export async function recoverImports(env: ImportBindings) {
  const orgs = await env.AUTH_DB.prepare("SELECT id FROM organization ORDER BY id").all<{ id: string }>();
  const ids = orgs.results.map((row) => row.id);
  if (!ids.length) return;
  const cursor = await env.SETTINGS_KV.get("order-import-recovery-cursor");
  const start = cursor ? (ids.findIndex((id) => id === cursor) + 1) % ids.length : 0;
  let remaining = 100;
  for (let i = 0; i < ids.length && remaining > 0; i++) {
    const orgId = ids[(start + i) % ids.length];
    const route = await storedRoute(orgId, env);
    if (!route) { console.warn("order_import_recovery_route_unavailable", { tenant: logTenant(orgId) }); continue; }
    const context = dbContext(orgId, route);
    console.log("order_import_recovery_service", { tenant: logTenant(orgId), identity: "STEP20-import-recovery" });
    const claimed = await forTenant(context, async (client) => {
      await client.query(`UPDATE sales.order_import_rows r SET status='failed',reason='expired' FROM sales.order_imports i
        WHERE r.org_id=$1 AND i.org_id=r.org_id AND i.import_id=r.import_id AND r.status='pending' AND i.deadline<=clock_timestamp()`, [orgId]);
      const selected = await client.query<{ import_id: string; chunk_no: number; claim_token: string; user_id: string; request_id: string }>(`
        WITH due AS (
          SELECT c.org_id,c.import_id,c.chunk_no FROM sales.order_import_chunks c JOIN sales.order_imports i ON i.org_id=c.org_id AND i.import_id=c.import_id
          WHERE c.org_id=$1 AND c.next_send_at<=clock_timestamp() AND (c.claim_until IS NULL OR c.claim_until<=clock_timestamp()) AND i.deadline>clock_timestamp()
          AND EXISTS (SELECT 1 FROM sales.order_import_rows r WHERE r.org_id=c.org_id AND r.import_id=c.import_id AND r.chunk_no=c.chunk_no AND r.status='pending')
          ORDER BY c.next_send_at LIMIT $2 FOR UPDATE OF c SKIP LOCKED
        ), claimed AS (
          UPDATE sales.order_import_chunks c SET claim_until=clock_timestamp()+interval '2 minutes',claim_token=gen_random_uuid()::text
          FROM due WHERE c.org_id=due.org_id AND c.import_id=due.import_id AND c.chunk_no=due.chunk_no
          RETURNING c.org_id,c.import_id,c.chunk_no,c.claim_token
        ) SELECT c.import_id,c.chunk_no,c.claim_token,i.user_id,i.request_id FROM claimed c JOIN sales.order_imports i ON i.org_id=c.org_id AND i.import_id=c.import_id`, [orgId, remaining]);
      return selected.rows;
    });
    for (const item of claimed) {
      try { await sendPointer(env.ORDER_IMPORT_QUEUE, context, pointer(item.import_id, item.chunk_no, { orgId, userId: item.user_id, requestId: item.request_id }), item.claim_token); }
      catch { console.warn("order_import_recovery_send_uncertain", { tenant: logTenant(orgId), importId: item.import_id, chunkNo: item.chunk_no }); }
    }
    remaining -= claimed.length;
    await env.SETTINGS_KV.put("order-import-recovery-cursor", orgId);
  }
}
