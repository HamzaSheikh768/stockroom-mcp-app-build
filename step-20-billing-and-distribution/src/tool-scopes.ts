import type { JWTPayload } from "jose";

export const STOCKROOM_SCOPES = ["stockroom.read", "stockroom.write", "stockroom.admin"] as const;
type ToolScope = (typeof STOCKROOM_SCOPES)[number];

const tools: Record<string, ToolScope> = {
  list_my_companies: "stockroom.read", get_company_settings: "stockroom.read",
  get_company_playbook: "stockroom.read", list_pending_invitations: "stockroom.admin",
  list_company_members: "stockroom.admin", get_my_company: "stockroom.read",
  list_recent_events: "stockroom.read", get_import_status: "stockroom.read",
  search_sales_policy: "stockroom.read", find_products: "stockroom.read",
  view_draft: "stockroom.read", describe_schema: "stockroom.read",
  answer_business_question: "stockroom.read", compare_designs: "stockroom.read",
  list_products: "stockroom.read", list_customers: "stockroom.read",
  list_orders: "stockroom.read", get_sales_summary: "stockroom.read",
  show_order_form: "stockroom.read", get_report_status: "stockroom.read",
  show_sales_dashboard: "stockroom.read", get_sales_forecast: "stockroom.read",
  list_my_imports: "stockroom.read", list_my_reports: "stockroom.read",
  get_my_plan: "stockroom.read", get_my_usage: "stockroom.read", request_upgrade: "stockroom.admin",
  add_to_draft: "stockroom.write", clear_draft: "stockroom.write",
  submit_draft: "stockroom.write", create_customer: "stockroom.write",
  create_product: "stockroom.write", prepare_order: "stockroom.write",
  create_order: "stockroom.write", generate_sales_report: "stockroom.write",
  start_sales_report: "stockroom.write", approve_report: "stockroom.write",
  update_company_settings: "stockroom.admin", update_company_playbook: "stockroom.admin",
  invite_member: "stockroom.admin", remove_member: "stockroom.admin",
  bulk_import_orders: "stockroom.admin", add_policy_document: "stockroom.admin",
};

export function hasToolScopePolicy(name: string): boolean {
  return Object.hasOwn(tools, name);
}

/** A scope only limits the token; current DB membership and role remain mandatory. */
export function missingToolScope(name: string, claims: JWTPayload): ToolScope | null {
  const required = tools[name];
  if (!required) return null;
  const granted = typeof claims.scope === "string" ? claims.scope.split(/\s+/u) : [];
  return granted.includes(required) ? null : required;
}

export function requiresAdminRole(name: string): boolean {
  return tools[name] === "stockroom.admin";
}

export function forbiddenToolResponse(id: unknown, reason: string): Response {
  return Response.json({ jsonrpc: "2.0", id, error: { code: -32003, message: `403 Forbidden: ${reason}` } }, { status: 403 });
}

export async function toolCallName(request: Request): Promise<{ id: unknown; name: string; arguments: Record<string, unknown> } | null> {
  if (request.method !== "POST") return null;
  try {
    const body: unknown = await request.clone().json();
    if (!body || typeof body !== "object" || Array.isArray(body)) return null;
    const call = body as { id?: unknown; method?: unknown; params?: unknown };
    if (call.method !== "tools/call" || !call.params || typeof call.params !== "object") return null;
    const name = (call.params as { name?: unknown }).name;
    const args = (call.params as { arguments?: unknown }).arguments;
    return typeof name === "string" ? { id: call.id ?? null, name,
      arguments: args && typeof args === "object" && !Array.isArray(args) ? args as Record<string, unknown> : {} } : null;
  } catch { return null; }
}

export function insufficientScopeResponse(id: unknown, required: ToolScope, resource: string): Response {
  return Response.json({ jsonrpc: "2.0", id, error: { code: -32003, message: `403 Forbidden: ${required} scope required.` } }, {
    status: 403,
    headers: { "WWW-Authenticate": `Bearer error="insufficient_scope", scope="${required}", resource_metadata="${new URL("/.well-known/oauth-protected-resource/mcp", resource).href}"` },
  });
}
