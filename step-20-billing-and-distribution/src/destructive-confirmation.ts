import { createHash, createHmac } from "node:crypto";
import { createRequestStateCodec, type ServerContext } from "@modelcontextprotocol/server";
import type { TenantContext } from "./tenant";

const CONFIRMATIONS: Record<string, { word: string; consequence: string }> = {
  clear_draft: { word: "CLEAR", consequence: "permanently discard your current draft order" },
  remove_member: { word: "REMOVE", consequence: "remove this person from the company and revoke their next request" },
  bulk_import_orders: { word: "IMPORT", consequence: "queue and write the submitted historical orders" },
  submit_draft: { word: "SUBMIT", consequence: "submit the reviewed draft order" },
  create_order: { word: "CREATE", consequence: "create the reviewed order" },
  approve_report: { word: "APPROVE", consequence: "approve and publish this sales report" },
  update_company_settings: { word: "UPDATE", consequence: "replace the company's current settings" },
  update_company_playbook: { word: "UPDATE", consequence: "replace the company's current playbook" },
  invite_member: { word: "INVITE", consequence: "create a company invitation" },
  create_customer: { word: "CREATE", consequence: "create this customer record" },
  create_product: { word: "CREATE", consequence: "create this product record" },
  generate_sales_report: { word: "GENERATE", consequence: "start a potentially costly sales report" },
  start_sales_report: { word: "GENERATE", consequence: "start a potentially costly sales report" },
};

// These tools open MCP Apps that render the approval word and final button.
// Return the portable two-call proposal even when the host offers form elicitation,
// so approval stays inside the widget instead of being consumed by a host dialog.
const WIDGET_CONFIRMATIONS = new Set([
  "clear_draft", "bulk_import_orders", "create_order", "approve_report",
  "update_company_settings", "invite_member", "create_customer", "create_product",
]);

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${canonical(object[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function hashBusinessArgs(args: Record<string, unknown>): string {
  return createHash("sha256").update(canonical(args)).digest("hex");
}

function rpc(id: unknown, result: unknown, status = 200): Response {
  return Response.json({ jsonrpc: "2.0", id, result }, { status });
}

function refusal(id: unknown): Response {
  return Response.json({ jsonrpc: "2.0", id, error: { code: -32602, message: "Confirmation is missing, changed, expired, or belongs to another user or company." } }, { status: 403 });
}

function confirmationDetail(tool: string, args: Record<string, unknown>, reportMonthlyLimit?: number,
  reportMonthlyUsed?: number): string {
  // This runs before the tool's Zod parser. Never echo arbitrary keys or text from it.
  if ((tool === "generate_sales_report" || tool === "start_sales_report") &&
    typeof args.year === "number" && Number.isInteger(args.year) && args.year >= 2000 && args.year <= 2100)
    return `year: ${args.year}; this start uses 1 of ${reportMonthlyLimit ?? "your"} monthly report starts` +
      (reportMonthlyLimit && reportMonthlyUsed !== undefined
        ? ` (${Math.round(100 / reportMonthlyLimit)}% of the monthly limit; ${reportMonthlyUsed} already used)` : "");
  if (tool === "invite_member" && (args.role === "member" || args.role === "admin")) return `role: ${args.role}`;
  if (tool === "update_company_settings" && (args.currency === "USD" || args.currency === "EUR" || args.currency === "GBP")) return `currency: ${args.currency}`;
  if (tool === "create_order" && Array.isArray(args.items) && args.items.length >= 1 && args.items.length <= 100) return `${args.items.length} line item(s)`;
  return "";
}

type Call = { jsonrpc: string; id: unknown; method: string; params: {
  name: string; arguments?: Record<string, unknown>; requestState?: unknown;
  inputResponses?: Record<string, unknown>; _meta?: Record<string, unknown>;
} };

export type ConfirmationDenial = "key_unavailable" | "invalid_shape" | "invalid_state" | "invalid_answer" | "nonce_unavailable";

/** No user token or secret appears in the signed payload; the binding is HMAC tagged by the SDK. */
export async function confirmDestructiveCall(
  request: Request, tenant: TenantContext, workerSecret: string,
  claim: (nonce: string, expiresAt: number) => Promise<boolean>,
  onDenial?: (reason: ConfirmationDenial) => void,
  reportMonthlyLimit?: number,
  reportMonthlyUsed?: number,
): Promise<Response | Request> {
  let call: Call;
  try { call = await request.clone().json() as Call; } catch { return request; }
  if (call?.method !== "tools/call" || !call.params || typeof call.params.name !== "string") return request;
  const policy = CONFIRMATIONS[call.params.name];
  if (!policy) return request;
  // The review call only prepares and displays the order; the "yes" call submits it.
  if (call.params.name === "submit_draft" && call.params.arguments?.confirmation === "review") return request;
  const reject = (reason: ConfirmationDenial) => {
    onDenial?.(reason);
    return refusal(call.id);
  };
  if (new TextEncoder().encode(workerSecret).length < 32) return reject("key_unavailable");
  const args = { ...(call.params.arguments ?? {}) };
  const confirmationToken = args.__approvalToken;
  const confirmation = args.__approvalWord;
  delete args.__approvalToken;
  delete args.__approvalWord;
  const digest = hashBusinessArgs(args);
  const binding = JSON.stringify([tenant.orgId, tenant.userId, "tools/call", call.params.name, digest]);
  const key = createHmac("sha256", workerSecret).update("step-20/destructive-confirmation/v1").digest();
  const codec = createRequestStateCodec<{ channel: "form" | "plain"; nonce: string; expiresAt: number }>({
    key, ttlSeconds: 300, bind: () => binding,
  });
  const context = { mcpReq: { method: "tools/call" } } as ServerContext;
  const state = call.params.requestState;
  if (state !== undefined || confirmationToken !== undefined || confirmation !== undefined || call.params.inputResponses !== undefined) {
    let nonce = "";
    let expiresAt = 0;
    if (typeof state === "string" && confirmationToken === undefined) {
      try {
        const decoded = await codec.verify(state, context);
        const answer = call.params.inputResponses?.confirm;
        if (decoded.channel !== "form" || !answer || typeof answer !== "object" ||
          (answer as { action?: unknown }).action !== "accept" ||
          (answer as { content?: { confirmation?: unknown } }).content?.confirmation !== policy.word) return reject("invalid_answer");
        nonce = decoded.nonce;
        expiresAt = decoded.expiresAt;
      } catch { return reject("invalid_state"); }
    } else if (typeof confirmationToken === "string" && state === undefined) {
      try {
        const decoded = await codec.verify(confirmationToken, context);
        if (decoded.channel !== "plain" || confirmation !== policy.word) return reject("invalid_answer");
        nonce = decoded.nonce;
        expiresAt = decoded.expiresAt;
      } catch { return reject("invalid_state"); }
    } else return reject("invalid_shape");
    if (!await claim(nonce, expiresAt)) return reject("nonce_unavailable");
    call.params.arguments = args;
    delete call.params.requestState;
    delete call.params.inputResponses;
    const headers = new Headers(request.headers);
    headers.delete("Content-Length");
    return new Request(request, { headers, body: JSON.stringify(call) });
  }

  const detail = confirmationDetail(call.params.name, args, reportMonthlyLimit, reportMonthlyUsed);
  const message = `This will ${policy.consequence}${detail ? ` (${detail})` : ""}. Type ${policy.word} to confirm.`;
  const payload = { nonce: crypto.randomUUID(), expiresAt: Date.now() + 300_000 };
  const capabilities = call.params._meta?.["io.modelcontextprotocol/clientCapabilities"] as { elicitation?: { form?: unknown } } | undefined;
  if (!WIDGET_CONFIRMATIONS.has(call.params.name) && capabilities?.elicitation &&
      (Object.keys(capabilities.elicitation).length === 0 || "form" in capabilities.elicitation)) {
    return rpc(call.id, {
      resultType: "input_required",
      requestState: await codec.mint({ ...payload, channel: "form" }, context),
      inputRequests: { confirm: { method: "elicitation/create", params: {
        mode: "form", message,
        requestedSchema: { type: "object", properties: { confirmation: {
          type: "string", description: `Type ${policy.word} to confirm.`, minLength: 1, maxLength: 32,
        } }, required: ["confirmation"] },
      } } },
    });
  }
  const token = await codec.mint({ ...payload, channel: "plain" }, context);
  const reviewedImport = call.params.name === "bulk_import_orders" &&
    typeof args.csv === "string" && args.csv.length > 0 && args.csv.length <= 65_536 &&
    typeof args.idempotencyKey === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(args.idempotencyKey)
    ? { csv: args.csv, idempotencyKey: args.idempotencyKey } : undefined;
  const reviewedReport = (call.params.name === "generate_sales_report" || call.params.name === "start_sales_report") &&
    typeof args.year === "number" && Number.isInteger(args.year) && args.year >= 2000 && args.year <= 2100 &&
    typeof args.idempotencyKey === "string" && args.idempotencyKey.length <= 128 && /^[A-Za-z0-9._:-]{8,128}$/.test(args.idempotencyKey.trim())
    ? { tool: call.params.name, year: args.year, idempotencyKey: args.idempotencyKey } : undefined;
  // This path returns directly from HTTP, so the SDK cannot supply the modern wire discriminator.
  const protocolVersion = request.headers.get("MCP-Protocol-Version") ?? call.params._meta?.["io.modelcontextprotocol/protocolVersion"];
  const legacyWire = typeof protocolVersion === "string" && protocolVersion < "2026-07-28";
  return rpc(call.id, {
    ...(legacyWire ? {} : { resultType: "complete" }),
    content: [{ type: "text", text: `${message} Repeat the same tool call with __approvalToken and __approvalWord: ${policy.word}.` }],
    ...(reviewedImport ? { _meta: { reviewedImport } } : {}),
    structuredContent: {
      status: "confirmation_required", message, confirmationToken: token, confirmationWord: policy.word,
      ...(reviewedReport ? { reviewedReport } : {}),
      ...(call.params.name === "approve_report" && typeof args.runId === "string" &&
        /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(args.runId)
        ? { reviewedApproval: { runId: args.runId } } : {}),
      ...(call.params.name === "create_customer" && typeof args.name === "string" &&
        typeof args.email === "string" && typeof args.city === "string"
        ? { reviewedCustomer: { name: args.name, email: args.email, city: args.city } } : {}),
    } });
}
