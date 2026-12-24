import { createHash } from "node:crypto";

export type AuditResult = "ok" | "tool_error" | "confirmation_required" | "denied" | "rate_limited" | "server_error" | "streamed_uninspected";

function pseudonym(value: string | undefined): string {
  return value ? createHash("sha256").update(value).digest("hex").slice(0, 20) : "unknown";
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
    if (payload.result?.isError === true) return "tool_error";
    return "ok";
  } catch {
    return "server_error";
  }
}

/** Pseudonymous identifiers, safe tool name and result only; never bodies or credentials. */
export function auditMcpCall(input: {
  orgId?: string;
  userId?: string;
  requestId: string;
  toolName: string | null;
  result: AuditResult;
}): void {
  const tool = input.toolName && /^[a-z][a-z0-9_]{0,79}$/u.test(input.toolName)
    ? input.toolName : "invalid_or_missing";
  console.info("mcp_tool_audit", {
    company: pseudonym(input.orgId),
    user: pseudonym(input.userId),
    requestId: /^[0-9a-f-]{36}$/iu.test(input.requestId) ? input.requestId : "invalid",
    tool,
    result: input.result,
    at: new Date().toISOString(),
  });
}
