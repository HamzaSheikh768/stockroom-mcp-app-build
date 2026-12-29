import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { approvalFields } from "./approval-fields";
import { untrustedData } from "./untrusted-data";
import { tenantObjectName } from "./tenant";
import { databaseErrorCategory, safeErrorDetail, forTenant, tenantQuery, type TenantContext, type TenantQueryValue } from "./postgres";
import { tenantKey, type TenantContext as RequestTenantContext } from "./tenant";
import { userWriteLimit, type WriteLimitCheck } from "./write-limit";
import { productKeywordPredicate } from "./catalog-keywords";
import {
  CLEANUP_LIMIT, KEY_REPLAY_WINDOW_MS, TOKEN_TTL_MS,
  centsToDecimalString, hashOrderInput, isExpiredByWindow,
  logIntegrity, mintIntegrityToken, normalizeOrderInput,
  parseOrderIntegrityKeyring, totalCents, verifyIntegrityToken,
  type OrderIntegrityKeyring,
} from "./order-integrity";
import { ORDERS_WIDGET_URI, SALES_WIDGET_URI, ORDER_FORM_WIDGET_URI, widgetToolMeta } from "./order-widgets";
import { insertOrderEvents, markEventsPublished, publishEventPointers } from "./events";

const questions = [
  "monthly_revenue", "top_products", "top_customers", "revenue_by_category", "revenue_by_city",
  "order_count", "average_order_value", "units_sold", "repeat_customers", "recent_orders",
] as const;

type UserStateApi = {
  getDraft(): Promise<unknown>;
  updateDraft(input: unknown): Promise<unknown>;
  clearDraft(): Promise<{ cleared: boolean }>;
  consumeWrite(): Promise<{ allowed: true; remaining: number } | { allowed: false; retryAt: number }>;
  savePrepared(input: unknown): Promise<void>;
  getPrepared(): Promise<unknown>;
};

export const reportInput = z.strictObject({
  question: z.enum(questions),
  start: z.iso.date().describe("Inclusive UTC date, YYYY-MM-DD."),
  end: z.iso.date().describe("Exclusive UTC date, YYYY-MM-DD, up to 366 days after start."),
}).refine(({ start, end }) => validReportRange({ question: "monthly_revenue", start, end }), {
  message: "Choose a positive UTC date range of at most 366 days.", path: ["end"],
});

const reportOutput = z.object({
  question: z.enum(questions),
  rows: z.array(z.object({
    id: z.string(),
    label: z.string(),
    value: z.string().nullable(),
  })).max(50),
  unit: z.enum(["USD", "orders", "items"]),
});
const comparisonOutput = z.object({
  rows: z.array(z.object({
    customerId: z.string(),
    customer: z.string(),
    stagingCities: z.array(z.string()).max(50),
    normalizedCity: z.string(),
  })).max(50),
});
const descriptionOutput = z.object({
  tables: z.array(z.object({
    name: z.string(), purpose: z.string(), rowCount: z.number().int().nonnegative(),
    columns: z.array(z.string()), primaryKey: z.array(z.string()), references: z.array(z.string()),
  })),
  scope: z.string(),
});
const orderListInput = z.strictObject({
  start: z.iso.date().optional().describe("Inclusive UTC start date; provide together with end."),
  end: z.iso.date().optional().describe("Exclusive UTC end date; provide together with start."),
  customerId: z.string().trim().min(1).max(128).optional(),
  productId: z.string().trim().min(1).max(128).optional(),
  limit: z.number().int().min(1).max(50).default(20),
  cursor: z.string().min(1).max(512).optional().describe("Cursor returned by the previous list_orders page."),
}).superRefine((input, context) => {
  if ((input.start === undefined) !== (input.end === undefined)) {
    context.addIssue({ code: "custom", message: "Provide both start and end, or neither.", path: [input.start === undefined ? "start" : "end"] });
  } else if (input.start && input.end && !validReportRange({ question: "monthly_revenue", start: input.start, end: input.end })) {
    context.addIssue({ code: "custom", message: "Choose a positive UTC date range of at most 366 days.", path: ["end"] });
  }
});
const orderListOutput = z.object({
  rows: z.array(z.object({
    orderId: z.string(), customerId: z.string(), customerName: z.string(), city: z.string(),
    soldAt: z.iso.datetime(), lineCount: z.number().int(), units: z.number().int(), total: z.string(),
  })).max(50),
  totalMatching: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  nextCursor: z.string().nullable(),
});
const catalogListInput = z.strictObject({
  search: z.string().trim().min(1).max(128).optional().describe("Search by product name/SKU/category or customer name/email/city."),
  limit: z.number().int().min(1).max(50).default(20),
  cursor: z.string().min(1).max(512).optional(),
});
const productListOutput = z.object({
  rows: z.array(z.object({ productId: z.string(), name: z.string(), category: z.string(), catalogPrice: z.string() })).max(50),
  totalMatching: z.number().int().nonnegative(), page: z.number().int().positive(), nextCursor: z.string().nullable(),
});
const customerListOutput = z.object({
  rows: z.array(z.object({ customerId: z.string(), name: z.string(), email: z.string(), city: z.string() })).max(50),
  totalMatching: z.number().int().nonnegative(), page: z.number().int().positive(), nextCursor: z.string().nullable(),
});
const createCustomerInputSchema = z.strictObject({
  name: z.string().trim().min(1, "Customer name is required.").max(200, "Customer name must be at most 200 characters.").regex(/^[^\u0000-\u001F\u007F]+$/, "Customer name contains invalid control characters."),
  email: z.string().trim().min(1, "Customer email is required.").max(254, "Customer email must be at most 254 characters.").email("Enter a valid customer email.").transform((email) => email.toLowerCase()),
  city: z.string().trim().min(1, "Customer city is required.").max(120, "Customer city must be at most 120 characters.").regex(/^[^\u0000-\u001F\u007F]+$/, "Customer city contains invalid control characters."),
});
export const createProductInputSchema = z.strictObject({
  name: z.string().trim().min(1, "Product name is required.").max(200, "Product name must be at most 200 characters.").regex(/^[^\u0000-\u001F\u007F]+$/, "Product name contains invalid control characters."),
  category: z.string().trim().min(1, "Category is required.").max(120, "Category must be at most 120 characters.").regex(/^[^\u0000-\u001F\u007F]+$/, "Category contains invalid control characters."),
  catalogPrice: z.string().trim().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/, "Enter a non-negative price with at most two decimal places."),
});
const createProductSuccessOutput = z.object({
  productId: z.string(), name: z.string(), category: z.string(), catalogPrice: z.string(),
});
const createProductFailureOutput = z.object({
  status: z.literal("error"),
  code: z.enum(["invalid_input", "admin_required"]),
  field: z.string(),
  message: z.string(),
  recoverable: z.literal(true),
});
const createProductOutput = z.union([createProductSuccessOutput, createProductFailureOutput]);
const createCustomerSuccessOutput = z.object({
  customerId: z.string(), name: z.string(), email: z.email(), city: z.string(),
});
const createCustomerFailureOutput = z.object({
  status: z.literal("error"),
  code: z.enum(["invalid_input", "email_exists"]),
  field: z.string(),
  message: z.string(),
  recoverable: z.literal(true),
});
const createCustomerOutput = z.union([createCustomerSuccessOutput, createCustomerFailureOutput]);
const summaryInput = z.strictObject({
  by: z.enum(["month", "product", "customer"]),
  start: z.iso.date().describe("Inclusive UTC date."),
  end: z.iso.date().describe("Exclusive UTC date, within 366 days of start."),
}).refine(({ start, end }) => validReportRange({ question: "monthly_revenue", start, end }), {
  message: "Choose a positive UTC date range of at most 366 days.", path: ["end"],
});
const summaryOutput = z.object({
  by: z.enum(["month", "product", "customer"]),
  rows: z.array(z.object({ id: z.string(), label: z.string(), total: z.string() })).max(50),
});
export const createOrderInputSchema = z.strictObject({
  customerId: z.string().trim().min(1, "Customer ID is required.").max(128, "Customer ID must be at most 128 characters.").regex(/^[^\u0000-\u001F\u007F]+$/, "Customer ID contains invalid control characters."),
  items: z.array(z.strictObject({
    productId: z.string().trim().min(1, "Product ID is required.").max(128, "Product ID must be at most 128 characters.").regex(/^[^\u0000-\u001F\u007F]+$/, "Product ID contains invalid control characters."),
    quantity: z.number().int("Quantity must be a whole number.").min(1, "Quantity must be at least 1.").max(10000, "Quantity must be at most 10000."),
  })).min(1, "Add at least one order item.").max(100, "An order can contain at most 100 items."),
}).superRefine(({ items }, context) => {
  const seen = new Set<string>();
  items.forEach((item, index) => {
    if (seen.has(item.productId)) {
      context.addIssue({ code: "custom", message: "List each product once and combine its quantities.", path: ["items", index, "productId"] });
    }
    seen.add(item.productId);
  });
});
type CreateOrderInput = z.infer<typeof createOrderInputSchema>;
type CreateCustomerInput = z.infer<typeof createCustomerInputSchema>;
type CreateProductInput = z.infer<typeof createProductInputSchema>;
const orderSuccessOutput = z.object({
  orderId: z.string(), soldAt: z.iso.datetime(), customerId: z.string(), customerName: z.string(),
  customerEmail: z.string(), city: z.string(), itemCount: z.number().int(),
  items: z.array(z.object({ productId: z.string(), productName: z.string(), quantity: z.number().int(), unitPrice: z.string(), lineTotal: z.string() })).max(100),
  total: z.string(),
});
const orderFailureOutput = z.object({
  status: z.literal("error"),
  code: z.enum(["invalid_input", "customer_unavailable", "product_unavailable", "related_record_changed"]),
  field: z.string(),
  message: z.string(),
  recoverable: z.literal(true),
});
const orderOutput = z.union([orderSuccessOutput, orderFailureOutput]);
const preparedLineOutput = z.object({
  productId: z.string(),
  productName: z.string(),
  quantity: z.number().int(),
  unitPrice: z.string(),
  lineTotal: z.string(),
});
const prepareOrderOutput = z.object({
  status: z.literal("ready_for_confirmation"),
  customerId: z.string(),
  customerName: z.string(),
  city: z.string(),
  lines: z.array(preparedLineOutput).max(100),
  reviewedTotal: z.string(),
  reviewedTotalCents: z.string(),
  idempotencyKey: z.string(),
  integrityToken: z.string(),
  tokenExpiresAt: z.iso.datetime(),
  expiresInSeconds: z.number().int(),
  inputHash: z.string(),
  message: z.string(),
});
const prepareOrderFailureOutput = z.object({
  status: z.literal("error"),
  code: z.enum(["invalid_input", "customer_unavailable", "product_unavailable", "related_record_changed", "database_unavailable"]),
  field: z.string(),
  message: z.string(),
  recoverable: z.literal(true),
});
const prepareOrderResultOutput = z.union([prepareOrderOutput, prepareOrderFailureOutput]);

const createOrderConfirmedInputSchema = createOrderInputSchema.extend({
  reviewedTotal: z.string().trim().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{2})$/, "Reviewed total must be a decimal amount like 12.34."),
  integrityToken: z.string().trim().min(1).max(4096),
  idempotencyKey: z.string().trim().min(1).max(200),
});
const createOrderConfirmedFailureOutput = z.object({
  status: z.literal("error"),
  code: z.enum([
    "invalid_input", "confirmation_required", "invalid_token", "expired_token", "token_mismatch",
    "price_changed", "customer_unavailable", "product_unavailable", "related_record_changed",
    "idempotency_conflict", "replayed", "database_unavailable",
  ]),
  field: z.string(),
  message: z.string(),
  recoverable: z.literal(true),
});
const createOrderConfirmedOutput = z.union([orderSuccessOutput, createOrderConfirmedFailureOutput]);

const showOrderFormOutput = z.object({
  status: z.literal("ready"),
  message: z.string(),
  defaults: z.object({
    customerId: z.string().optional(),
    items: z.array(z.object({ productId: z.string(), quantity: z.number().int() })).max(100),
  }),
});

export function validateCreateOrderInput(input: unknown) {
  const result = createOrderInputSchema.safeParse(input);
  if (result.success) return { success: true as const, data: result.data };
  const issue = result.error.issues[0];
  return {
    success: false as const,
    error: {
      status: "error" as const,
      code: "invalid_input" as const,
      field: issue?.path.join(".") || "input",
      message: issue?.message ?? "The order input is invalid.",
      recoverable: true as const,
    },
  };
}

// All identifiers and SQL fragments are defined here. Model input selects a query and supplies dates only.
const reportBase = `
  WITH orders_in_range AS (
    SELECT org_id, order_id, customer_id, sold_at FROM sales.orders
    WHERE org_id = $1 AND sold_at >= ($2::date::timestamp AT TIME ZONE 'UTC')
      AND sold_at < ($3::date::timestamp AT TIME ZONE 'UTC')
  ), lines AS (
    SELECT o.org_id, o.order_id, o.customer_id, o.sold_at, i.product_id, i.quantity,
           i.quantity * i.unit_price AS revenue
    FROM orders_in_range o
    JOIN sales.order_items i USING (org_id, order_id)
  )
`;

const reportQueries: Record<(typeof questions)[number], string> = {
  monthly_revenue: `SELECT to_char(sold_at AT TIME ZONE 'UTC', 'YYYY-MM') AS id,
    to_char(sold_at AT TIME ZONE 'UTC', 'YYYY-MM') AS label, sum(revenue)::text AS value
    FROM lines GROUP BY 1, 2 ORDER BY id LIMIT 50`,
  top_products: `SELECT p.product_id AS id, p.name AS label, sum(l.revenue)::text AS value
    FROM lines l JOIN sales.products p USING (org_id, product_id)
    GROUP BY p.product_id, p.name ORDER BY sum(l.revenue) DESC, id ASC LIMIT 50`,
  top_customers: `SELECT c.customer_id AS id, c.name AS label, sum(l.revenue)::text AS value
    FROM lines l JOIN sales.customers c USING (org_id, customer_id)
    GROUP BY c.customer_id, c.name ORDER BY sum(l.revenue) DESC, id ASC LIMIT 50`,
  revenue_by_category: `SELECT c.category_id AS id, c.name AS label, sum(l.revenue)::text AS value
    FROM lines l JOIN sales.products p USING (org_id, product_id)
    JOIN sales.categories c USING (org_id, category_id)
    GROUP BY c.category_id, c.name ORDER BY sum(l.revenue) DESC, id ASC LIMIT 50`,
  revenue_by_city: `SELECT c.city AS id, c.city AS label, sum(l.revenue)::text AS value
    FROM lines l JOIN sales.customers c USING (org_id, customer_id)
    GROUP BY c.city ORDER BY sum(l.revenue) DESC, id ASC LIMIT 50`,
  order_count: `SELECT 'total' AS id, 'Orders' AS label, count(*)::text AS value FROM orders_in_range`,
  average_order_value: `SELECT 'average' AS id, 'Average order value' AS label,
    round(coalesce((SELECT sum(revenue) FROM lines), 0) /
      nullif((SELECT count(DISTINCT order_id) FROM orders_in_range), 0), 2)::text AS value`,
  units_sold: `SELECT 'total' AS id, 'Units sold' AS label, coalesce(sum(quantity), 0)::text AS value FROM lines`,
  repeat_customers: `SELECT c.customer_id AS id, c.name AS label, count(DISTINCT o.order_id)::text AS value
    FROM orders_in_range o JOIN sales.customers c USING (org_id, customer_id)
    GROUP BY c.customer_id, c.name HAVING count(DISTINCT o.order_id) >= 2
    ORDER BY count(DISTINCT o.order_id) DESC, id ASC LIMIT 50`,
  recent_orders: `SELECT o.order_id AS id, to_char(o.sold_at AT TIME ZONE 'UTC',
    'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS label, coalesce(sum(l.revenue), 0.00)::text AS value
    FROM orders_in_range o LEFT JOIN lines l USING (org_id, order_id)
    GROUP BY o.order_id, o.sold_at ORDER BY o.sold_at DESC, o.order_id DESC LIMIT 50`,
};

export function reportSql(question: (typeof questions)[number]) {
  return reportBase + reportQueries[question];
}

const comparisonQuery = `
  WITH conflicting AS (
    SELECT customer_id FROM staging.flat_sales WHERE org_id = $1
    GROUP BY customer_id HAVING count(DISTINCT customer_city) > 1
  )
  SELECT c.customer_id AS "customerId", c.name AS customer, c.city AS "normalizedCity",
    ARRAY(SELECT DISTINCT f.customer_city FROM staging.flat_sales f
          WHERE f.org_id = $1 AND f.customer_id = c.customer_id ORDER BY f.customer_city LIMIT 50) AS "stagingCities"
  FROM conflicting JOIN sales.customers c USING (customer_id)
  WHERE c.org_id = $1 ORDER BY c.customer_id LIMIT 50
`;

const schema = descriptionOutput.parse({
  scope: "Every row belongs to the selected company. All table links include org_id. Order items preserve the price paid at the time of sale.",
  tables: [
    { name: "staging.flat_sales", purpose: "Original spreadsheet rows used to compare the normalized design.", rowCount: 0, columns: ["org_id", "source_row_id", "order_id", "sold_at", "customer_id", "customer_name", "customer_email", "customer_city", "product_ids", "product_names", "category_names", "quantities", "unit_prices"], primaryKey: ["org_id", "source_row_id"], references: [] },
    { name: "sales.customers", purpose: "Customer names, email addresses and cities.", rowCount: 0, columns: ["org_id", "customer_id", "name", "email", "city"], primaryKey: ["org_id", "customer_id"], references: [] },
    { name: "sales.categories", purpose: "Product categories.", rowCount: 0, columns: ["org_id", "category_id", "name"], primaryKey: ["org_id", "category_id"], references: [] },
    { name: "sales.products", purpose: "Product catalog and current catalog prices.", rowCount: 0, columns: ["org_id", "product_id", "category_id", "name", "catalog_price"], primaryKey: ["org_id", "product_id"], references: ["sales.categories (org_id, category_id)"] },
    { name: "sales.orders", purpose: "Customer orders and order dates.", rowCount: 0, columns: ["org_id", "order_id", "customer_id", "sold_at"], primaryKey: ["org_id", "order_id"], references: ["sales.customers (org_id, customer_id)"] },
    { name: "sales.order_items", purpose: "Order lines with quantity and the price captured at the time of sale.", rowCount: 0, columns: ["org_id", "source_row_id", "item_no", "order_id", "product_id", "quantity", "unit_price"], primaryKey: ["org_id", "source_row_id", "item_no"], references: ["sales.orders (org_id, order_id)", "sales.products (org_id, product_id)"] },
  ],
});

function markdownCell(value: string | number) {
  return String(value).replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ");
}

function markdownTable(headers: string[], rows: Array<Array<string | number>>) {
  if (!rows.length) return "No rows to display.";
  return [
    `| ${headers.map(markdownCell).join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.map(markdownCell).join(" | ")} |`),
  ].join("\n");
}

async function describeSchema(ctx: TenantContext) {
  return forTenant(ctx, async (client) => {
    const tables = [];
    for (const table of schema.tables) {
      const result = await tenantQuery<{ rowCount: number }>(ctx, client,
        `SELECT count(*)::int AS "rowCount" FROM ${table.name} WHERE org_id = $1`, [ctx.orgId]);
      tables.push({ ...table, rowCount: result.rows[0]?.rowCount ?? 0 });
    }
    return descriptionOutput.parse({ scope: schema.scope, tables });
  });
}

function schemaTextFor(output: z.infer<typeof descriptionOutput>) {
  return [
    "## Stockroom sales database",
    "Current recorded row counts for the selected company:",
    markdownTable(["Table", "Rows", "Purpose"], output.tables.map(({ name, rowCount, purpose }) => [name, rowCount, purpose])),
    "",
    ...output.tables.map(({ name, columns, primaryKey, references }) => {
      const relation = references.length ? ` References: ${references.join("; ")}.` : "";
      return `**${name}** — columns: ${columns.join(", ")}. Primary key: (${primaryKey.join(", ")}).${relation}`;
    }),
    output.scope,
  ].join("\n");
}

export function salesReportText({ rows, unit }: z.infer<typeof reportOutput>) {
  if (!rows.length || rows.every(({ value }) => value === null)) return "No sales results for that date range.";
  const preview = rows.slice(0, 15);
  const header = rows.length > preview.length ? `Showing ${preview.length} of ${rows.length} results.` : `Sales results (${unit}).`;
  return [header, markdownTable(["ID", "Result", `Value (${unit})`], preview.map(({ id, label, value }) => [id, label, value ?? "not available"]))].join("\n\n");
}

function salesSummaryText({ by, rows }: z.infer<typeof summaryOutput>) {
  if (!rows.length) return "No sales results for that date range.";
  const label = by === "month" ? "Month" : by === "product" ? "Product" : "Customer";
  return [`## Sales summary by ${by}`, markdownTable([label, "ID", "Total (USD)"], rows.map(({ label: name, id, total }) => [name, id, total]))].join("\n\n");
}

export function validReportRange({ start, end }: { start: string; end: string; question?: string }) {
  const days = (Date.parse(end) - Date.parse(start)) / 86_400_000;
  return days > 0 && days <= 366;
}

export async function answerReport(ctx: TenantContext, input: z.infer<typeof reportInput>) {
  const { question, start, end } = reportInput.parse(input);
  if (!validReportRange({ question, start, end })) throw new Error("Invalid report date range.");
  return forTenant(ctx, async (client) => {
    const { rows } = await tenantQuery(ctx, client, reportSql(question), [ctx.orgId, start, end]);
    const unit = question === "units_sold" ? "items" : question === "order_count" || question === "repeat_customers" ? "orders" : "USD";
    return reportOutput.parse({ question, rows, unit });
  });
}

export async function compareDesigns(ctx: TenantContext) {
  return forTenant(ctx, async (client) => {
    const { rows } = await tenantQuery(ctx, client, comparisonQuery, [ctx.orgId]);
    return comparisonOutput.parse({ rows });
  });
}

const orderCursorSchema = z.strictObject({ soldAt: z.iso.datetime(), orderId: z.string().min(1).max(128), page: z.number().int().positive().optional() });
type OrderCursor = z.infer<typeof orderCursorSchema>;

function cursorMac(payload: string, keyring: OrderIntegrityKeyring): string {
  const key = keyring.keys[keyring.activeKeyVersion];
  return createHmac("sha256", Buffer.from(key, "hex")).update(payload).digest("base64url");
}
function cursorMacVerify(payload: string, sig: string, keyring: OrderIntegrityKeyring): boolean {
  for (const key of Object.values(keyring.keys)) {
    const expected = createHmac("sha256", Buffer.from(key, "hex")).update(payload).digest("base64url");
    const a = Buffer.from(expected); const b = Buffer.from(sig);
    if (a.length === b.length && timingSafeEqual(a,b)) return true;
  }
  return false;
}

function orderFilterFingerprint(input: z.infer<typeof orderListInput>): string {
  return JSON.stringify({ start: input.start ?? null, end: input.end ?? null, customerId: input.customerId ?? null, productId: input.productId ?? null, limit: input.limit });
}

function decodeOrderCursor(encoded: string | undefined, ctx: { orgId: string; input: z.infer<typeof orderListInput>; keyring: OrderIntegrityKeyring }): OrderCursor | null {
  if (!encoded) return null;
  try {
    const parts = encoded.split(".");
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
    const [payloadB64, sig] = parts;
    if (!cursorMacVerify(payloadB64, sig, ctx.keyring)) return null;
    const decoded = Buffer.from(payloadB64, "base64url").toString("utf8");
    const payload = JSON.parse(decoded) as { c: OrderCursor; orgId: string; f: string };
    if (payload.orgId !== ctx.orgId) return null;
    if (payload.f !== orderFilterFingerprint(ctx.input)) return null;
    return orderCursorSchema.parse(payload.c);
  } catch {
    return null;
  }
}

function encodeOrderCursor(cursor: OrderCursor, ctx: { orgId: string; input: z.infer<typeof orderListInput>; keyring: OrderIntegrityKeyring }) {
  const payloadB64 = Buffer.from(JSON.stringify({ c: cursor, orgId: ctx.orgId, f: orderFilterFingerprint(ctx.input) }), "utf8").toString("base64url");
  const sig = cursorMac(payloadB64, ctx.keyring);
  return `${payloadB64}.${sig}`;
}

async function listOrders(
  ctx: TenantContext,
  input: z.infer<typeof orderListInput>,
  cursor: OrderCursor | null,
  cursorCtx: { orgId: string; input: z.infer<typeof orderListInput>; keyring: OrderIntegrityKeyring },
) {
  return forTenant(ctx, async (client) => {
    const matchingValues: TenantQueryValue[] = [];
    const bindMatching = (value: TenantQueryValue) => {
      matchingValues.push(value);
      return `$${matchingValues.length}`;
    };
    const matchingFilters = [`o.org_id = ${bindMatching(ctx.orgId)}`];
    if (input.start && input.end) {
      matchingFilters.push(`o.sold_at >= (${bindMatching(input.start)}::date::timestamp AT TIME ZONE 'UTC')`);
      matchingFilters.push(`o.sold_at < (${bindMatching(input.end)}::date::timestamp AT TIME ZONE 'UTC')`);
    }
    if (input.customerId) matchingFilters.push(`o.customer_id = ${bindMatching(input.customerId)}`);
    if (input.productId) {
      const productId = bindMatching(input.productId);
      matchingFilters.push(`EXISTS (
        SELECT 1 FROM sales.order_items filtered_item
        WHERE filtered_item.org_id = o.org_id AND filtered_item.order_id = o.order_id
          AND filtered_item.product_id = ${productId}
      )`);
    }

    const countResult = await tenantQuery<{ totalMatching: number }>(ctx, client, `
      SELECT count(*)::int AS "totalMatching"
      FROM sales.orders o
      WHERE ${matchingFilters.join(" AND ")}`, matchingValues);

    const values = [...matchingValues];
    const filters = [...matchingFilters];
    const bind = (value: TenantQueryValue) => {
      values.push(value);
      return `$${values.length}`;
    };
    if (cursor) {
      filters.push(`(o.sold_at, o.order_id) < (${bind(cursor.soldAt)}::timestamptz, ${bind(cursor.orderId)})`);
    }
    const limit = bind(input.limit + 1);
    const result = await tenantQuery(ctx, client, `
      SELECT o.order_id AS "orderId", o.customer_id AS "customerId",
        customer.name AS "customerName", customer.city,
        to_char(o.sold_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "soldAt",
        count(i.product_id)::int AS "lineCount",
        coalesce(sum(i.quantity), 0)::int AS units,
        coalesce(sum(i.quantity * i.unit_price), 0)::numeric(20,2)::text AS total
      FROM sales.orders o
      JOIN sales.customers customer USING (org_id, customer_id)
      LEFT JOIN sales.order_items i USING (org_id, order_id)
      WHERE ${filters.join(" AND ")}
      GROUP BY o.org_id, o.order_id, o.sold_at, customer.customer_id, customer.name, customer.city
      ORDER BY o.sold_at DESC, o.order_id DESC
      LIMIT ${limit}`, values);
    const hasMore = result.rows.length > input.limit;
    const rows = result.rows.slice(0, input.limit);
    const last = rows.at(-1) as { soldAt: string; orderId: string } | undefined;
    const page = (cursor?.page ?? 0) + 1;
    return orderListOutput.parse({
      rows,
      totalMatching: countResult.rows[0]?.totalMatching ?? 0,
      page,
      nextCursor: hasMore && last ? encodeOrderCursor({ soldAt: last.soldAt, orderId: last.orderId, page: page + 1 }, cursorCtx) : null,
    });
  });
}

const catalogCursorSchema = z.strictObject({ name: z.string(), id: z.string().min(1).max(128), page: z.number().int().positive().optional() });
type CatalogCursor = z.infer<typeof catalogCursorSchema>;

function decodeCatalogCursor(encoded: string | undefined): CatalogCursor | null {
  if (!encoded) return null;
  try {
    const decoded = Buffer.from(encoded, "base64url").toString("utf8");
    if (Buffer.from(decoded, "utf8").toString("base64url") !== encoded) return null;
    return catalogCursorSchema.parse(JSON.parse(decoded));
  } catch {
    return null;
  }
}

function encodeCatalogCursor(cursor: CatalogCursor) {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

async function listProducts(ctx: TenantContext, input: z.infer<typeof catalogListInput>, cursor: CatalogCursor | null) {
  return forTenant(ctx, async (client) => {
    const values: TenantQueryValue[] = [ctx.orgId];
    const filters = ["p.org_id = $1"];
    if (input.search) {
      values.push(`%${input.search}%`);
      filters.push(productKeywordPredicate(values.length));
    }
    const where = filters.join(" AND ");
    const count = await tenantQuery<{ totalMatching: number }>(ctx, client, `
      SELECT count(*)::int AS "totalMatching"
      FROM sales.products p
      JOIN sales.categories category USING (org_id, category_id)
      WHERE ${where}`, values);
    const pageValues = [...values];
    const pageFilters = [...filters];
    if (cursor) {
      pageValues.push(cursor.name, cursor.id);
      pageFilters.push(`(p.name, p.product_id) > ($${pageValues.length - 1}, $${pageValues.length})`);
    }
    pageValues.push(input.limit + 1);
    const result = await tenantQuery(ctx, client, `
      SELECT p.product_id AS "productId", p.name, category.name AS category,
        p.catalog_price::numeric(20,2)::text AS "catalogPrice"
      FROM sales.products p
      JOIN sales.categories category USING (org_id, category_id)
      WHERE ${pageFilters.join(" AND ")}
      ORDER BY p.name, p.product_id
      LIMIT $${pageValues.length}`, pageValues);
    const hasMore = result.rows.length > input.limit;
    const rows = result.rows.slice(0, input.limit);
    const last = rows.at(-1) as { name: string; productId: string } | undefined;
    const page = (cursor?.page ?? 0) + 1;
    return productListOutput.parse({
      rows,
      totalMatching: count.rows[0]?.totalMatching ?? 0,
      page,
      nextCursor: hasMore && last ? encodeCatalogCursor({ name: last.name, id: last.productId, page: page + 1 }) : null,
    });
  });
}

async function listCustomers(ctx: TenantContext, input: z.infer<typeof catalogListInput>, cursor: CatalogCursor | null) {
  return forTenant(ctx, async (client) => {
    const values: TenantQueryValue[] = [ctx.orgId];
    const filters = ["customer.org_id = $1"];
    if (input.search) {
      values.push(`%${input.search}%`);
      const search = `$${values.length}`;
      filters.push(`(customer.customer_id ILIKE ${search} OR customer.name ILIKE ${search} OR customer.email ILIKE ${search} OR customer.city ILIKE ${search})`);
    }
    const where = filters.join(" AND ");
    const count = await tenantQuery<{ totalMatching: number }>(ctx, client, `
      SELECT count(*)::int AS "totalMatching"
      FROM sales.customers customer
      WHERE ${where}`, values);
    const pageValues = [...values];
    const pageFilters = [...filters];
    if (cursor) {
      pageValues.push(cursor.name, cursor.id);
      pageFilters.push(`(customer.name, customer.customer_id) > ($${pageValues.length - 1}, $${pageValues.length})`);
    }
    pageValues.push(input.limit + 1);
    const result = await tenantQuery(ctx, client, `
      SELECT customer.customer_id AS "customerId", customer.name, customer.email, customer.city
      FROM sales.customers customer
      WHERE ${pageFilters.join(" AND ")}
      ORDER BY customer.name, customer.customer_id
      LIMIT $${pageValues.length}`, pageValues);
    const hasMore = result.rows.length > input.limit;
    const rows = result.rows.slice(0, input.limit);
    const last = rows.at(-1) as { name: string; customerId: string } | undefined;
    const page = (cursor?.page ?? 0) + 1;
    return customerListOutput.parse({
      rows,
      totalMatching: count.rows[0]?.totalMatching ?? 0,
      page,
      nextCursor: hasMore && last ? encodeCatalogCursor({ name: last.name, id: last.customerId, page: page + 1 }) : null,
    });
  });
}

function listOrdersText(output: z.infer<typeof orderListOutput>) {
  if (!output.rows.length) return `No orders found. 0 of ${output.totalMatching} matching orders shown.`;
  return [
    `## Orders — Page ${output.page}`,
    `${output.rows.length} orders shown · ${output.totalMatching} matching orders total. Amounts are in USD.`,
    markdownTable(["Order", "Date", "Customer", "City", "Lines", "Units", "Total (USD)"], output.rows.map((row) => [
      row.orderId, row.soldAt.slice(0, 10), row.customerName, row.city, row.lineCount, row.units, row.total,
    ])),
    output.nextCursor ? "Another page is available; pass nextCursor unchanged to continue." : "End of results.",
  ].join("\n\n");
}

function listProductsText(output: z.infer<typeof productListOutput>) {
  if (!output.rows.length) return `No products found. 0 of ${output.totalMatching} matching products shown for this company.`;
  return [
    `## Products — Page ${output.page}`,
    `${output.rows.length} products shown · ${output.totalMatching} matching products total.`,
    markdownTable(["SKU / Product ID", "Product", "Category", "Current price (USD)"], output.rows.map(({ productId, name, category, catalogPrice }) => [productId, name, category, catalogPrice])),
    output.nextCursor ? "Another page is available; pass nextCursor unchanged to continue." : "End of results.",
  ].join("\n\n");
}

function listCustomersText(output: z.infer<typeof customerListOutput>) {
  if (!output.rows.length) return `No customers found. 0 of ${output.totalMatching} matching customers shown for this company.`;
  return [
    `## Customers — Page ${output.page}`,
    `${output.rows.length} customers shown · ${output.totalMatching} matching customers total.`,
    markdownTable(["Customer ID", "Customer", "Email", "City"], output.rows.map(({ customerId, name, email, city }) => [customerId, name, email, city])),
    output.nextCursor ? "Another page is available; pass nextCursor unchanged to continue." : "End of results.",
  ].join("\n\n");
}

function createOrderText(output: z.infer<typeof orderSuccessOutput>) {
  const lines = output.items.map((item) => [item.productId, item.productName, item.quantity, item.unitPrice, item.lineTotal]);
  return [
    `## Order recorded — ${output.orderId}`,
    `${output.customerName} · ${output.customerEmail} · ${output.city} · ${output.soldAt.slice(0, 10)}`,
    markdownTable(["SKU", "Product", "Quantity", "Unit price (USD)", "Line total (USD)"], lines),
    `**Total: ${output.total} USD**`,
  ].join("\n\n");
}

async function getSalesSummary(
  ctx: TenantContext,
  input: z.infer<typeof summaryInput>,
) {
  const question = input.by === "month" ? "monthly_revenue" : input.by === "product" ? "top_products" : "top_customers";
  const report = await answerReport(ctx, { question, start: input.start, end: input.end });
  return summaryOutput.parse({
    by: input.by,
    rows: report.rows.map(({ id, label, value }) => ({ id, label, total: value ?? "0" })),
  });
}

type OrderErrorCode = z.infer<typeof orderFailureOutput>["code"];

class RecoverableToolError extends Error {
  constructor(readonly code: OrderErrorCode, readonly field: string, message: string) {
    super(message);
  }
}

function orderToolError(error: z.infer<typeof orderFailureOutput>) {
  return {
    isError: true,
    content: [{ type: "text" as const, text: `${error.message} Correct ${error.field} and try again.` }],
    structuredContent: error,
  };
}

type PreparedOrder = {
  customer: { customerId: string; name: string; email: string; city: string };
  lines: Array<{ productId: string; productName: string; quantity: number; unitPrice: string; lineTotal: string }>;
  total: string;
};

async function loadPricedOrder(ctx: TenantContext, input: CreateOrderInput): Promise<PreparedOrder> {
  return forTenant(ctx, async (client) => {
    const customer = await tenantQuery<{ customerId: string; name: string; email: string; city: string }>(ctx, client,
      "SELECT customer_id AS \"customerId\", name, email, city FROM sales.customers WHERE org_id = $1 AND customer_id = $2",
      [ctx.orgId, input.customerId]);
    if (!customer.rowCount || !customer.rows[0]) {
      throw new RecoverableToolError("customer_unavailable", "customerId", "The customer ID is not available in this company's sales data.");
    }
    const lines = await tenantQuery<{ productId: string; productName: string; quantity: number; unitPrice: string; lineTotal: string }>(ctx, client, `
      SELECT requested.product_id AS "productId", product.name AS "productName", requested.quantity::int AS quantity,
        product.catalog_price::numeric(20,2)::text AS "unitPrice",
        (requested.quantity * product.catalog_price)::numeric(20,2)::text AS "lineTotal"
      FROM unnest($2::text[], $3::integer[]) WITH ORDINALITY AS requested(product_id, quantity, item_no)
      JOIN sales.products product ON product.product_id = requested.product_id
      WHERE product.org_id = $1
      ORDER BY requested.item_no`,
      [ctx.orgId, input.items.map(({ productId }) => productId), input.items.map(({ quantity }) => quantity)]);
    if (lines.rowCount !== input.items.length) {
      const found = new Set(lines.rows.map((r) => r.productId));
      const missingIndex = input.items.findIndex(({ productId }) => !found.has(productId));
      throw new RecoverableToolError("product_unavailable", `items.${Math.max(0, missingIndex)}.productId`,
        "A product ID is not available in this company's catalog.");
    }
    const total = lines.rows.reduce((sum, row) => sum + totalCents(row.lineTotal), 0n);
    return { customer: customer.rows[0], lines: lines.rows, total: centsToDecimalString(total) };
  });
}

async function prepareOrder(
  ctx: RequestTenantContext,
  database: TenantContext,
  input: CreateOrderInput,
  keyring: OrderIntegrityKeyring,
  getActiveMembership: () => Promise<boolean>,
) {
  if (!await getActiveMembership()) {
    throw new RecoverableToolError("related_record_changed", "membership", "Your company access is no longer active. Reconnect and try again.");
  }
  const prepared = await loadPricedOrder(database, input);
  const inputHash = hashOrderInput(input);
  const idempotencyKey = crypto.randomUUID();
  const now = Date.now();
  const minted = mintIntegrityToken(keyring, { orgId: ctx.orgId, userId: ctx.userId, inputHash, reviewedTotal: prepared.total, now });
  logIntegrity({ event: "prepare_order", orgId: ctx.orgId, requestId: ctx.requestId, inputHash, reviewedTotal: prepared.total, tokenExpiresAt: new Date(minted.expiresAt).toISOString() });
  return prepareOrderOutput.parse({
    status: "ready_for_confirmation",
    customerId: prepared.customer.customerId,
    customerName: prepared.customer.name,
    city: prepared.customer.city,
    lines: prepared.lines,
    reviewedTotal: prepared.total,
    reviewedTotalCents: totalCents(prepared.total).toString(),
    idempotencyKey,
    integrityToken: minted.token,
    tokenExpiresAt: new Date(minted.expiresAt).toISOString(),
    expiresInSeconds: Math.floor(TOKEN_TTL_MS / 1000),
    inputHash,
    message: "Review the server-priced order total. Do not call create_order until the user explicitly confirms with a clear \u201cyes\u201d. If the user changes anything, call prepare_order again.",
  });
}

type CreateOrderConfirmedInput = z.infer<typeof createOrderConfirmedInputSchema>;

function createOrderConfirmedError(code: z.infer<typeof createOrderConfirmedFailureOutput>["code"], field: string, message: string) {
  return createOrderConfirmedFailureOutput.parse({ status: "error", code, field, message, recoverable: true });
}

async function cleanupExpiredIntegrityRows(ctx: TenantContext) {
  try {
    await forTenant(ctx, async (client) => {
      await tenantQuery(ctx, client,
        `DELETE FROM sales.order_integrity
         WHERE org_id = $1 AND expires_at <= now()
           AND (org_id, user_id, idempotency_key) IN (
             SELECT org_id, user_id, idempotency_key FROM sales.order_integrity
             WHERE org_id = $1 AND expires_at <= now()
             ORDER BY expires_at ASC
             LIMIT $2
           )`,
        [ctx.orgId, CLEANUP_LIMIT]);
    });
  } catch (error) {
    logIntegrity({ event: "cleanup_failed", orgId: ctx.orgId, category: databaseErrorCategory(error) });
  }
}

async function getActiveMembershipForTenant(envDb: D1Database, tenant: RequestTenantContext): Promise<boolean> {
  const membership = await envDb.prepare("SELECT role FROM member WHERE userId = ?1 AND organizationId = ?2")
    .bind(tenant.userId, tenant.orgId).first<{ role: string }>();
  return membership?.role === "member" || membership?.role === "admin";
}

async function createOrder(_ctx: TenantContext, _tenant: RequestTenantContext, _input: CreateOrderInput) {
  throw new Error("createOrder requires reviewed confirmation input.");
}

class RecoverableConfirmedError extends Error {
  constructor(readonly code: z.infer<typeof createOrderConfirmedFailureOutput>["code"], readonly field: string, message: string) {
    super(message);
  }
}

async function createOrderConfirmed(
  db: TenantContext,
  tenant: RequestTenantContext,
  rawInput: unknown,
  keyring: OrderIntegrityKeyring,
  envDb: D1Database,
  eventQueue?: Queue,
): Promise<z.infer<typeof createOrderConfirmedOutput>> {
  const parsed = createOrderConfirmedInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path.join(".") || "input";
    const raw = (typeof rawInput === "object" && rawInput !== null ? rawInput : {}) as Record<string, unknown>;
    const missingConfirmation = !("integrityToken" in raw) || !("idempotencyKey" in raw) || !("reviewedTotal" in raw)
      || field === "integrityToken" || field === "idempotencyKey" || field === "reviewedTotal";
    if (missingConfirmation) {
      return createOrderConfirmedError("confirmation_required", field,
        "This order was not reviewed. Call prepare_order, show the reviewed total to the user, wait for an explicit \u201cyes\u201d, then call create_order with the same inputs, reviewedTotal, integrityToken, and idempotencyKey. The server cannot verify chat confirmations.");
    }
    return createOrderConfirmedError("invalid_input", field, issue?.message ?? "The order input is invalid.");
  }
  const input = parsed.data;
  const now = Date.now();
  const baseInput = { customerId: input.customerId, items: input.items };
  const inputHash = hashOrderInput(baseInput);
  const tokenCheck = verifyIntegrityToken(keyring, input.integrityToken, {
    orgId: tenant.orgId, userId: tenant.userId, inputHash, reviewedTotal: input.reviewedTotal, now,
  });
  if (!tokenCheck.ok) {
    logIntegrity({ event: "token_rejected", orgId: tenant.orgId, requestId: tenant.requestId, reason: tokenCheck.reason });
    const reason = tokenCheck.reason;
    if (reason === "input_mismatch" || reason === "total_mismatch") {
      return createOrderConfirmedError("token_mismatch", "integrityToken", "The reviewed order does not match this request. Call prepare_order again and get a fresh confirmation.");
    }
    return createOrderConfirmedError("invalid_token", "integrityToken", "The review token is invalid. Call prepare_order again.");
  }
  const token = tokenCheck.payload;
  const isMember = async () => getActiveMembershipForTenant(envDb, tenant);

  const existing = await forTenant(db, async (client) => {
    const found = await tenantQuery<{
      idempotency_key: string; jti: string; input_hash: string; status: string; order_id: string; result: unknown; created_at: string; expires_at: string;
    }>(db, client,
      `SELECT idempotency_key, jti, input_hash, status, order_id, result, created_at, expires_at
       FROM sales.order_integrity WHERE org_id = $1 AND user_id = $2 AND idempotency_key = $3 LIMIT 1`,
      [db.orgId, tenant.userId, input.idempotencyKey]);
    return found.rows[0] ?? null;
  });

  if (existing) {
    const createdAtMs = Date.parse(existing.created_at);
    if (Number.isFinite(createdAtMs) && isExpiredByWindow(createdAtMs, now)) {
      logIntegrity({ event: "replay_window_expired", orgId: tenant.orgId, requestId: tenant.requestId });
      return createOrderConfirmedError("expired_token", "idempotencyKey", "This reviewed order is too old to replay. Call prepare_order again.");
    }
    if (existing.input_hash !== inputHash) {
      logIntegrity({ event: "idempotency_input_conflict", orgId: tenant.orgId, requestId: tenant.requestId });
      return createOrderConfirmedError("idempotency_conflict", "idempotencyKey", "This idempotency key was already used for a different order. Call prepare_order to get a new review.");
    }
    if (!await isMember()) {
      logIntegrity({ event: "replay_membership_denied", orgId: tenant.orgId, requestId: tenant.requestId });
      return createOrderConfirmedError("invalid_token", "membership", "Your company access is no longer active. Reconnect and try again.");
    }
    if (existing.status === "committed" && existing.result) {
      logIntegrity({ event: "idempotent_replay", orgId: tenant.orgId, requestId: tenant.requestId, orderId: existing.order_id });
      const stored = orderSuccessOutput.safeParse(existing.result);
      if (stored.success) return stored.data;
    }
  }

  if (tokenCheck.expired) {
    logIntegrity({ event: "token_expired_new_write", orgId: tenant.orgId, requestId: tenant.requestId });
    return createOrderConfirmedError("expired_token", "integrityToken", "The review expired. Keep the entered values, refresh the review to get current prices and a new confirmation token, then confirm again.");
  }

  const ageMs = now - token.iat;
  logIntegrity({ event: "create_order_attempt", orgId: tenant.orgId, requestId: tenant.requestId, ageMs });

  if (!await isMember()) {
    return createOrderConfirmedError("invalid_token", "membership", "Your company access is no longer active. Reconnect and try again.");
  }

  let eventRowIds: string[] = [];
  try {
    const result = await forTenant(db, async (client) => {
      const found = await tenantQuery<{ idempotency_key: string; jti: string; input_hash: string; status: string; order_id: string; result: unknown; created_at: string; }>(db, client,
        `SELECT idempotency_key, jti, input_hash, status, order_id, result, created_at
         FROM sales.order_integrity WHERE org_id = $1 AND user_id = $2 AND idempotency_key = $3 FOR UPDATE`,
        [db.orgId, tenant.userId, input.idempotencyKey]);
      const row = found.rows[0];
      if (row) {
        const createdAtMs = Date.parse(row.created_at);
        if (Number.isFinite(createdAtMs) && isExpiredByWindow(createdAtMs, now)) {
          throw new RecoverableConfirmedError("expired_token", "idempotencyKey", "This reviewed order is too old to replay. Call prepare_order again.");
        }
        if (row.input_hash !== inputHash) {
          throw new RecoverableConfirmedError("idempotency_conflict", "idempotencyKey", "This idempotency key was already used for a different order. Call prepare_order to get a new review.");
        }
        if (row.status === "committed") {
          const stored = orderSuccessOutput.safeParse(row.result);
          if (stored.success) { logIntegrity({ event: "idempotent_replay_tx", orgId: tenant.orgId, requestId: tenant.requestId, orderId: row.order_id }); return stored.data; }
        }
      }

      const jtiRow = await tenantQuery<{ idempotency_key: string }>(db, client,
        `SELECT idempotency_key FROM sales.order_integrity WHERE org_id = $1 AND user_id = $2 AND jti = $3 LIMIT 1`,
        [db.orgId, tenant.userId, token.jti]);
      if (jtiRow.rowCount && jtiRow.rows[0]?.idempotency_key !== input.idempotencyKey) {
        throw new RecoverableConfirmedError("invalid_token", "integrityToken", "This review token was already used. Call prepare_order again.");
      }

      const customer = await tenantQuery<{ customerId: string; name: string; email: string; city: string }>(db, client,
        "SELECT customer_id AS \"customerId\", name, email, city FROM sales.customers WHERE org_id = $1 AND customer_id = $2",
        [db.orgId, input.customerId]);
      if (!customer.rowCount || !customer.rows[0]) {
        throw new RecoverableToolError("customer_unavailable", "customerId", "The customer ID is not available in this company's sales data.");
      }
      const priced = await tenantQuery<{ productId: string; productName: string; quantity: number; unitPrice: string; lineTotal: string }>(db, client, `
        SELECT requested.product_id AS "productId", product.name AS "productName", requested.quantity::int AS quantity,
          product.catalog_price::numeric(20,2)::text AS "unitPrice",
          (requested.quantity * product.catalog_price)::numeric(20,2)::text AS "lineTotal"
        FROM unnest($2::text[], $3::integer[]) WITH ORDINALITY AS requested(product_id, quantity, item_no)
        JOIN sales.products product ON product.product_id = requested.product_id
        WHERE product.org_id = $1
        ORDER BY requested.item_no`,
        [db.orgId, input.items.map(({ productId }) => productId), input.items.map(({ quantity }) => quantity)]);
      if (priced.rowCount !== input.items.length) {
        const foundIds = new Set(priced.rows.map((r) => r.productId));
        const missingIndex = input.items.findIndex(({ productId }) => !foundIds.has(productId));
        throw new RecoverableToolError("product_unavailable", `items.${Math.max(0, missingIndex)}.productId`, "A product ID is not available in this company's catalog.");
      }
      const actualTotal = centsToDecimalString(priced.rows.reduce((sum, row) => sum + totalCents(row.lineTotal), 0n));
      if (actualTotal !== input.reviewedTotal) {
        logIntegrity({ event: "price_drift", orgId: tenant.orgId, requestId: tenant.requestId, reviewedTotal: input.reviewedTotal, actualTotal });
        throw new RecoverableConfirmedError("price_changed", "reviewedTotal", `Prices changed since review. Reviewed total was ${input.reviewedTotal} USD but the current total is ${actualTotal} USD. Call prepare_order again.`);
      }

      const orderId = crypto.randomUUID();
      await tenantQuery(db, client, "INSERT INTO sales.orders (org_id, order_id, customer_id, sold_at) VALUES ($1, $2, $3, now())", [db.orgId, orderId, input.customerId]);
      const lines = await tenantQuery<{ product_id: string }>(db, client, `
        INSERT INTO sales.order_items (org_id, source_row_id, item_no, order_id, product_id, quantity, unit_price)
        SELECT $1, $2, requested.item_no::integer, $2, requested.product_id, requested.quantity, product.catalog_price
        FROM unnest($3::text[], $4::integer[]) WITH ORDINALITY AS requested(product_id, quantity, item_no)
        JOIN sales.products product ON product.org_id = $1 AND product.product_id = requested.product_id
        ORDER BY requested.item_no
        RETURNING product_id`,
        [db.orgId, orderId, input.items.map(({ productId }) => productId), input.items.map(({ quantity }) => quantity)]);
      if (lines.rowCount !== input.items.length) {
        const insertedProducts = new Set(lines.rows.map((row: { product_id: string }) => row.product_id));
        const missingIndex = input.items.findIndex(({ productId }) => !insertedProducts.has(productId));
        throw new RecoverableToolError("product_unavailable", `items.${missingIndex}.productId`, "A product ID is not available in this company's catalog.");
      }
      const receipt = await tenantQuery<{ soldAt: string; productId: string; productName: string; quantity: number; unitPrice: string; lineTotal: string; }>(db, client, `
        SELECT to_char(order_row.sold_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "soldAt",
          item.product_id AS "productId", product.name AS "productName", item.quantity,
          item.unit_price::numeric(20,2)::text AS "unitPrice",
          (item.quantity * item.unit_price)::numeric(20,2)::text AS "lineTotal"
        FROM sales.orders order_row
        JOIN sales.order_items item USING (org_id, order_id)
        JOIN sales.products product USING (org_id, product_id)
        WHERE order_row.org_id = $1 AND order_row.order_id = $2
        ORDER BY item.item_no`, [db.orgId, orderId]);
      const totalRow = await tenantQuery<{ total: string }>(db, client,
        `SELECT coalesce(sum(quantity * unit_price), 0)::numeric(20,2)::text AS total FROM sales.order_items WHERE org_id = $1 AND order_id = $2`,
        [db.orgId, orderId]);
      const savedCustomer = customer.rows[0];
      if (!savedCustomer || !receipt.rows.length) {
        throw new RecoverableToolError("related_record_changed", "customerId or items[].productId", "A customer or product changed while the order was being saved.");
      }
      const orderResult = orderSuccessOutput.parse({
        orderId, soldAt: receipt.rows[0].soldAt,
        customerId: savedCustomer.customerId, customerName: savedCustomer.name,
        customerEmail: savedCustomer.email, city: savedCustomer.city,
        itemCount: receipt.rows.length, items: receipt.rows, total: totalRow.rows[0]?.total ?? "0.00",
      });
      // Why: The outbox row shares this transaction with the order. A rollback
      //      therefore cannot announce an order that was never committed.
      // Kyun: Outbox row isi transaction mein order ke sath likha jata hai. Rollback
      //      kabhi aisa order announce nahi karta jo commit hi na hua ho.
      eventRowIds = await insertOrderEvents(db, client, {
        orderId,
        customerId: savedCustomer.customerId,
        customerName: savedCustomer.name,
        total: orderResult.total,
        createdAt: new Date(receipt.rows[0].soldAt).toISOString(),
      });
      const createdAt = new Date(now).toISOString();
      const expiresAt = new Date(now + KEY_REPLAY_WINDOW_MS).toISOString();
      await tenantQuery(db, client, `
        INSERT INTO sales.order_integrity
          (org_id, user_id, idempotency_key, jti, input_hash, status, order_id, result, created_at, expires_at)
        VALUES ($1,$2,$3,$4,$5,'committed',$6,$7::jsonb,$8::timestamptz,$9::timestamptz)
        ON CONFLICT (org_id, user_id, idempotency_key) DO NOTHING`,
        [db.orgId, tenant.userId, input.idempotencyKey, token.jti, inputHash, orderId, JSON.stringify(orderResult), createdAt, expiresAt]);
      const winner = await tenantQuery<{ result: unknown; input_hash: string; status: string }>(db, client,
        `SELECT result, input_hash, status FROM sales.order_integrity WHERE org_id = $1 AND user_id = $2 AND idempotency_key = $3 LIMIT 1`,
        [db.orgId, tenant.userId, input.idempotencyKey]);
      const winnerRow = winner.rows[0];
      if (winnerRow && winnerRow.input_hash === inputHash && winnerRow.status === "committed") {
        const stored = orderSuccessOutput.safeParse(winnerRow.result);
        if (stored.success) return stored.data;
      }
      return orderResult;
    });
    void cleanupExpiredIntegrityRows(db);
    if (eventRowIds.length) {
      await publishEventPointers(eventQueue, tenant, eventRowIds, async (eventRowId) => {
        await forTenant(db, async (client) => {
          await markEventsPublished(db, client, eventRowId);
        });
      });
    }
    logIntegrity({ event: "order_committed", orgId: tenant.orgId, requestId: tenant.requestId, ageMs });
    return result;
  } catch (error) {
    if (error instanceof RecoverableConfirmedError) {
      return createOrderConfirmedError(error.code, error.field, error.message);
    }
    if (error instanceof RecoverableToolError) {
      if (error.code === "customer_unavailable" || error.code === "product_unavailable" || error.code === "related_record_changed") {
        return createOrderConfirmedError(error.code, error.field, error.message);
      }
      return createOrderConfirmedError("invalid_input", error.field, error.message);
    }
    if (typeof error === "object" && error !== null && "code" in error) {
      const pgCode = (error as { code?: string }).code;
      if (pgCode === "23503") {
        return createOrderConfirmedError("related_record_changed", "customerId or items[].productId", "A customer or product changed while the order was being saved.");
      }
      if (pgCode === "23505") {
        try {
          const existingAfter = await forTenant(db, async (client) => {
            const found = await tenantQuery<{ result: unknown; input_hash: string; status: string; idempotency_key: string }>(db, client,
              `SELECT result, input_hash, status, idempotency_key FROM sales.order_integrity WHERE org_id = $1 AND user_id = $2 AND (idempotency_key = $3 OR jti = $4) LIMIT 2`,
              [db.orgId, tenant.userId, input.idempotencyKey, token.jti]);
            return found.rows;
          });
          const sameKey = existingAfter.find((r) => r.idempotency_key === input.idempotencyKey);
          if (sameKey && sameKey.input_hash === inputHash && sameKey.status === "committed") {
            const stored = orderSuccessOutput.safeParse(sameKey.result);
            if (stored.success) { logIntegrity({ event: "idempotent_replay_after_conflict", orgId: tenant.orgId, requestId: tenant.requestId }); return stored.data; }
          }
          if (sameKey && sameKey.input_hash !== inputHash) {
            return createOrderConfirmedError("idempotency_conflict", "idempotencyKey", "This idempotency key was already used for a different order. Call prepare_order to get a new review.");
          }
          const jtiOwner = existingAfter.find((r) => r.idempotency_key !== input.idempotencyKey);
          if (jtiOwner) {
            return createOrderConfirmedError("invalid_token", "integrityToken", "This review token was already used. Call prepare_order again.");
          }
        } catch { /* fall through */ }
        logIntegrity({ event: "unique_conflict", orgId: tenant.orgId, requestId: tenant.requestId });
        return createOrderConfirmedError("idempotency_conflict", "idempotencyKey", "This order could not be confirmed because of a conflicting submission. Retry with the same idempotency key.");
      }
    }
    logIntegrity({ event: "create_order_failed", orgId: tenant.orgId, requestId: tenant.requestId,
      category: databaseErrorCategory(error), errorName: error instanceof Error ? error.name : "unknown",
      pgCode: typeof error === "object" && error !== null && "code" in error ? (error as { code?: unknown }).code : undefined,
      detail: safeErrorDetail(error) });
    // Why: The model gets a recoverable message; the exact Postgres reason stays in logs only.
    return createOrderConfirmedError("database_unavailable", "order", "The order could not be saved. Retry with the same idempotency key if you are unsure whether it was recorded.");
  }
}
type CustomerErrorCode = z.infer<typeof createCustomerFailureOutput>["code"];

class RecoverableCustomerError extends Error {
  constructor(readonly code: CustomerErrorCode, readonly field: string, message: string) {
    super(message);
  }
}

function createCustomerToolError(error: z.infer<typeof createCustomerFailureOutput>) {
  return {
    isError: true,
    content: [{ type: "text" as const, text: `${error.message} Correct ${error.field} and try again.` }],
    structuredContent: error,
  };
}

function createProductToolError(error: z.infer<typeof createProductFailureOutput>) {
  return {
    isError: true,
    content: [{ type: "text" as const, text: `${error.message} Correct ${error.field} and try again.` }],
    structuredContent: error,
  };
}

function validateCreateCustomerInput(input: unknown) {
  const result = createCustomerInputSchema.safeParse(input);
  if (result.success) return { success: true as const, data: result.data };
  const issue = result.error.issues[0];
  return {
    success: false as const,
    error: {
      status: "error" as const,
      code: "invalid_input" as const,
      field: issue?.path.join(".") || "input",
      message: issue?.message ?? "Provide a customer name, valid email address, and city.",
      recoverable: true as const,
    },
  };
}

async function createCustomer(ctx: TenantContext, input: CreateCustomerInput) {
  try {
    return await forTenant(ctx, async (client) => {
      const existing = await tenantQuery<{ customerId: string }>(ctx, client,
        "SELECT customer_id AS \"customerId\" FROM sales.customers WHERE org_id = $1 AND lower(email) = $2",
        [ctx.orgId, input.email]);
      if (existing.rowCount) {
        throw new RecoverableCustomerError("email_exists", "email",
          "A customer with this email already exists in this company. Use list_customers to find them or provide another email.");
      }

      const customerId = `customer-${crypto.randomUUID()}`;
      const result = await tenantQuery<{
        customerId: string; name: string; email: string; city: string;
      }>(ctx, client, `
        INSERT INTO sales.customers (org_id, customer_id, name, email, city)
        VALUES ($1, $2, $3, $4, $5)
        RETURNING customer_id AS "customerId", name, email, city`,
      [ctx.orgId, customerId, input.name, input.email, input.city]);
      return createCustomerSuccessOutput.parse(result.rows[0]);
    });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
      throw new RecoverableCustomerError("email_exists", "email",
        "A customer with this email already exists in this company. Use list_customers to find them or provide another email.");
    }
    throw error;
  }
}

async function createProduct(ctx: TenantContext, input: CreateProductInput) {
  return forTenant(ctx, async (client) => {
    // Categories are company-scoped. Reuse an existing one case-insensitively;
    // otherwise create only that tenant's category before inserting the product.
    let category = await tenantQuery<{ categoryId: string; name: string }>(ctx, client,
      "SELECT category_id AS \"categoryId\", name FROM sales.categories WHERE org_id = $1 AND lower(name) = lower($2) LIMIT 1",
      [ctx.orgId, input.category]);
    let categoryRow = category.rows[0];
    if (!categoryRow) {
      const createdCategory = await tenantQuery<{ categoryId: string; name: string }>(ctx, client, `
        INSERT INTO sales.categories (org_id, category_id, name)
        VALUES ($1, $2, $3)
        ON CONFLICT (org_id, name) DO NOTHING
        RETURNING category_id AS "categoryId", name`,
      [ctx.orgId, `category-${crypto.randomUUID()}`, input.category]);
      categoryRow = createdCategory.rows[0];
      if (!categoryRow) {
        category = await tenantQuery<{ categoryId: string; name: string }>(ctx, client,
          "SELECT category_id AS \"categoryId\", name FROM sales.categories WHERE org_id = $1 AND lower(name) = lower($2) LIMIT 1",
          [ctx.orgId, input.category]);
        categoryRow = category.rows[0];
      }
    }
    if (!categoryRow) throw new Error("Company category could not be created.");

    const productId = `product-${crypto.randomUUID()}`;
    const inserted = await tenantQuery<{ productId: string; name: string; category: string; catalogPrice: string }>(ctx, client, `
      INSERT INTO sales.products (org_id, product_id, category_id, name, catalog_price)
      VALUES ($1, $2, $3, $4, $5::numeric(12,2))
      RETURNING product_id AS "productId", name, category_id AS "categoryId",
        catalog_price::numeric(20,2)::text AS "catalogPrice"`,
    [ctx.orgId, productId, categoryRow.categoryId, input.name, input.catalogPrice]);
    return createProductSuccessOutput.parse({
      ...inserted.rows[0], category: categoryRow.name,
    });
  });
}

const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const toolError = (message: string) => ({ isError: true, content: [{ type: "text" as const, text: message }] });
const ok = <T extends Record<string, unknown>>(data: T, text: string) => ({ content: [{ type: "text" as const, text: untrustedData(text) }], structuredContent: data });

export function registerSalesTools(
  server: McpServer,
  tenant: RequestTenantContext,
  connectionString: string,
  options: { viaHyperdrive?: boolean; envDb: D1Database; orderIntegrityKeyring: OrderIntegrityKeyring; getActiveMembership: () => Promise<boolean>; userState?: UserStateApi; checkWriteLimit?: WriteLimitCheck; eventQueue?: Queue },
) {
  const viaHyperdrive = options.viaHyperdrive ?? false;
  const tenantContext = (onError: (error: unknown) => void): TenantContext => ({ connectionString, orgId: tenant.orgId, onError, viaHyperdrive });
  function logFailure(operation: string, error: unknown) {
    const category = databaseErrorCategory(error);
    console.warn({ tenant: tenantKey(tenant), operation, requestId: tenant.requestId, category });
    return category;
  }

  const userState: UserStateApi = options.userState ?? {
    getDraft: async () => undefined,
    updateDraft: async () => { throw new Error("Durable Object binding is required."); },
    clearDraft: async () => ({ cleared: true }),
    consumeWrite: async () => ({ allowed: true as const, remaining: 20 }),
    savePrepared: async () => undefined,
    getPrepared: async () => undefined,
  };
  const checkWriteLimit = options.checkWriteLimit ?? userWriteLimit(() => userState.consumeWrite());

  const draftOutput = z.object({ customerId: z.string(), items: z.array(z.object({ productId: z.string(), quantity: z.number().int() })), updatedAt: z.number().int() });
  const draftInput = createOrderInputSchema;
  server.registerTool("add_to_draft", {
    title: "Add items to draft order",
    description: "Add or replace a product quantity in your saved draft order. Drafts expire after 24 hours without changes.",
    inputSchema: z.strictObject({ customerId: z.string().trim().min(1).max(128), productId: z.string().trim().min(1).max(128), quantity: z.number().int().min(1).max(10000) }),
    outputSchema: z.object({ customerId: z.string(), items: z.array(z.object({ productId: z.string(), quantity: z.number().int() })), updatedAt: z.number().int() }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ customerId, productId, quantity }) => {
    const limited = await checkWriteLimit();
    if (limited) return limited;
    const currentDraft = await userState.getDraft() as { customerId: string; items: Array<{ productId: string; quantity: number }> } | undefined;
    if (currentDraft && currentDraft.customerId !== customerId) return toolError("A draft for another customer is already open. Clear it before starting this order.");
    const items = currentDraft?.items ?? [];
    const existing = items.find((item) => item.productId === productId);
    const nextItems = existing ? items.map((item) => item.productId === productId ? { productId, quantity } : item) : [...items, { productId, quantity }];
    const output = draftOutput.parse(await userState.updateDraft({ customerId, items: nextItems, updatedAt: Date.now() }));
    return ok(output, `Draft now has ${output.items.length} product${output.items.length === 1 ? "" : "s"}.`);
  });

  server.registerTool("view_draft", { title: "View draft order", description: "Show your saved draft order.", inputSchema: z.strictObject({}), outputSchema: z.object({ draft: draftOutput.nullable() }), annotations: readOnly }, async () => {
    const draft = await userState.getDraft();
    return ok({ draft: draft ? draftOutput.parse(draft) : null }, draft ? "Draft order loaded." : "There is no open draft order.");
  });

  server.registerTool("clear_draft", { title: "Clear draft order", description: "Discard your saved draft order.", inputSchema: z.strictObject({ ...approvalFields }), outputSchema: z.object({ cleared: z.boolean() }), annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false } }, async () => {
    const limited = await checkWriteLimit();
    if (limited) return limited;
    return ok(await userState.clearDraft(), "Draft order cleared.");
  });

  server.registerTool("submit_draft", {
    title: "Review and submit draft order",
    description: "Prepare a server-priced review of your draft. Show the total and wait for explicit user confirmation before submitting. Retry uncertain submissions with the same idempotency key.",
    inputSchema: z.strictObject({ confirmation: z.enum(["review", "yes"]), ...approvalFields }),
    outputSchema: z.object({ status: z.string(), message: z.string() }).passthrough(),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async ({ confirmation }) => {
    const limited = await checkWriteLimit();
    if (limited) return limited;
    const rawDraft = await userState.getDraft();
    const draftResult = draftInput.safeParse(rawDraft && typeof rawDraft === "object" ? { customerId: (rawDraft as { customerId?: unknown }).customerId, items: (rawDraft as { items?: unknown }).items } : rawDraft);
    if (!draftResult.success) return toolError("The saved draft is invalid or empty. Correct it before submitting.");
    const draft = draftResult.data;
    if (!draft.items.length) return toolError("There is no draft order to submit.");
    const storedPrepared = await userState.getPrepared();
    let prepared = prepareOrderOutput.safeParse(storedPrepared).data;
    if (!prepared) {
      try {
        prepared = await prepareOrder(tenant, tenantContext((e) => logFailure("submit_draft", e)), draft, options.orderIntegrityKeyring, options.getActiveMembership);
      } catch (error) {
        if (error instanceof RecoverableToolError) return orderToolError({ status: "error", code: error.code, field: error.field, message: error.message, recoverable: true });
        const category = logFailure("submit_draft", error);
        return toolError(category === "timeout" ? "Order review timed out. Retry in a moment." : "Could not review the draft order. The draft is still saved; retry in a moment.");
      }
      await userState.savePrepared(prepared);
    }
    if (confirmation !== "yes") return { content: [{ type: "text" as const, text: `Review the order total of ${prepared.reviewedTotal} USD with the user. Then call submit_draft with confirmation: yes only after the user explicitly agrees.` }], structuredContent: { ...prepared, status: "confirmation_required", message: "Present the order and obtain explicit user confirmation." } };
    const created = await createOrderConfirmed(tenantContext((e) => logFailure("submit_draft", e)), tenant, { customerId: draft.customerId, items: draft.items, reviewedTotal: prepared.reviewedTotal, integrityToken: prepared.integrityToken, idempotencyKey: prepared.idempotencyKey }, options.orderIntegrityKeyring, options.envDb, options.eventQueue);
    if ("status" in created && created.status === "error") return { isError: true, content: [{ type: "text" as const, text: created.message }], structuredContent: created };
    await userState.clearDraft();
    return { content: [{ type: "text" as const, text: untrustedData(createOrderText(created as z.infer<typeof orderSuccessOutput>)) }], structuredContent: created };
  });

  async function run<T extends Record<string, unknown>>(operation: string, action: (onError: (error: unknown) => void) => Promise<T>, summarize: (result: T) => string) {
    try {
      const result = await action((error) => logFailure(operation, error));
      return ok(result, summarize(result));
    } catch (error) {
      if (error instanceof RecoverableToolError) {
        return orderToolError({
          status: "error", code: error.code, field: error.field, message: error.message, recoverable: true,
        });
      }
      if (error instanceof RecoverableCustomerError) {
        return createCustomerToolError({
          status: "error", code: error.code, field: error.field, message: error.message, recoverable: true,
        });
      }
      const category = logFailure(operation, error);
      return toolError(category === "timeout"
        ? "The sales query timed out. Try a shorter date range or retry in a moment."
        : "Sales data is temporarily unavailable. Retry in a moment or contact the operator.");
    }
  }

  server.registerTool("describe_schema", {
    description: "Explain the six sales tables, tenant-safe keys and relationships, with live row counts for the company selected for this connection.",
    inputSchema: z.strictObject({}),
    outputSchema: descriptionOutput,
    annotations: readOnly,
  }, () => run("describe_schema", (onError) => describeSchema(tenantContext(onError)), schemaTextFor));

  server.registerTool("answer_business_question", {
    description: "For the ten composed dashboard intents, including revenue by city, use show_sales_dashboard first. This standalone read runs one predefined sales report for the selected company. Dates use UTC; choose the report and date range.",
    inputSchema: reportInput,
    outputSchema: reportOutput,
    annotations: readOnly,
  }, (input) => {
    if (!validReportRange(input)) return toolError("Choose a positive date range of at most 366 days.");
    return run("answer_business_question", (onError) => answerReport(tenantContext(onError), input), salesReportText);
  });

  server.registerTool("compare_designs", {
    description: "Explain conflicting customer cities in the selected company's original sales spreadsheet and show which city the normalized design kept.",
    inputSchema: z.strictObject({}),
    outputSchema: comparisonOutput,
    annotations: readOnly,
  }, () => run("compare_designs", (onError) => compareDesigns(tenantContext(onError)),
    ({ rows }) => rows.length ? [
      `## Customers with conflicting cities (${rows.length})`,
      markdownTable(["Customer", "Original cities", "Normalized city"], rows.map(({ customer, stagingCities, normalizedCity }) => [customer, stagingCities.join(", "), normalizedCity])),
    ].join("\n\n") : "No customers in this company's staging data have conflicting cities."));

  server.registerTool("list_products", {
    description: "List this company's catalog, including products with no sales. Search by SKU, product name, or category; pass nextCursor unchanged for the next page.",
    inputSchema: catalogListInput,
    outputSchema: productListOutput,
    annotations: readOnly,
  }, (input) => {
    const cursor = decodeCatalogCursor(input.cursor);
    if (input.cursor && !cursor) return toolError("That product page cursor is invalid or expired. Restart the catalog list without a cursor.");
    return run("list_products", (onError) => listProducts(tenantContext(onError), input, cursor), listProductsText);
  });

  server.registerTool("list_customers", {
    description: "List this company's customers so an existing customer can be selected for an order. Search by customer ID, name, email, or city; pass nextCursor unchanged for the next page.",
    inputSchema: catalogListInput,
    outputSchema: customerListOutput,
    annotations: readOnly,
  }, (input) => {
    const cursor = decodeCatalogCursor(input.cursor);
    if (input.cursor && !cursor) return toolError("That customer page cursor is invalid or expired. Restart the customer list without a cursor.");
    return run("list_customers", (onError) => listCustomers(tenantContext(onError), input, cursor), listCustomersText);
  });

  server.registerTool("create_customer", {
    title: "Create customer",
    description: "Add a customer to the company selected for this connection. Provide a name, valid email, and city. The server assigns the customer ID; use that ID with create_order. Duplicate emails in this company are rejected. This tool does not create an order.",
    inputSchema: createCustomerInputSchema.safeExtend(approvalFields),
    outputSchema: createCustomerOutput,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async (input) => {
    const limited = await checkWriteLimit();
    if (limited) return limited;
    const parsed = validateCreateCustomerInput(input);
    if (!parsed.success) return createCustomerToolError(parsed.error);
    return run("create_customer", (onError) => createCustomer(tenantContext(onError), parsed.data),
      (customer) => [
        `## Customer saved — ${customer.customerId}`,
        markdownTable(["Customer ID", "Name", "Email", "City"], [[customer.customerId, customer.name, customer.email, customer.city]]),
        "Use this customer ID with create_order.",
      ].join("\n\n"));
  });

  server.registerTool("create_product", {
    title: "Create product",
    description: "Add a product to the company selected for this connection. Admins only. Provide its name, category and non-negative catalog price; a missing category is created within this company. The server assigns the product ID. No company or user ID is accepted.",
    inputSchema: createProductInputSchema.safeExtend(approvalFields),
    outputSchema: createProductOutput,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async (input) => {
    const limited = await checkWriteLimit();
    if (limited) return limited;
    const parsed = createProductInputSchema.safeParse(input);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return createProductToolError({ status: "error", code: "invalid_input", field: issue?.path.join(".") || "input", message: issue?.message ?? "Check the product details.", recoverable: true });
    }
    if (tenant.role !== "admin") {
      return createProductToolError({ status: "error", code: "admin_required", field: "role", message: "An organization admin must create products.", recoverable: true });
    }
    return run("create_product", (onError) => createProduct(tenantContext(onError), parsed.data),
      (product) => [
        `## Product saved — ${product.productId}`,
        markdownTable(["Product ID", "Name", "Category", "Catalog price (USD)"], [[product.productId, product.name, product.category, product.catalogPrice]]),
        "Use this product ID with create_order.",
      ].join("\n\n"));
  });

  registerAppTool(server, "list_orders", {
    description: "For the order-drilldown dashboard intent, first use show_sales_dashboard view orders. Choose this standalone table only when the user explicitly wants a separate order list or follow-up pagination. Dates are UTC, units are item counts, and totals are USD. Returns up to 50 rows per page. Provide both inclusive start and exclusive end dates or neither, with a positive date range of at most 366 days. Pass nextCursor unchanged to continue.",
    inputSchema: orderListInput,
    outputSchema: orderListOutput,
    annotations: readOnly,
    _meta: widgetToolMeta(ORDERS_WIDGET_URI),
  }, (input) => {
    const cursor = decodeOrderCursor(input.cursor, { orgId: tenant.orgId, input, keyring: options.orderIntegrityKeyring });
    if (input.cursor && !cursor) return toolError("That page cursor is invalid or expired. Restart the order list without a cursor.");
    return run("list_orders", (onError) => listOrders(tenantContext(onError), input, cursor, { orgId: tenant.orgId, input, keyring: options.orderIntegrityKeyring }),
      listOrdersText);
  });

  registerAppTool(server, "get_sales_summary", {
    description: "For the ten sales dashboard intents, first use show_sales_dashboard even if the user does not say dashboard. Choose this standalone chart and exact table only when explicitly requested for one grouping by month, product, or customer. Dates use an inclusive UTC start and exclusive UTC end, for a positive range of at most 366 days. Returns at most 50 rows, with totals in USD.",
    inputSchema: summaryInput,
    outputSchema: summaryOutput,
    annotations: readOnly,
    _meta: widgetToolMeta(SALES_WIDGET_URI),
  }, (input) => run("get_sales_summary", (onError) => getSalesSummary(tenantContext(onError), input), salesSummaryText));

  registerAppTool(server, "show_order_form", {
    title: "Show order form",
    description: "Open the interactive order-entry form only when the user asks to edit or create an order, with optional customer and item defaults. To view the saved draft without editing, use show_sales_dashboard view draft. This tool is read-only and never creates an order.",
    inputSchema: z.strictObject({
      customerId: z.string().trim().min(1).max(128).optional(),
      items: z.array(z.strictObject({
        productId: z.string().trim().min(1).max(128),
        quantity: z.number().int().min(1).max(10000),
      })).max(100).optional(),
    }),
    outputSchema: showOrderFormOutput,
    annotations: readOnly,
    _meta: widgetToolMeta(ORDER_FORM_WIDGET_URI),
  }, async (input) => {
    const defaults = { customerId: input.customerId, items: input.items ?? [] };
    const text = "Order form ready. Enter or confirm the customer and line items, then review the server-priced total before creating the order.";
    return { content: [{ type: "text" as const, text }], structuredContent: { status: "ready" as const, message: text, defaults } };
  });

  server.registerTool("prepare_order", {
    title: "Prepare order review",
    _meta: widgetToolMeta(ORDER_FORM_WIDGET_URI),
    description: "Validate 1-100 order lines with integer quantities from 1 to 10000, then return server-priced lines and a reviewed total in USD, plus an integrity token and idempotency key. Before any create_order call, show the reviewed total and wait for the user's explicit “yes”. If any input changes, prepare the order again.",
    inputSchema: createOrderInputSchema,
    outputSchema: prepareOrderResultOutput,
    annotations: readOnly,
  }, async (input) => {
    const parsed = validateCreateOrderInput(input);
    if (!parsed.success) return { isError: true, content: [{ type: "text" as const, text: `${parsed.error.message} Correct ${parsed.error.field} and try again.` }], structuredContent: { status: "error" as const, code: "invalid_input" as const, field: parsed.error.field, message: parsed.error.message, recoverable: true as const } };
    try {
      const prepared = await prepareOrder(tenant, tenantContext((e) => logFailure("prepare_order", e)), parsed.data, options.orderIntegrityKeyring, options.getActiveMembership);
      const text = [
        `## Review order (not created)`,
        `Customer: ${prepared.customerName} (${prepared.customerId}), ${prepared.city}`,
        markdownTable(["SKU", "Product", "Quantity", "Unit price (USD)", "Line total (USD)"], prepared.lines.map((l) => [l.productId, l.productName, l.quantity, l.unitPrice, l.lineTotal])),
        `**Reviewed total: ${prepared.reviewedTotal} USD**`,
        `Confirmation required: use the order review card to approve this exact total. For clients without the card, show the review to the user and follow the server's confirmation flow before submitting.`,
        `create_order fields (use unchanged after "yes"):\nreviewedTotal: ${prepared.reviewedTotal}\nintegrityToken: ${prepared.integrityToken}\nidempotencyKey: ${prepared.idempotencyKey}`,
      ].join("\n\n");
      return { content: [{ type: "text" as const, text: untrustedData(text) }], structuredContent: prepared };
    } catch (error) {
      if (error instanceof RecoverableToolError) {
        return { isError: true, content: [{ type: "text" as const, text: error.message }], structuredContent: { status: "error" as const, code: error.code, field: error.field, message: error.message, recoverable: true as const } };
      }
      logFailure("prepare_order", error);
      return { isError: true, content: [{ type: "text" as const, text: "Could not prepare the order review. Try again." }], structuredContent: { status: "error" as const, code: "database_unavailable" as const, field: "order", message: "Could not prepare the order review. Try again.", recoverable: true as const } };
    }
  });

  server.registerTool("create_order", {
    title: "Create order",
    description: "Create one order for the selected company from a prepare_order review. Pass the same customerId/items and its reviewedTotal, integrityToken, and idempotencyKey. Call only after the user has seen the reviewed total and explicitly said “yes”. The server cannot verify chat confirmation. If submission status is uncertain, retry with the same idempotencyKey. If inputs change, prepare again.",
    inputSchema: z.strictObject({
      customerId: z.string().trim().min(1).max(128).optional(),
      items: z.array(z.strictObject({ productId: z.string().trim().min(1).max(128).optional(), quantity: z.number().int().min(1).max(10000).optional() })).max(100).optional(),
      reviewedTotal: z.string().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{2})$/).optional(),
      integrityToken: z.string().min(1).max(4096).optional(),
      idempotencyKey: z.string().min(1).max(200).optional(),
      ...approvalFields,
    }),
    outputSchema: createOrderConfirmedOutput,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async (input) => {
    const limited = await checkWriteLimit();
    if (limited) return limited;
    // If caller omitted confirmation fields, return stable confirmation_required.
    const raw = input as Record<string, unknown>;
    if (!raw || typeof raw !== "object" || !("integrityToken" in raw) || !("idempotencyKey" in raw) || !("reviewedTotal" in raw)) {
      const err = createOrderConfirmedError("confirmation_required", !raw || !("integrityToken" in raw) ? "integrityToken" : !("reviewedTotal" in raw) ? "reviewedTotal" : "idempotencyKey",
        "This order was not reviewed. Call prepare_order, show the reviewed total to the user, wait for an explicit “yes”, then call create_order with the same inputs, reviewedTotal, integrityToken, and idempotencyKey. The server cannot verify chat confirmations.");
      return { isError: true, content: [{ type: "text" as const, text: err.message }], structuredContent: err };
    }
    const result = await createOrderConfirmed(tenantContext((e) => logFailure("create_order", e)), tenant, input, options.orderIntegrityKeyring, options.envDb, options.eventQueue);
    if ("status" in result && result.status === "error") {
      return { isError: true, content: [{ type: "text" as const, text: result.message }], structuredContent: result };
    }
    const ok = result as z.infer<typeof orderSuccessOutput>;
    return { content: [{ type: "text" as const, text: untrustedData(createOrderText(ok)) }], structuredContent: ok };
  });
}

