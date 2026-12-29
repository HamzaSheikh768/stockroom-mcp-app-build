import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { loadCompanyPlaybook } from "./skills";
import { widgetToolMeta } from "./order-widgets";
import { centsToDecimalString, totalCents } from "./order-integrity";
import { forTenant, tenantQuery, type TenantContext as DbContext, type TenantQueryValue } from "./postgres";
import { answerReport } from "./sales";
import { untrustedData } from "./untrusted-data";
import { widgetHtml } from "./widgets/generated";
import type { TenantContext, TenantDatabaseRoute } from "./tenant";
import { baselineForecast, dashboardInput, dashboardOutput, dashboardText, forecastOutput, forecastPeriods, nextPageOffset, type DashboardOutput, type DashboardSection } from "./dashboard-data";
import { dashboardViewGuide, matchesDashboardLayout } from "./dashboard-widget-catalog";

export const DASHBOARD_WIDGET_URI = "ui://stockroom/sales-dashboard-v1.html";
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const resourceMeta = { ui: { csp: { connectDomains: [], resourceDomains: [], frameDomains: [], baseUriDomains: [] }, prefersBorder: true, availableDisplayModes: ["inline", "fullscreen"] } };
type Row = { id: string; label: string; value: string | null };
type DbRow = Record<string, unknown>;

const importItem = z.strictObject({ importId: z.string(), total: z.number().int(), createdAt: z.string() });
const importsOutput = z.strictObject({ imports: z.array(importItem).max(10) });
const reportItem = z.strictObject({ runId: z.string(), year: z.number().int(), status: z.string(), stage: z.string(), createdAt: z.string() });
const reportsOutput = z.strictObject({ reports: z.array(reportItem).max(10) });

function dbContext(tenant: TenantContext, database: TenantDatabaseRoute): DbContext {
  return { orgId: tenant.orgId, connectionString: database.connectionString, viaHyperdrive: database.viaHyperdrive, onError: () => {} };
}

async function query<T extends DbRow>(ctx: DbContext, sql: string, values: TenantQueryValue[]): Promise<T[]> {
  return forTenant(ctx, async (client) => (await tenantQuery<T>(ctx, client, sql, values)).rows);
}

function moneyTotal(rows: Row[]): string {
  return centsToDecimalString(rows.reduce((sum, row) => sum + totalCents(row.value ?? "0.00"), 0n));
}

function salesPoints(rows: Row[], series?: string) {
  return rows.map((row) => ({ label: row.label, value: row.value ?? "0.00", ...(series ? { series } : {}) }));
}

async function sales(ctx: DbContext, question: "monthly_revenue" | "top_products" | "top_customers" | "revenue_by_city" | "order_count" | "average_order_value", start: string, end: string): Promise<Row[]> {
  const result = await answerReport(ctx, { question, start, end });
  return result.rows;
}

async function forecast(ctx: DbContext, now = new Date()) {
  const period = forecastPeriods(now);
  const months = await sales(ctx, "monthly_revenue", period.baselineStart, period.baselineEnd);
  return baselineForecast(months, now);
}

async function recentImports(tenant: TenantContext, ctx: DbContext) {
  const rows = await query<{ importId: string; total: number; createdAt: string }>(ctx,
    `SELECT import_id AS "importId", row_count AS total,
      to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "createdAt"
     FROM sales.order_imports WHERE org_id = $1 AND user_id = $2
     ORDER BY created_at DESC, import_id DESC LIMIT 10`, [ctx.orgId, tenant.userId]);
  return importsOutput.parse({ imports: rows });
}

async function recentReports(tenant: TenantContext, ctx: DbContext) {
  const rows = await query<{ runId: string; year: number; status: string; stage: string; createdAt: string }>(ctx,
    `SELECT run_id AS "runId", report_year AS year, status, current_stage AS stage,
      to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "createdAt"
     FROM sales.reports WHERE org_id = $1 AND starter_user_id = $2
     ORDER BY created_at DESC, run_id DESC LIMIT 10`, [ctx.orgId, tenant.userId]);
  return reportsOutput.parse({ reports: rows });
}

async function importSnapshot(tenant: TenantContext, ctx: DbContext, importId: string, offset: number) {
  const found = await query<{ importId: string; total: number }>(ctx,
    `SELECT import_id AS "importId", row_count AS total FROM sales.order_imports
     WHERE org_id = $1 AND import_id = $2 AND user_id = $3`, [ctx.orgId, importId, tenant.userId]);
  if (!found[0]) return null;
  const counts = await query<{ done: number; failed: number; pending: number }>(ctx,
    `SELECT count(*) FILTER (WHERE status='done')::int AS done,
      count(*) FILTER (WHERE status='failed')::int AS failed,
      count(*) FILTER (WHERE status='pending')::int AS pending
     FROM sales.order_import_rows WHERE org_id = $1 AND import_id = $2`, [ctx.orgId, importId]);
  const failures = await query<{ rowNo: number; reason: string }>(ctx,
    `SELECT row_no AS "rowNo", reason FROM sales.order_import_rows
     WHERE org_id = $1 AND import_id = $2 AND status='failed'
     ORDER BY row_no LIMIT 10 OFFSET $3`, [ctx.orgId, importId, offset]);
  return { ...found[0], done: counts[0]?.done ?? 0, failed: counts[0]?.failed ?? 0, pending: counts[0]?.pending ?? 0, failures };
}

async function reportSnapshot(tenant: TenantContext, ctx: DbContext, runId: string) {
  const rows = await query<{ runId: string; year: number; status: string; stage: string; summary: unknown }>(ctx,
    `SELECT run_id AS "runId", report_year AS year, status, current_stage AS stage, summary
     FROM sales.reports WHERE org_id = $1 AND run_id = $2 AND
       (starter_user_id = $3 OR status = 'published' OR $4::boolean)`,
    [ctx.orgId, runId, tenant.userId, tenant.role === "admin"]);
  const row = rows[0];
  if (!row) return null;
  const summary = row.summary && typeof row.summary === "object" && !Array.isArray(row.summary)
    ? row.summary as Record<string, unknown> : {};
  const results = row.status === "published" ? await query<{ id: string; label: string; total: string }>(ctx,
    `SELECT item_key AS id, label, sum(total)::numeric(20,2)::text AS total
     FROM sales.report_page_totals WHERE org_id = $1 AND run_id = $2 AND dimension = 'month'
     GROUP BY item_key, label ORDER BY item_key LIMIT 12`, [ctx.orgId, runId]) : [];
  return { ...row, revenueUsd: typeof summary.revenueUsd === "string" ? summary.revenueUsd : null, results };
}

async function orderSections(tenant: TenantContext, ctx: DbContext, input: z.infer<typeof dashboardInput>): Promise<DashboardSection[]> {
  let customerId = input.customerId;
  if (!customerId && input.customerSearch) {
    const matches = await query<{ customerId: string; name: string; city: string }>(ctx,
      `SELECT customer_id AS "customerId", name, city FROM sales.customers
       WHERE org_id = $1 AND (customer_id ILIKE $2 OR name ILIKE $2 OR email ILIKE $2)
       ORDER BY name, customer_id LIMIT 21`, [ctx.orgId, `%${input.customerSearch}%`]);
    if (matches.length !== 1) return [{ kind: "table", title: "Choose a customer", columns: ["Customer ID", "Name", "City"],
      rows: matches.slice(0, 20).map((row) => [row.customerId, row.name, row.city]), totalMatching: matches.length }];
    customerId = matches[0]!.customerId;
  }
  const filters = ["o.org_id = $1"];
  const values: TenantQueryValue[] = [ctx.orgId];
  const add = (value: TenantQueryValue) => { values.push(value); return `$${values.length}`; };
  if (input.start && input.end) {
    filters.push(`o.sold_at >= (${add(input.start)}::date::timestamp AT TIME ZONE 'UTC')`);
    filters.push(`o.sold_at < (${add(input.end)}::date::timestamp AT TIME ZONE 'UTC')`);
  }
  if (customerId) filters.push(`o.customer_id = ${add(customerId)}`);
  if (input.productId) filters.push(`EXISTS (SELECT 1 FROM sales.order_items item WHERE item.org_id=o.org_id AND item.order_id=o.order_id AND item.product_id=${add(input.productId)})`);
  const where = filters.join(" AND ");
  const count = await query<{ total: number }>(ctx, `SELECT count(*)::int AS total FROM sales.orders o WHERE ${where}`, values);
  const page = await query<{ orderId: string; customer: string; date: string; units: number; total: string }>(ctx,
    `SELECT o.order_id AS "orderId", customer.name AS customer,
      to_char(o.sold_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS date,
      coalesce(sum(item.quantity),0)::int AS units,
      coalesce(sum(item.quantity*item.unit_price),0)::numeric(20,2)::text AS total
     FROM sales.orders o JOIN sales.customers customer USING (org_id,customer_id)
     LEFT JOIN sales.order_items item USING (org_id,order_id)
     WHERE ${where} GROUP BY o.org_id,o.order_id,o.sold_at,customer.customer_id,customer.name
     ORDER BY o.sold_at DESC,o.order_id DESC LIMIT ${add(20)} OFFSET ${add(input.offset)}`, values);
  const totalMatching = count[0]?.total ?? 0;
  return [{ kind: "table", title: "Matching orders", columns: ["Order", "Customer", "Date UTC", "Units", "Total USD"],
    rows: page.map((row) => [row.orderId, row.customer, row.date, String(row.units), row.total]),
    totalMatching, nextOffset: nextPageOffset(input.offset, page.length, totalMatching), nextLabel: "Next 20 orders" }];
}

async function dashboardFor(tenant: TenantContext, database: TenantDatabaseRoute, userState: { getDraft(): Promise<unknown> }, input: z.infer<typeof dashboardInput>): Promise<DashboardOutput> {
  const ctx = dbContext(tenant, database);
  const sections: DashboardSection[] = [];
  let title = "Sales dashboard";
  let message = "Live data for your selected company. Dates are UTC; money is USD.";
  const start = input.start;
  const end = input.end;
  if (input.view === "overview" && start && end) {
    title = "Sales overview";
    const [monthly, orders, average, playbook] = await Promise.all([
      sales(ctx, "monthly_revenue", start, end), sales(ctx, "order_count", start, end),
      sales(ctx, "average_order_value", start, end), loadCompanyPlaybook(tenant, database),
    ]);
    const weakestMonth = monthly.reduce<Row | null>((lowest, row) => !lowest || totalCents(row.value ?? "0.00") < totalCents(lowest.value ?? "0.00") ? row : lowest, null);
    const nextStep = weakestMonth ? `Inspect the orders behind ${weakestMonth.label}, the lowest recorded month in this range.` : "Check whether orders were recorded in this period before drawing a trend conclusion.";
    sections.push({ kind: "kpi", title: "Revenue", value: `${moneyTotal(monthly)} USD` },
      { kind: "kpi", title: "Orders", value: orders[0]?.value ?? "0" },
      { kind: "kpi", title: "Average order value", value: `${average[0]?.value ?? "—"} USD` },
      { kind: "chart", title: "Monthly revenue", unit: "USD", points: salesPoints(monthly) },
      { kind: "note", title: "Sales insight and next step", text: `The selected period has ${orders[0]?.value ?? "0"} orders and ${moneyTotal(monthly)} USD in revenue. ${nextStep} Playbook sales threshold: ${playbook.salesThreshold.toFixed(2)} ${playbook.currency}. Check policy evidence before making a policy-backed recommendation.`, source: "Neon sales.orders and sales.order_items; company-playbook" });
  } else if (input.view === "compare" && start && end && input.compareStart && input.compareEnd) {
    title = "Period comparison";
    const [current, previous, currentAov, previousAov, currentOrders, previousOrders] = await Promise.all([
      sales(ctx, "monthly_revenue", start, end), sales(ctx, "monthly_revenue", input.compareStart, input.compareEnd),
      sales(ctx, "average_order_value", start, end), sales(ctx, "average_order_value", input.compareStart, input.compareEnd),
      sales(ctx, "order_count", start, end), sales(ctx, "order_count", input.compareStart, input.compareEnd),
    ]);
    const currentTotal = moneyTotal(current);
    const previousTotal = moneyTotal(previous);
    const prior = Number(previousTotal);
    const delta = prior ? `${(((Number(currentTotal) - prior) / prior) * 100).toFixed(1)}%` : "Not available (previous revenue is zero)";
    sections.push({ kind: "kpi", title: "Current revenue", value: `${currentTotal} USD` },
      { kind: "kpi", title: "Previous revenue", value: `${previousTotal} USD` },
      { kind: "kpi", title: "Change", value: delta },
      { kind: "kpi", title: "Current orders", value: currentOrders[0]?.value ?? "0" },
      { kind: "kpi", title: "Previous orders", value: previousOrders[0]?.value ?? "0" },
      { kind: "chart", title: "Revenue by month", unit: "USD", points: [...salesPoints(previous, "Previous"), ...salesPoints(current, "Current")] },
      { kind: "note", title: "Average order value", text: `Previous: ${previousAov[0]?.value ?? "—"} USD; current: ${currentAov[0]?.value ?? "—"} USD.` });
  } else if (input.view === "forecast") {
    title = "Next-quarter sales baseline";
    const result = await forecast(ctx);
    sections.push({ kind: "kpi", title: "Projected quarter revenue", value: result.forecastTotalUsd ? `${result.forecastTotalUsd} USD` : "Insufficient data" },
      { kind: "chart", title: "Actual and projected months", unit: "USD", points: [...result.baselineMonths.map((row) => ({ label: row.month, value: row.revenueUsd, series: "Actual" })), ...result.projectedMonths.map((row) => ({ label: row.month, value: row.revenueUsd, series: "Forecast" }))] },
      { kind: "note", title: "Method and limits", text: `${result.message} ${result.method}`, source: "Neon sales.orders and sales.order_items" });
  } else if ((input.view === "products" || input.view === "customers" || input.view === "cities") && start && end) {
    const by = input.view === "products" ? "top_products" : input.view === "customers" ? "top_customers" : "revenue_by_city";
    title = input.view === "products" ? "Product revenue" : input.view === "customers" ? "Customer revenue" : "Revenue by city";
    const rows = await sales(ctx, by, start, end);
    if (input.view === "customers") sections.push({ kind: "kpi", title: "Top customer revenue", value: rows[0]?.value ? `${rows[0].value} USD` : "No sales", detail: rows[0]?.label });
    sections.push({ kind: "chart", title, unit: "USD", points: salesPoints(rows.slice(0, 10)) },
      { kind: "table", title: "Ranked results", columns: ["ID", "Name", "Revenue USD"], rows: rows.map((row) => [row.id, row.label, row.value ?? "0.00"]) },
      { kind: "note", title: "Coverage", text: "At most 50 groups are returned. Do not treat the visible groups as complete company revenue when more groups exist." });
  } else if (input.view === "orders") {
    title = "Order drilldown";
    sections.push(...await orderSections(tenant, ctx, input));
  } else if (input.view === "draft") {
    title = "My draft order";
    const draft = z.strictObject({ customerId: z.string(), items: z.array(z.strictObject({ productId: z.string(), quantity: z.number().int() })).max(100) }).safeParse(await userState.getDraft());
    if (draft.success) sections.push({ kind: "form", title: "Saved draft", customerId: draft.data.customerId, items: draft.data.items });
    else sections.push({ kind: "note", title: "No draft", text: "There is no open draft order." });
    sections.push({ kind: "note", title: "Order safety", text: "Viewing this draft creates no order. Ask to edit it, then review the server-priced total before explicitly confirming submission." });
  } else if (input.view === "imports") {
    title = "My order import";
    const latest = input.importId ?? (await recentImports(tenant, ctx)).imports[0]?.importId;
    const snapshot = latest ? await importSnapshot(tenant, ctx, latest, input.offset) : null;
    if (snapshot) sections.push({ kind: "kpi", title: "Rows processed", value: `${snapshot.done + snapshot.failed} / ${snapshot.total}` },
      { kind: "progress", title: `Import ${snapshot.importId}`, total: snapshot.total, done: snapshot.done, failed: snapshot.failed, pending: snapshot.pending },
      { kind: "table", title: "Failed rows", columns: ["Row", "Reason"], rows: snapshot.failures.map((row) => [String(row.rowNo), row.reason]), totalMatching: snapshot.failed,
        nextOffset: nextPageOffset(input.offset, snapshot.failures.length, snapshot.failed), nextLabel: "Next 10 failed rows" });
    else sections.push({ kind: "note", title: "No import", text: "No import was found for your user in this company." });
  } else if (input.view === "reports") {
    title = "My sales report";
    const latest = input.runId ?? (await recentReports(tenant, ctx)).reports[0]?.runId;
    const snapshot = latest ? await reportSnapshot(tenant, ctx, latest) : null;
    if (snapshot) sections.push({ kind: "report", title: `Report ${snapshot.year}`, runId: snapshot.runId, year: snapshot.year, status: snapshot.status, stage: snapshot.stage, revenueUsd: snapshot.revenueUsd },
      { kind: "table", title: "Saved monthly results", columns: ["Month", "Revenue USD"], rows: snapshot.results.map((row) => [row.label, row.total]) },
      { kind: "note", title: "Status", text: "This is the saved Neon status. Refresh to check the latest run state; publication still requires the existing approval flow." });
    else sections.push({ kind: "note", title: "No report", text: "No visible report was found in this company." });
  }
  if (!sections.length) throw new Error("Dashboard view could not be filled.");
  const output = dashboardOutput.parse({ view: input.view, title, message, ...(start && end ? { start, end } : {}), sections });
  if (!matchesDashboardLayout(output)) throw new Error("Dashboard view produced an unexpected widget combination.");
  return output;
}

export function registerDashboardTools(server: McpServer, tenant: TenantContext, database: TenantDatabaseRoute, userState: { getDraft(): Promise<unknown> }): void {
  registerAppResource(server, "sales-dashboard-widget", DASHBOARD_WIDGET_URI, {
    description: "One composed sales dashboard card. The server chooses KPI, chart, table, form, report, progress, and note sections from the approved view; no navigation menu.",
    _meta: resourceMeta,
  }, async () => ({ contents: [{ uri: DASHBOARD_WIDGET_URI, mimeType: RESOURCE_MIME_TYPE, text: widgetHtml["sales-dashboard"], _meta: resourceMeta }] }));

  server.registerTool("get_sales_forecast", {
    title: "Forecast next quarter sales",
    description: "For a next-quarter forecast dashboard, use show_sales_dashboard view forecast first. This standalone read returns the selected company's explainable baseline from the latest three completed UTC months in Neon. No numeric forecast if three recorded months are unavailable.",
    inputSchema: z.strictObject({}), outputSchema: forecastOutput, annotations: readOnly,
  }, async () => {
    try {
      const output = await forecast(dbContext(tenant, database));
      return { content: [{ type: "text" as const, text: `${output.message} ${output.forecastTotalUsd ? `Projected quarter revenue: ${output.forecastTotalUsd} USD.` : "No numeric forecast is available."} ${output.method}` }], structuredContent: output, _meta: { cacheScope: "private" } };
    } catch { return { isError: true, content: [{ type: "text" as const, text: "Sales forecast is temporarily unavailable." }] }; }
  });

  server.registerTool("list_my_imports", {
    title: "List my recent imports", description: "For latest import progress in one card, use show_sales_dashboard view imports first. This standalone read finds up to ten recent order imports started by you in the selected company. No company or user ID is accepted.",
    inputSchema: z.strictObject({}), outputSchema: importsOutput, annotations: readOnly,
  }, async () => {
    try { const output = await recentImports(tenant, dbContext(tenant, database)); return { content: [{ type: "text" as const, text: `${output.imports.length} recent imports.` }], structuredContent: output, _meta: { cacheScope: "private" } }; }
    catch { return { isError: true, content: [{ type: "text" as const, text: "Import list is temporarily unavailable." }] }; }
  });

  server.registerTool("list_my_reports", {
    title: "List my recent reports", description: "For latest year-end report status and saved results in one card, use show_sales_dashboard view reports first. This standalone read finds up to ten recent sales reports started by you in the selected company. No company or user ID is accepted.",
    inputSchema: z.strictObject({}), outputSchema: reportsOutput, annotations: readOnly,
  }, async () => {
    try { const output = await recentReports(tenant, dbContext(tenant, database)); return { content: [{ type: "text" as const, text: `${output.reports.length} recent reports.` }], structuredContent: output, _meta: { cacheScope: "private" } }; }
    catch { return { isError: true, content: [{ type: "text" as const, text: "Report list is temporarily unavailable." }] }; }
  });

  registerAppTool(server, "show_sales_dashboard", {
    title: "Show a sales dashboard for my question",
    description: `Choose ONE approved view for the selected company; the server composes its KPI, chart, table, form, progress, report, and note widgets from live data. ${dashboardViewGuide} For dated views supply inclusive UTC start and exclusive UTC end (max 366 days); compare also needs compareStart and compareEnd. Orders needs customerId, customerSearch, or productId. Imports and reports default to your latest item. Never pass company or user IDs.`,
    inputSchema: dashboardInput, outputSchema: dashboardOutput, annotations: readOnly,
    _meta: widgetToolMeta(DASHBOARD_WIDGET_URI),
  }, async (raw) => {
    const parsed = dashboardInput.safeParse(raw);
    if (!parsed.success) return { isError: true, content: [{ type: "text" as const, text: parsed.error.issues[0]?.message ?? "Check the dashboard request." }] };
    try {
      const output = await dashboardFor(tenant, database, userState, parsed.data);
      return { content: [{ type: "text" as const, text: untrustedData(dashboardText(output)) }], structuredContent: output, _meta: { cacheScope: "private" } };
    } catch { return { isError: true, content: [{ type: "text" as const, text: "The dashboard could not load this company's data. Try again." }] }; }
  });
}
