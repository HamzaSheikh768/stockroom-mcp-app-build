import {
  TasksExtension,
  type TaskStore,
  type Task,
  type DetailedTask,
  type CreateTaskParams,
  type InputResponses,
  type TaskAccess,
} from "@modelcontextprotocol/server/ext/tasks";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { forTenant, tenantQuery, type TenantQueryValue } from "./postgres";
import type { TenantContext, TenantDatabaseRoute } from "./tenant";
import { traceReportWorkflow } from "./observability";

// Why: All Tasks logic lives in this file, the file index.ts and sales-report.ts actually use.
// Kyun: Saara Tasks logic isi file mein hai, jise index.ts aur sales-report.ts actually use karte hain.

const TASK_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const POLL_INTERVAL_MS = 5000;
const CONFIRM_KEY = "confirm-large-report";
const ACTIVE_REPORT_STATUSES = ["queued", "running", "awaiting_approval", "approval_delivery_pending", "awaiting_input"] as const;

const confirmResponseSchema = z.object({
  action: z.enum(["accept", "decline", "cancel"]),
  content: z.object({ confirmLargeReport: z.boolean() }).optional(),
});

type ReportStatus = "queued" | "running" | "awaiting_approval" | "approval_delivery_pending" | "published" | "refused" | "approval_timed_out" | "failed" | "awaiting_input" | "cancelled";
type TaskStatus = "working" | "input_required" | "completed" | "failed" | "cancelled";
type ElicitationRequest = { method: string; params?: Record<string, unknown> };

type TaskRow = {
  run_id: string;
  tool_name: string;
  starter_user_id: string;
  ttl_ms: number;
  poll_interval_ms: number;
  created_at: string;
  updated_at: string;
  status: TaskStatus;
  status_message: string | null;
  result: Record<string, unknown> | null;
  error: { code: number; message: string } | null;
  input_requests: Record<string, ElicitationRequest>;
};

type ReportRow = {
  status: ReportStatus;
  current_stage: string;
  failure_message: string | null;
  summary: Record<string, unknown> | null;
};

type WorkflowStatusSnapshot = {
  status: string;
  error?: { name: string; message: string };
  output?: unknown;
};

export type ReportWorkflowBinding = {
  get(id: string): Promise<{
    status(): Promise<WorkflowStatusSnapshot>;
    sendEvent(event: { type: string; payload: unknown }): Promise<void>;
    terminate(): Promise<void>;
  }>;
};

function buildPrincipal(orgId: string): string {
  return JSON.stringify(["company", orgId]);
}

function taskMessage(status: ReportStatus, stored: string | null): string {
  if (stored) return stored;
  if (status === "published") return "The sales report is published.";
  if (status === "awaiting_input") return "Confirm the large report to continue.";
  if (status === "refused" || status === "approval_timed_out") return "The report was not approved; no result is available.";
  if (status === "failed") return "The report could not be completed.";
  if (status === "cancelled") return "The report was cancelled.";
  return "The sales report is being prepared.";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function workflowStatusMessage(status: string, reportStatus?: ReportStatus, currentStage?: string | null): string {
  const stage = currentStage ? ` Current step: ${currentStage}.` : "";
  if (status === "queued") return `The report Workflow is queued.${stage}`;
  if (status === "paused" || status === "waitingForPause") return `The report Workflow is paused.${stage}`;
  if (status === "waiting") return reportStatus === "awaiting_input"
    ? "Confirm the large report to continue."
    : `The report Workflow is waiting for a durable step.${stage}`;
  if (status === "rollingBack") return `The report Workflow is rolling back.${stage}`;
  if (status === "unknown") return `The report Workflow status is not available yet.${stage}`;
  return `${taskMessage(reportStatus ?? "queued", null)}${stage}`;
}

async function currentRole(userId: string, orgId: string): Promise<"member" | "admin" | null> {
  const membership = await env.AUTH_DB.prepare(
    "SELECT role FROM member WHERE userId = ?1 AND organizationId = ?2 LIMIT 1",
  ).bind(userId, orgId).first<{ role: string }>();
  return membership?.role === "admin" || membership?.role === "member" ? membership.role : null;
}

/**
 * A persistent TaskStore whose state lives in Neon, scoped by the verified company.
 * The task ID is the sales report run ID, which is also the Workflow instance ID.
 */
class PersistentTaskStore implements TaskStore {
  private readonly tenant: TenantContext;
  private readonly database: TenantDatabaseRoute;
  private readonly workflow: ReportWorkflowBinding;

  constructor(tenant: TenantContext, database: TenantDatabaseRoute, workflow: ReportWorkflowBinding) {
    this.tenant = tenant;
    this.database = database;
    this.workflow = workflow;
  }

  private async workflowStatus(runId: string): Promise<WorkflowStatusSnapshot> {
    const instance = await traceReportWorkflow("get", () => this.workflow.get(runId));
    return traceReportWorkflow("status", () => instance.status());
  }

  private async terminateWorkflow(runId: string): Promise<void> {
    const instance = await traceReportWorkflow("get", () => this.workflow.get(runId));
    await traceReportWorkflow("terminate", () => instance.terminate());
  }

  private withDb<T>(work: (client: import("pg").Client) => Promise<T>): Promise<T> {
    return forTenant({
      connectionString: this.database.connectionString,
      orgId: this.tenant.orgId,
      viaHyperdrive: this.database.viaHyperdrive,
      onError: () => {},
    }, work);
  }

  private query<T extends Record<string, unknown>>(sql: string, values: TenantQueryValue[]): Promise<T[]> {
    return this.withDb(async (client) => {
      const result = await tenantQuery<T>({
        connectionString: this.database.connectionString,
        orgId: this.tenant.orgId,
        viaHyperdrive: this.database.viaHyperdrive,
        onError: () => {},
      }, client, sql, values);
      return result.rows;
    });
  }

  private async taskRow(taskId: string): Promise<TaskRow | undefined> {
    const rows = await this.query<TaskRow>(`
      SELECT run_id, tool_name, starter_user_id, ttl_ms, poll_interval_ms, created_at, updated_at,
             status, status_message, result, error, input_requests
      FROM sales.report_tasks WHERE org_id = $1 AND run_id = $2`,
    [this.tenant.orgId, taskId]);
    return rows[0];
  }

  private async reportRow(runId: string): Promise<ReportRow | undefined> {
    const rows = await this.query<ReportRow>(
      "SELECT status, current_stage, failure_message, summary FROM sales.reports WHERE org_id = $1 AND run_id = $2",
      [this.tenant.orgId, runId],
    );
    return rows[0];
  }

  private base(row: TaskRow) {
    return {
      taskId: row.run_id,
      ...(row.status_message ? { statusMessage: row.status_message } : {}),
      createdAt: new Date(row.created_at).toISOString(),
      lastUpdatedAt: new Date(row.updated_at).toISOString(),
      ttlMs: Number(row.ttl_ms),
      pollIntervalMs: Number(row.poll_interval_ms),
    };
  }

  private async cancelForRemovedStarter(task: TaskRow): Promise<DetailedTask> {
    const reason = "The user who started this task is no longer a member of this company; the task was cancelled.";
    // Why: A removed starter can no longer answer, so the waiting task must stop instead of staying open.
    // Does: Cancels the task ledger row, the report row and the paused Workflow with a clear reason.
    await this.query(`
      UPDATE sales.report_tasks SET status = 'cancelled', status_message = $3,
        input_requests = '{}'::jsonb, updated_at = now()
      WHERE org_id = $1 AND run_id = $2 AND status NOT IN ('completed','failed','cancelled')`,
    [this.tenant.orgId, task.run_id, reason]);
    await this.query(`
      UPDATE sales.reports SET status = 'cancelled', current_stage = 'cancelled',
        failure_message = $3, updated_at = now()
      WHERE org_id = $1 AND run_id = $2 AND status IN ('awaiting_input','running')`,
    [this.tenant.orgId, task.run_id, reason]);
    try { await this.terminateWorkflow(task.run_id); } catch { /* already finished */ }
    return { ...this.base(task), status: "cancelled", statusMessage: reason };
  }

  private allowed(access?: TaskAccess): boolean {
    // Fail closed: a task carries the company principal; a different principal never sees it.
    return access?.principal === buildPrincipal(this.tenant.orgId);
  }

  async create(params: CreateTaskParams): Promise<Task> {
    if (!await currentRole(this.tenant.userId, this.tenant.orgId)) {
      throw Object.assign(new Error("The task starter is no longer a company member."), { code: -32003 });
    }
    const runId = typeof params.context?.runId === "string" && params.context.runId
      ? params.context.runId
      : crypto.randomUUID();
    const starterUserId = typeof params.context?.starterUserId === "string" && params.context.starterUserId
      ? params.context.starterUserId
      : this.tenant.userId;
    const inputRequests = (params.context?.inputRequests ?? {}) as Record<string, ElicitationRequest>;
    const status: TaskStatus = Object.keys(inputRequests).length > 0 ? "input_required" : "working";
    const ttlMs = params.ttlMs ?? TASK_TTL_MS;
    const pollIntervalMs = params.pollIntervalMs ?? POLL_INTERVAL_MS;
    const canElicit = Boolean(params.clientCapabilities?.extensions && "io.modelcontextprotocol/elicitation" in params.clientCapabilities.extensions);

    // A persistent create must be durable before it resolves, so write the ledger row now.
    await this.query(`
      INSERT INTO sales.report_tasks
        (org_id, run_id, tool_name, starter_user_id, client_can_elicit, principal, ttl_ms,
         poll_interval_ms, status, input_requests, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, now(), now())
      ON CONFLICT (org_id, run_id) DO UPDATE SET
        tool_name = EXCLUDED.tool_name,
        starter_user_id = EXCLUDED.starter_user_id,
        client_can_elicit = EXCLUDED.client_can_elicit,
        principal = EXCLUDED.principal,
        ttl_ms = EXCLUDED.ttl_ms,
        poll_interval_ms = EXCLUDED.poll_interval_ms,
        status = EXCLUDED.status,
        input_requests = EXCLUDED.input_requests,
        updated_at = now()`,
    [this.tenant.orgId, runId, "generate_sales_report", starterUserId, canElicit,
      buildPrincipal(this.tenant.orgId), ttlMs, pollIntervalMs, status, JSON.stringify(inputRequests)]);

    const now = new Date().toISOString();
    return {
      taskId: runId,
      status,
      ...(status === "input_required" ? { statusMessage: "Confirm the large report to continue." } : {}),
      createdAt: now,
      lastUpdatedAt: now,
      ttlMs,
      pollIntervalMs,
    };
  }

  async get(taskId: string, access?: TaskAccess): Promise<DetailedTask | undefined> {
    if (!this.allowed(access)) return undefined;
    const role = await currentRole(this.tenant.userId, this.tenant.orgId);
    if (!role) return undefined;

    const task = await this.taskRow(taskId);
    if (!task) return undefined;
    if (task.created_at && Date.now() - Date.parse(task.created_at) > Number(task.ttl_ms)) return undefined;

    const report = await this.reportRow(taskId);
    const isStarter = task.starter_user_id === this.tenant.userId;
    // Draft tasks belong to the starter and admins; published results are visible to all active members.
    if (!isStarter && role !== "admin" && report?.status !== "published") return undefined;

    // Why: Runtime authority matters while a task waits for an answer: the starter may have been removed.
    // Does: An active company member polling a waiting task sees it cancelled instead of left open.
    const starterRole = isStarter ? role : await currentRole(task.starter_user_id, this.tenant.orgId);
    if (!starterRole && (task.status === "input_required" || report?.status === "awaiting_input")) {
      return this.cancelForRemovedStarter(task);
    }

    // Why: The Workflow instance is the source of truth for task lifecycle.
    // Does: tasks/get asks Cloudflare for the instance status before mapping it to an MCP task status.
    let snapshot: WorkflowStatusSnapshot;
    try {
      snapshot = await this.workflowStatus(taskId);
    } catch {
      // A task handle is only returned after its instance exists, so a missing instance is not a valid task.
      return undefined;
    }

    const base = this.base(task);
    const persistTerminal = async (
      status: "completed" | "failed" | "cancelled",
      statusMessage: string,
      result?: Record<string, unknown>,
      error?: { code: number; message: string },
    ) => {
      if (task.status === status) return;
      // Why: tasks/get is how a client learns a task finished; persist it so cancel and later polls agree.
      // Does: Syncs the durable ledger row with the terminal Workflow outcome.
      await this.query(`
        UPDATE sales.report_tasks SET status = $3, status_message = $4,
          result = COALESCE($5::jsonb, result), error = $6::jsonb,
          input_requests = '{}'::jsonb, updated_at = now()
        WHERE org_id = $1 AND run_id = $2`,
      [this.tenant.orgId, taskId, status, statusMessage,
        result ? JSON.stringify(result) : null, error ? JSON.stringify(error) : null]);
    };
    if (task.status === "cancelled" || snapshot.status === "terminated" || report?.status === "cancelled") {
      const statusMessage = task.status_message ?? report?.failure_message ?? "The report Workflow was terminated.";
      if (task.status !== "cancelled") await persistTerminal("cancelled", statusMessage);
      return {
        ...base,
        status: "cancelled",
        statusMessage,
      };
    }
    if (snapshot.status === "errored") {
      // Workflow runtime exceptions may include connection details or input values.
      const error = { code: -32000, message: taskMessage("failed", null) };
      await persistTerminal("failed", error.message, undefined, error);
      return { ...base, status: "failed", error };
    }
    if (snapshot.status === "complete") {
      if (report?.status === "refused" || report?.status === "approval_timed_out") {
        const statusMessage = taskMessage(report.status, report.failure_message);
        const result = { isError: true, content: [{ type: "text", text: statusMessage }] };
        await persistTerminal("completed", statusMessage, task.result ?? result);
        return { ...base, status: "completed", result: task.result ?? result };
      }
      const workflowSummary = isRecord(snapshot.output) && isRecord(snapshot.output.summary) ? snapshot.output.summary : null;
      // Why: The task result is what a client receives after polling completes.
      // Does: Returns the saved report summary (and the Workflow outcome) as the final task result.
      const result = task.result ?? {
        content: [{ type: "text", text: taskMessage(report?.status ?? "published", report?.failure_message ?? null) }],
        structuredContent: {
          runId: taskId,
          status: report?.status ?? "published",
          currentStep: report?.current_stage ?? null,
          summary: report?.summary ?? workflowSummary,
          workflowStatus: snapshot.status,
          workflowOutput: isRecord(snapshot.output) ? snapshot.output : null,
        },
      };
      const statusMessage = taskMessage(report?.status ?? "published", report?.failure_message ?? null);
      await persistTerminal("completed", statusMessage, result);
      return { ...base, status: "completed", result };
    }

    const pendingInput = task.status === "input_required" && Object.keys(task.input_requests).length > 0;
    if (pendingInput || report?.status === "awaiting_input") {
      return { ...base, status: "input_required", statusMessage: task.status_message ?? taskMessage("awaiting_input", report?.failure_message ?? null), inputRequests: task.input_requests };
    }
    return {
      ...base,
      status: "working",
      statusMessage: workflowStatusMessage(snapshot.status, report?.status, report?.current_stage),
    };
  }

  async update(taskId: string, inputResponses: InputResponses, access?: TaskAccess): Promise<boolean> {
    if (!this.allowed(access)) return false;
    const role = await currentRole(this.tenant.userId, this.tenant.orgId);

    const task = await this.taskRow(taskId);
    if (!task) return false;
    // Why: Only the same company+user who started the task may answer its confirmation.
    // Does: Rejects a different user even if they are an admin in the same company, and cancels a
    // waiting task whose starter was removed instead of letting it stay open.
    if (task.starter_user_id !== this.tenant.userId) {
      if (task.status === "input_required" && !(await currentRole(task.starter_user_id, this.tenant.orgId))) {
        await this.cancelForRemovedStarter(task);
      }
      return false;
    }
    if (task.status !== "input_required") return true;

    const pending = task.input_requests[CONFIRM_KEY];
    if (!pending) return true;

    // Why: A starter can be removed while the task is waiting for input.
    // Does: Cancels the task/report with a clear reason instead of resuming work.
    if (!role) {
      const reason = "The user who started this task is no longer a member of this company; the task was cancelled.";
      await this.query(`
        INSERT INTO sales.report_input_requests
          (org_id, run_id, request_key, method, params, requested_at, answered_at, answer_user_id, response, delivered_at)
        VALUES ($1, $2, $3, $4, $5::jsonb, now(), now(), $6, $7::jsonb, now())
        ON CONFLICT (org_id, run_id, request_key) DO UPDATE SET
          answered_at = now(), answer_user_id = EXCLUDED.answer_user_id,
          response = EXCLUDED.response, delivered_at = now()`,
      [this.tenant.orgId, taskId, CONFIRM_KEY, pending.method,
        JSON.stringify(pending.params ?? {}), this.tenant.userId,
        JSON.stringify({ action: "cancel", reason: "starter_membership_removed" })]);
      await this.query(`
        UPDATE sales.report_tasks SET status = 'cancelled', status_message = $3,
          input_requests = '{}'::jsonb, updated_at = now()
        WHERE org_id = $1 AND run_id = $2`,
      [this.tenant.orgId, taskId, reason]);
      await this.query(`
        UPDATE sales.reports SET status = 'cancelled', current_stage = 'cancelled', failure_message = $3, updated_at = now()
        WHERE org_id = $1 AND run_id = $2 AND status = 'awaiting_input'`,
      [this.tenant.orgId, taskId, reason]);
      try { await this.terminateWorkflow(taskId); } catch { /* already finished */ }
      return true;
    }

    const raw = inputResponses[CONFIRM_KEY];
    const parsed = confirmResponseSchema.safeParse(raw);
    if (!parsed.success) {
      throw Object.assign(new Error(`inputResponses["${CONFIRM_KEY}"] is not a valid elicitation result`), { code: -32602 });
    }
    const confirmed = parsed.data.action === "accept" && parsed.data.content?.confirmLargeReport === true;

    // A waiting task may outlive the membership check at the start of this call.
    if (!await currentRole(this.tenant.userId, this.tenant.orgId)) return false;

    await this.query(`
      INSERT INTO sales.report_input_requests
        (org_id, run_id, request_key, method, params, requested_at, answered_at, answer_user_id, response, delivered_at)
      VALUES ($1, $2, $3, $4, $5::jsonb, now(), now(), $6, $7::jsonb, now())
      ON CONFLICT (org_id, run_id, request_key) DO UPDATE SET
        answered_at = now(), answer_user_id = EXCLUDED.answer_user_id,
        response = EXCLUDED.response, delivered_at = now()`,
    [this.tenant.orgId, taskId, CONFIRM_KEY, pending.method,
      JSON.stringify(pending.params ?? {}), this.tenant.userId, JSON.stringify(parsed.data)]);

    await this.query(`
      UPDATE sales.report_tasks SET status = $3, status_message = $4,
        input_requests = '{}'::jsonb, updated_at = now()
      WHERE org_id = $1 AND run_id = $2`,
    [this.tenant.orgId, taskId, confirmed ? "working" : "cancelled",
      confirmed ? "Large report confirmed; generation continues." : "Large report declined; task cancelled."]);

    await this.query(`
      UPDATE sales.reports SET status = $3, current_stage = $4, failure_message = $5, updated_at = now()
      WHERE org_id = $1 AND run_id = $2 AND status = 'awaiting_input'`,
    [this.tenant.orgId, taskId, confirmed ? "running" : "cancelled",
      confirmed ? "wait-for-large-report-confirmation" : "cancelled",
      confirmed ? null : "Large report was declined by the user who started the task."]);

    try {
      const instance = await traceReportWorkflow("get", () => this.workflow.get(taskId));
      await traceReportWorkflow("send_event", () => instance.sendEvent({ type: "confirm-large-report", payload: { confirmed, userId: this.tenant.userId } }));
    } catch {
      // The Workflow's own wait timeout is the fallback if event delivery is uncertain.
    }
    return true;
  }

  async cancel(taskId: string, access?: TaskAccess): Promise<boolean> {
    if (!this.allowed(access)) return false;
    const role = await currentRole(this.tenant.userId, this.tenant.orgId);
    if (!role) return false;

    const task = await this.taskRow(taskId);
    if (!task) return false;
    if (task.starter_user_id !== this.tenant.userId && role !== "admin") return false;
    if (task.status === "cancelled" || task.status === "completed" || task.status === "failed") return true;

    // Why: A finished Workflow must not be relabelled cancelled just because the ledger row has not been polled.
    // Does: Syncs the terminal task state from the Workflow and leaves the report and task unchanged.
    try {
      const snapshot = await this.workflowStatus(taskId);
      if (["terminated", "complete", "errored"].includes(snapshot.status)) {
        await this.get(taskId, access);
        return true;
      }
    } catch { /* An unreadable instance is handled as cancelled below. */ }

    const current = await currentRole(this.tenant.userId, this.tenant.orgId);
    if (!current || (task.starter_user_id !== this.tenant.userId && current !== "admin")) return false;

    await this.query(`
      UPDATE sales.report_tasks SET status = 'cancelled', status_message = 'Task cancelled by a company member.', updated_at = now()
      WHERE org_id = $1 AND run_id = $2`, [this.tenant.orgId, taskId]);
    await this.query(`
      UPDATE sales.reports SET status = 'cancelled', current_stage = 'cancelled', updated_at = now()
      WHERE org_id = $1 AND run_id = $2 AND status = ANY($3::text[])`,
    [this.tenant.orgId, taskId, [...ACTIVE_REPORT_STATUSES]]);

    try {
      await this.terminateWorkflow(taskId);
    } catch {
      // An already-finished Workflow needs no termination.
    }
    return true;
  }
}

/** Create a TasksExtension bound to the verified tenant of this MCP request. */
export function makeTasksExtension(
  tenant: TenantContext,
  database: TenantDatabaseRoute,
  workflow: ReportWorkflowBinding,
): TasksExtension {
  const store = new PersistentTaskStore(tenant, database, workflow);
  return new TasksExtension(store, {
    principal: () => buildPrincipal(tenant.orgId),
    defaultTtlMs: TASK_TTL_MS,
    defaultPollIntervalMs: POLL_INTERVAL_MS,
  });
}

export { CONFIRM_KEY, TASK_TTL_MS, POLL_INTERVAL_MS };
