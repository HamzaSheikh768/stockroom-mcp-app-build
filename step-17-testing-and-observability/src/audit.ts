import { pseudonym } from "./observability";
import type { ConfirmationDenial } from "./destructive-confirmation";
import { hasToolScopePolicy } from "./tool-scopes";

export type AuditResult = "ok" | "tool_error" | "confirmation_required" | "denied" | "rate_limited" | "server_error" | "streamed_uninspected";

export type AuditErrorType = "auth" | "rate_limit" | "tool_error" | "server_error" | "streamed_uninspected" | null;
export type ToolDenialReason = ConfirmationDenial | "inactive_membership" | "missing_scope" | "admin_required";

export function auditToolName(name: string | null): string {
  return name && hasToolScopePolicy(name) ? name : "invalid_or_missing";
}

function errorType(result: AuditResult): AuditErrorType {
  if (result === "ok" || result === "confirmation_required") return null;
  if (result === "denied") return "auth";
  if (result === "rate_limited") return "rate_limit";
  return result;
}

/** Inspect the result without ever logging its body or tool arguments. */
export async function auditResult(response: Response): Promise<AuditResult> {
  if (response.status === 429) return "rate_limited";
  if (response.status === 401 || response.status === 403) return "denied";
  if (response.status >= 500) return "server_error";
  if (response.status >= 400) return "tool_error";
  if (!response.headers.get("Content-Type")?.includes("application/json")) return "streamed_uninspected";
  try {
    const payload = await response.clone().json() as {
      error?: unknown;
      result?: { resultType?: unknown; isError?: unknown; structuredContent?: { status?: unknown; code?: unknown } };
    };
    if (payload.error) return "tool_error";
    if (payload.result?.resultType === "input_required" || payload.result?.structuredContent?.status === "confirmation_required") return "confirmation_required";
    if (payload.result?.structuredContent?.code === "RATE_LIMITED") return "rate_limited";
    if (payload.result?.isError === true || payload.result?.structuredContent?.status === "error") return "tool_error";
    return "ok";
  } catch {
    return "server_error";
  }
}

/**
 * One structured JSON line per tool call: pseudonymous company and user, safe
 * tool name, duration, result and a stable error type. Never bodies, arguments,
 * secrets or personal data.
 */
export function auditMcpCall(input: {
  orgId?: string;
  userId?: string;
  requestId: string;
  toolName: string | null;
  result: AuditResult;
  durationMs?: number;
  denialReason?: ToolDenialReason;
}): void {
  const durationMs = typeof input.durationMs === "number" && Number.isFinite(input.durationMs)
    ? Math.max(0, Math.round(input.durationMs))
    : 0;
  console.info(JSON.stringify({
    event: "mcp_tool_audit",
    company: pseudonym(input.orgId),
    user: pseudonym(input.userId),
    requestId: /^[0-9a-f-]{36}$/iu.test(input.requestId) ? input.requestId : "invalid",
    tool: auditToolName(input.toolName),
    result: input.result,
    errorType: errorType(input.result),
    ...(input.result === "denied" && input.denialReason ? { denialReason: input.denialReason } : {}),
    durationMs,
    at: new Date().toISOString(),
  }));
}
