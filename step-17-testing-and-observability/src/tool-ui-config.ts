// Why: These tools get an MCP Apps widget; other tools stay callable as plain text.
// Kyun: Sirf yeh 15 tools ko MCP Apps widget milta hai; baqi sab tools plain text ki tarah call hote rehte hain.
// Does: Gives each listed tool a label, icon, group, and form or output mode for the shared tool panel.
// Kya karta hai: Har listed tool ko label, icon, group aur form ya output mode deta hai.
// If removed: The tools still work but their interactive widget views no longer open.
// Agar hataein: Tools kaam karte rahenge magar unke interactive widget views nahi khulenge.
export const toolUiConfigs = {
  get_company_settings: { title: "Company settings", group: "Company", icon: "document", mode: "output", fields: [] },
  update_company_settings: { title: "Update company settings", group: "Company", icon: "document", mode: "form", fields: [
    { key: "currency", label: "Currency (ISO code)", placeholder: "USD" }, { key: "fiscalYearStart", label: "Fiscal year start month", kind: "number" }, { key: "salesThreshold", label: "Sales threshold", kind: "number" },
  ] },
  invite_member: { title: "Invite teammate", group: "Company", icon: "user", mode: "form", fields: [
    { key: "email", label: "Verified email address", kind: "email" }, { key: "role", label: "Company role", kind: "select", options: ["member", "admin"] },
  ] },
  list_pending_invitations: { title: "Pending invitations", group: "Company", icon: "user", mode: "output", fields: [] },
  get_my_company: { title: "Selected company", group: "Company", icon: "user", mode: "output", fields: [] },
  list_my_companies: { title: "My companies", group: "Company", icon: "user", mode: "output", fields: [] },
  list_products: { title: "Product catalog", group: "Sales", icon: "box", mode: "form", fields: [{ key: "search", label: "Search products", placeholder: "Name, SKU, or category" }, { key: "limit", label: "Rows per page", kind: "number" }] },
  list_customers: { title: "Customers", group: "Sales", icon: "user", mode: "form", fields: [{ key: "search", label: "Search customers", placeholder: "Name, email, or city" }, { key: "limit", label: "Rows per page", kind: "number" }] },
  clear_draft: { title: "Clear draft order", group: "Orders", icon: "cart", mode: "form", fields: [] },
  create_customer: { title: "Create customer", group: "Sales", icon: "user", mode: "form", fields: [
    { key: "name", label: "Customer name" }, { key: "email", label: "Email address", kind: "email" }, { key: "city", label: "City" },
  ] },
  create_product: { title: "Create product", group: "Sales", icon: "box", mode: "form", fields: [
    { key: "productId", label: "Product ID / SKU" }, { key: "name", label: "Product name" }, { key: "categoryId", label: "Category ID" }, { key: "catalogPrice", label: "Catalog price (USD)", kind: "number" },
  ] },
  create_order: { title: "Confirm order", group: "Orders", icon: "cart", mode: "form", fields: [
    { key: "customerId", label: "Customer ID" }, { key: "items", label: "Items as JSON [{productId, quantity}]", kind: "textarea", placeholder: '[{"productId":"P1","quantity":2}]' },
    { key: "reviewedTotal", label: "Reviewed total (USD)" }, { key: "integrityToken", label: "Price review token" }, { key: "idempotencyKey", label: "Idempotency key" },
  ] },
  find_products: { title: "Find products", group: "Search", icon: "box", mode: "form", fields: [{ key: "query", label: "Describe the product you need", kind: "textarea" }] },
  bulk_import_orders: { title: "Import historical orders", group: "Imports", icon: "box", mode: "form", fields: [
    { key: "csv", label: "Orders CSV", kind: "textarea" }, { key: "idempotencyKey", label: "Idempotency key" },
  ] },
  approve_report: { title: "Approve and publish report", group: "Reports", icon: "chart", mode: "form", fields: [
    { key: "runId", label: "Report run ID" },
  ] },
  add_policy_document: { title: "Publish company policy", group: "Policy", icon: "document", mode: "form", fields: [
    { key: "documentId", label: "Document ID" }, { key: "title", label: "Title" },
    { key: "audience", label: "Audience", kind: "select", options: ["all_members"] },
    { key: "content", label: "Policy to publish", kind: "textarea" },
  ] },
  get_import_status: { title: "Import progress", group: "Imports", icon: "box", mode: "form", fields: [
    { key: "importId", label: "Import ID" }, { key: "offset", label: "Failed-row offset", kind: "number" }, { key: "limit", label: "Failed rows per page", kind: "number" },
  ] },
} as const;

export type ToolUiName = keyof typeof toolUiConfigs;

// Why: Each widget needs its own stable resource URI so a client can cache and reload it.
// Kyun: Har widget ko apna stable resource URI chahiye taake client usay cache aur reload kar sake.
// Does: Builds one URI per listed tool from the shared tool-panel bundle.
// Kya karta hai: Shared tool-panel bundle se har listed tool ke liye aik URI banata hai.
export const toolUiUri = (name: ToolUiName): string => {
  const version = name === "create_customer" || name === "create_order" ? 2 : 1;
  return `ui://stockroom/tool-panel/${name}-confirm-v${version}.html`;
};
