import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { databaseErrorCategory, withPostgres } from "./postgres";

const questions = [
  "monthly_revenue", "top_products", "top_customers", "revenue_by_category", "revenue_by_city",
  "order_count", "average_order_value", "units_sold", "repeat_customers", "recent_orders",
] as const;

export const reportInput = z.strictObject({
  question: z.enum(questions),
  start: z.iso.date().describe("Inclusive UTC date, YYYY-MM-DD."),
  end: z.iso.date().describe("Exclusive UTC date, YYYY-MM-DD, up to 366 days after start."),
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
  tables: z.array(z.object({ name: z.string(), columns: z.array(z.string()), primaryKey: z.array(z.string()), references: z.array(z.string()) })),
  scope: z.string(),
});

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
    { name: "customers", columns: ["org_id", "customer_id", "name", "email", "city"], primaryKey: ["org_id", "customer_id"], references: [] },
    { name: "categories", columns: ["org_id", "category_id", "name"], primaryKey: ["org_id", "category_id"], references: [] },
    { name: "products", columns: ["org_id", "product_id", "category_id", "name", "catalog_price"], primaryKey: ["org_id", "product_id"], references: ["categories (org_id, category_id)"] },
    { name: "orders", columns: ["org_id", "order_id", "customer_id", "sold_at"], primaryKey: ["org_id", "order_id"], references: ["customers (org_id, customer_id)"] },
    { name: "order_items", columns: ["org_id", "source_row_id", "item_no", "order_id", "product_id", "quantity", "unit_price"], primaryKey: ["org_id", "source_row_id", "item_no"], references: ["orders (org_id, order_id)", "products (org_id, product_id)"] },
  ],
});

const schemaText = [
  schema.scope,
  ...schema.tables.map(({ name, columns, primaryKey, references }) => {
    const relation = references.length ? ` References: ${references.join("; ")}.` : "";
    return `${name}: ${columns.join(", ")}. Primary key: (${primaryKey.join(", ")}).${relation}`;
  }),
].join("\n");

export function salesReportText({ rows, unit }: z.infer<typeof reportOutput>) {
  if (!rows.length || rows.every(({ value }) => value === null)) return "No sales results for that date range.";
  const preview = rows.slice(0, 15).map(({ label, value }) => `${label}: ${value === null ? "not available" : `${value} ${unit}`}`);
  const header = rows.length > preview.length ? `Showing ${preview.length} of ${rows.length} results:` : "Sales results:";
  return [header, ...preview].join("\n");
}

export function validReportRange({ start, end }: z.infer<typeof reportInput>) {
  const days = (Date.parse(end) - Date.parse(start)) / 86_400_000;
  return days > 0 && days <= 366;
}

export async function answerReport(connectionString: string, orgId: string, input: z.infer<typeof reportInput>, onError: (error: unknown) => void) {
  const { question, start, end } = reportInput.parse(input);
  if (!validReportRange({ question, start, end })) throw new Error("Invalid report date range.");
  return withPostgres(connectionString, onError, async (client) => {
    const { rows } = await client.query(reportBase + reportQueries[question], [orgId, start, end]);
    const unit = question === "units_sold" ? "items" : question === "order_count" || question === "repeat_customers" ? "orders" : "USD";
    return reportOutput.parse({ question, rows, unit });
  });
}

export async function compareDesigns(connectionString: string, orgId: string, onError: (error: unknown) => void) {
  return withPostgres(connectionString, onError, async (client) => {
    const { rows } = await client.query(comparisonQuery, [orgId]);
    return comparisonOutput.parse({ rows });
  });
}

const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const toolError = (message: string) => ({ isError: true, content: [{ type: "text" as const, text: message }] });
const ok = <T extends Record<string, unknown>>(data: T, text: string) => ({ content: [{ type: "text" as const, text }], structuredContent: data });

export function registerSalesTools(server: McpServer, orgId: string, connectionString: string, requestId: string) {
  function logFailure(operation: string, error: unknown) {
    const category = databaseErrorCategory(error);
    console.warn({ operation, requestId, category });
    return category;
  }

  async function run<T extends Record<string, unknown>>(operation: string, action: (onError: (error: unknown) => void) => Promise<T>, summarize: (result: T) => string) {
    try {
      const result = await action((error) => logFailure(operation, error));
      return ok(result, summarize(result));
    } catch (error) {
      const category = logFailure(operation, error);
      return toolError(category === "timeout"
        ? "The sales query timed out. Try a shorter date range or retry in a moment."
        : "Sales data is temporarily unavailable. Retry in a moment or contact the operator.");
    }
  }

  server.registerTool("describe_schema", {
    description: "Explain Stockroom sales tables, keys, company scoping, and relationships.",
    inputSchema: z.strictObject({}),
    outputSchema: descriptionOutput,
    annotations: readOnly,
  }, () => ok(schema, schemaText));

  server.registerTool("answer_business_question", {
    description: "Run a predefined sales report for the company you selected. Dates use UTC. Choose the report and date range.",
    inputSchema: reportInput,
    outputSchema: reportOutput,
    annotations: readOnly,
  }, (input) => {
    if (!validReportRange(input)) return toolError("Choose a positive date range of at most 366 days.");
    return run("answer_business_question", (onError) => answerReport(connectionString, orgId, input, onError), salesReportText);
  });

  server.registerTool("compare_designs", {
    description: "Explain conflicting customer cities in the selected company's original sales spreadsheet and show which city the normalized design kept.",
    inputSchema: z.strictObject({}),
    outputSchema: comparisonOutput,
    annotations: readOnly,
  }, () => run("compare_designs", (onError) => compareDesigns(connectionString, orgId, onError),
    ({ rows }) => rows.length ? `Found ${rows.length} customer(s) with conflicting cities in the original data.`
      : "No customers in this company's staging data have conflicting cities."));
}
