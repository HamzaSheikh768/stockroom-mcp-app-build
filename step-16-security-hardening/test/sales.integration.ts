import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { expect, inject, it } from "vitest";
import type { z } from "zod";
import { forTenant, withPostgres } from "../src/postgres";
import { answerReport, compareDesigns, registerSalesTools, reportSql, type reportInput } from "../src/sales";

type Question = z.infer<typeof reportInput>["question"];
const url = inject("postgresConnectorUrl");
const onError = () => {};
const jan = { start: "2026-01-01", end: "2026-02-01" };
const tenantContext = (orgId: string) => ({ connectionString: url, orgId, onError });
const report = (question: Question, org = "test-company-a", dates = jan) => answerReport(tenantContext(org), { question, ...dates });
async function timed<T>(label: string, operation: () => Promise<T>) {
  if (process.env.STOCKROOM_TEST_TIMINGS) console.info(`[matrix] start ${label}`);
  const started = performance.now();
  try {
    return await operation();
  } finally {
    if (process.env.STOCKROOM_TEST_TIMINGS) console.info(`[matrix] ${label}: ${Math.round(performance.now() - started)}ms`);
  }
}

type SalesToolResult = {
  isError?: boolean;
  content?: Array<{ text?: string }>;
  structuredContent?: Record<string, unknown>;
};

async function callSalesTool(orgId: string, name: string, args: Record<string, unknown>, role: "member" | "admin" = "member"): Promise<SalesToolResult> {
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: "stockroom-sales-test", version: "1.0.0" });
    const keyring = { activeKeyVersion: "test-v1", keys: { "test-v1": "3131313131313131313131313131313131313131313131313131313131313131" } };
    const envDb = { prepare: () => ({ bind: () => ({ first: async () => ({ role }) }) }) } as unknown as D1Database;
    registerSalesTools(server, { orgId, userId: "test-user", role, tier: "shared", requestId: "create-order-test" }, url, { envDb, orderIntegrityKeyring: keyring, getActiveMembership: async () => true });
    return server;
  });
  const response = await handler.fetch(new Request("https://example.test/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2026-07-28",
      "Mcp-Method": "tools/call",
      "Mcp-Name": name,
    },
    body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "tools/call",
      params: {
        name, arguments: args,
        _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} },
      },
    }),
  }));
  const payload = await response.json() as { result?: SalesToolResult };
  if (!payload.result) throw new Error("MCP tool call did not return a result.");
  return payload.result;
}

it("explains the full schema in the MCP text response alone", async () => {
  const result = await callSalesTool("test-company-a", "describe_schema", {});
  expect(result.isError).not.toBe(true);
  const text = result.content?.[0]?.text;
  for (const table of ["staging.flat_sales", "sales.customers", "sales.categories", "sales.products", "sales.orders", "sales.order_items"]) {
    expect(text).toContain(`**${table}** — columns: org_id,`);
  }
  expect(text).toContain("Primary key: (org_id, order_id)");
  expect(text).toContain("References: sales.orders (org_id, order_id); sales.products (org_id, product_id)");
  expect(result.structuredContent?.tables).toHaveLength(6);
});

it.each([
  ["monthly_revenue", [["2026-01", "51.50"]]],
  ["top_products", [["P1", "27.75"], ["P2", "15.75"], ["P3", "8.00"]]],
  ["top_customers", [["customer-3", "22.25"], ["customer-1", "18.00"], ["customer-2", "11.25"]]],
  ["revenue_by_category", [["Shipping", "43.50"], ["Retail", "8.00"]]],
  ["revenue_by_city", [["Karachi", "40.25"], ["Islamabad", "11.25"]]],
  ["order_count", [["total", "4"]]],
  ["average_order_value", [["average", "12.88"]]],
  ["units_sold", [["total", "21"]]],
  ["repeat_customers", [["customer-3", "2"]]],
  ["recent_orders", [["order-1-4", "14.25"], ["order-1-3", "8.00"], ["order-1-2", "11.25"], ["order-1-1", "18.00"]]],
] as const)("%s returns independently checked January results", async (question, expected) => {
  const result = await report(question);
  expect(result.rows.map(({ id, value }) => [id, value])).toEqual(expected);
});

it("isolates reports and sheet comparisons for overlapping tenant IDs", async () => {
  // Company B's fixture totals $21.00 after its synthetic price adjustment,
  // plus the isolated $7.77 sentinel order used by the cross-tenant matrix.
  expect((await report("monthly_revenue", "test-company-b")).rows[0]?.value).toBe("28.77");
  expect((await compareDesigns(tenantContext("test-company-a"))).rows).toMatchObject([
    { customerId: "customer-1", stagingCities: ["Karachi", "Lahore"], normalizedCity: "Karachi" },
  ]);
  expect((await compareDesigns(tenantContext("test-company-b"))).rows).toEqual([]);
});

it("orders UTC months, uses deterministic ties, and caps results", async () => {
  const dates = { start: "2026-01-01", end: "2026-03-01" };
  expect((await report("monthly_revenue", "test-company-c", dates)).rows.map(({ id }) => id)).toEqual(["2026-01", "2026-02"]);
  expect((await report("top_products", "test-company-c", dates)).rows.map(({ id }) => id)).toEqual(["p1", "p2"]);
  const recent = (await report("recent_orders", "test-company-c", dates)).rows;
  expect(recent).toHaveLength(50);
  expect(recent[0]?.id).toBe("055");
  expect(recent[49]?.id).toBe("006");
});

it("returns null for empty average and enforces 366-day range limit", async () => {
  expect((await report("average_order_value", "missing-company")).rows[0]?.value).toBeNull();
  await expect(report("monthly_revenue", "test-company-a", { start: "2026-01-01", end: "2027-01-02" })).resolves.toBeDefined();
  await expect(report("monthly_revenue", "test-company-a", { start: "2026-01-01", end: "2027-01-03" })).rejects.toThrow("Choose a positive UTC date range of at most 366 days.");
});

async function prepareAndCreate(orgId: string, input: { customerId: string; items: Array<{ productId: string; quantity: number }> }, role: "member" | "admin" = "member") {
  const prepared = await callSalesTool(orgId, "prepare_order", input, role);
  if (prepared.isError) return prepared;
  const sc = prepared.structuredContent as Record<string, unknown>;
  return callSalesTool(orgId, "create_order", {
    ...input,
    reviewedTotal: sc.reviewedTotal,
    integrityToken: sc.integrityToken,
    idempotencyKey: sc.idempotencyKey,
  }, role);
}

it("creates an order as the connector, snapshots the database price, and keeps it tenant-scoped", async () => {
  const catalog = await forTenant(tenantContext("test-company-a"), (client) => client.query<{ price: string }>(
    "SELECT catalog_price::text AS price FROM sales.products WHERE org_id=$1 AND product_id=$2", ["test-company-a", "P1"],
  ));
  const result = await prepareAndCreate("test-company-a", {
    customerId: "customer-1", items: [{ productId: "P1", quantity: 2 }],
  });
  expect(result.isError).not.toBe(true);
  const created = result.structuredContent;
  expect(created).toMatchObject({ itemCount: 1 });
  expect(typeof created?.orderId).toBe("string");
  const orderId = created?.orderId as string;

  const saved = await forTenant(tenantContext("test-company-a"), (client) => client.query<{
    unitPrice: string; catalogPrice: string; quantity: number; total: string;
  }>(`SELECT item.unit_price::text AS "unitPrice", product.catalog_price::text AS "catalogPrice",
      item.quantity, (item.unit_price * item.quantity)::numeric(20,2)::text AS total
    FROM sales.orders order_row
    JOIN sales.order_items item USING (org_id, order_id)
    JOIN sales.products product USING (org_id, product_id)
    WHERE order_row.org_id=$1 AND order_row.order_id=$2`, ["test-company-a", orderId]));
  expect(saved.rowCount).toBe(1);
  expect(saved.rows[0]).toMatchObject({ unitPrice: catalog.rows[0]?.price, catalogPrice: catalog.rows[0]?.price, quantity: 2 });
  const expectedTotal = (BigInt((catalog.rows[0]?.price ?? "0.00").replace(".", "")) * 2n).toString().padStart(3, "0");
  expect(created?.total).toBe(`${expectedTotal.slice(0, -2)}.${expectedTotal.slice(-2)}`);

  const otherTenant = await forTenant(tenantContext("test-company-b"), (client) => client.query(
    "SELECT count(*)::int AS count FROM sales.orders WHERE org_id=$1 AND order_id=$2", ["test-company-b", orderId],
  ));
  expect(otherTenant.rows[0]?.count).toBe(0);
});

it("creates a tenant-scoped product for admins and refuses members", async () => {
  const name = `Integration product ${crypto.randomUUID()}`;
  const category = `Integration category ${crypto.randomUUID()}`;
  const input = { name, category, catalogPrice: "19.95" };
  const refused = await callSalesTool("test-company-a", "create_product", input);
  expect(refused).toMatchObject({ isError: true, structuredContent: { code: "admin_required" } });

  const created = await callSalesTool("test-company-a", "create_product", input, "admin");
  expect(created.isError).not.toBe(true);
  expect(created.structuredContent).toMatchObject({ name, category, catalogPrice: "19.95" });
  const productId = created.structuredContent?.productId;
  expect(typeof productId).toBe("string");

  const visibleToOwnerCompany = await forTenant(tenantContext("test-company-a"), (client) => client.query(
    "SELECT product_id FROM sales.products WHERE org_id=$1 AND product_id=$2", ["test-company-a", productId],
  ));
  expect(visibleToOwnerCompany.rowCount).toBe(1);
  const hiddenFromOtherCompany = await forTenant(tenantContext("test-company-b"), (client) => client.query(
    "SELECT product_id FROM sales.products WHERE org_id=$1 AND product_id=$2", ["test-company-b", productId],
  ));
  expect(hiddenFromOtherCompany.rowCount).toBe(0);
});

it("returns structured recoverable errors for a missing customer and cross-company product", async () => {
  const invalidCustomer = await prepareAndCreate("test-company-a", {
    customerId: "tenant-b-only-customer", items: [{ productId: "P1", quantity: 1 }],
  });
  expect(invalidCustomer).toMatchObject({ isError: true, structuredContent: {
    status: "error", code: "customer_unavailable", field: "customerId", recoverable: true,
  } });
  const missingCustomer = await prepareAndCreate("test-company-a", {
    customerId: "no-such-customer", items: [{ productId: "P1", quantity: 1 }],
  });
  expect(missingCustomer.structuredContent?.message).toBe(invalidCustomer.structuredContent?.message);

  const crossCompanyProduct = await prepareAndCreate("test-company-a", {
    customerId: "customer-1", items: [{ productId: "tenant-b-only-product", quantity: 1 }],
  });
  expect(crossCompanyProduct).toMatchObject({ isError: true, structuredContent: {
    status: "error", code: "product_unavailable", field: "items.0.productId", recoverable: true,
  } });
  const missingProduct = await prepareAndCreate("test-company-a", {
    customerId: "customer-1", items: [{ productId: "no-such-product", quantity: 1 }],
  });
  expect(missingProduct.structuredContent?.message).toBe(crossCompanyProduct.structuredContent?.message);
});

it("rolls back the order and any valid line when another requested product is unavailable", async () => {
  const before = await forTenant(tenantContext("test-company-a"), (client) => client.query<{ orders: number; items: number }>(
    `SELECT (SELECT count(*)::int FROM sales.orders WHERE org_id=$1) AS orders,
      (SELECT count(*)::int FROM sales.order_items WHERE org_id=$1) AS items`, ["test-company-a"],
  ));
  const failed = await prepareAndCreate("test-company-a", {
    customerId: "customer-1",
    items: [{ productId: "P1", quantity: 1 }, { productId: "no-such-product", quantity: 1 }],
  });
  expect(failed).toMatchObject({ isError: true, structuredContent: {
    status: "error", code: "product_unavailable", field: "items.1.productId", recoverable: true,
  } });
  const after = await forTenant(tenantContext("test-company-a"), (client) => client.query<{ orders: number; items: number }>(
    `SELECT (SELECT count(*)::int FROM sales.orders WHERE org_id=$1) AS orders,
      (SELECT count(*)::int FROM sales.order_items WHERE org_id=$1) AS items`, ["test-company-a"],
  ));
  expect(after.rows).toEqual(before.rows);
});

it("runs a two-company data matrix across every business table and tool, and demonstrates the check for a query outside forTenant", async () => {
  const tableMatrix = async (orgId: string) => forTenant(tenantContext(orgId), (client) => client.query(`
    SELECT
      (SELECT count(*)::int FROM staging.flat_sales WHERE org_id=$1 AND source_row_id='tenant-b-only-row') AS staging,
      (SELECT count(*)::int FROM sales.customers WHERE org_id=$1 AND customer_id='tenant-b-only-customer') AS customers,
      (SELECT count(*)::int FROM sales.categories WHERE org_id=$1 AND category_id='tenant-b-only-category') AS categories,
      (SELECT count(*)::int FROM sales.products WHERE org_id=$1 AND product_id='tenant-b-only-product') AS products,
      (SELECT count(*)::int FROM sales.orders WHERE org_id=$1 AND order_id='tenant-b-only-order') AS orders,
      (SELECT count(*)::int FROM sales.order_items WHERE org_id=$1 AND source_row_id='tenant-b-only-line') AS order_items`, [orgId]));
  const matrixA = await timed("table matrix A", () => tableMatrix("test-company-a"));
  const matrixB = await timed("table matrix B", () => tableMatrix("test-company-b"));
  expect(matrixA.rows[0]).toEqual({ staging: 0, customers: 0, categories: 0, products: 0, orders: 0, order_items: 0 });
  expect(matrixB.rows[0]).toEqual({ staging: 1, customers: 1, categories: 1, products: 1, orders: 1, order_items: 1 });

  const reportA = await timed("report A", () => callSalesTool("test-company-a", "answer_business_question", {
    question: "monthly_revenue", start: "2026-01-01", end: "2026-02-01",
  }));
  const reportB = await timed("report B", () => callSalesTool("test-company-b", "answer_business_question", {
    question: "monthly_revenue", start: "2026-01-01", end: "2026-02-01",
  }));
  expect((reportA.structuredContent?.rows as Array<{ value: string }>)[0]?.value).toBe("51.50");
  expect((reportB.structuredContent?.rows as Array<{ value: string }>)[0]?.value).toBe("28.77");

  const ordersA = await timed("list orders A", () => callSalesTool("test-company-a", "list_orders", {
    start: "2026-01-01", end: "2026-02-01", customerId: "tenant-b-only-customer",
  }));
  const ordersB = await timed("list orders B", () => callSalesTool("test-company-b", "list_orders", {
    start: "2026-01-01", end: "2026-02-01", customerId: "tenant-b-only-customer",
  }));
  expect(ordersA.structuredContent?.rows).toEqual([]);
  expect(ordersB.structuredContent?.rows).toMatchObject([{ orderId: "tenant-b-only-order", total: "7.77" }]);

  const summaryA = await timed("summary A", () => callSalesTool("test-company-a", "get_sales_summary", {
    by: "customer", start: "2026-01-01", end: "2026-02-01",
  }));
  const summaryB = await timed("summary B", () => callSalesTool("test-company-b", "get_sales_summary", {
    by: "customer", start: "2026-01-01", end: "2026-02-01",
  }));
  expect((summaryA.structuredContent?.rows as Array<{ id: string }>).some(({ id }) => id === "tenant-b-only-customer")).toBe(false);
  expect((summaryB.structuredContent?.rows as Array<{ id: string }>).some(({ id }) => id === "tenant-b-only-customer")).toBe(true);

  // A deliberate test-only query outside forTenant sees zero rows; the matrix's known non-empty count catches that regression.
  const outside = await timed("unscoped query", () => withPostgres(url, onError, (client) => client.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM sales.orders WHERE org_id=$1", ["test-company-a"],
  )));
  const scoped = await timed("scoped query", () => forTenant(tenantContext("test-company-a"), (client) => client.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM sales.orders WHERE org_id=$1", ["test-company-a"],
  )));
  expect(outside.rows[0]?.count).toBe(0);
  expect(scoped.rows[0]?.count).toBeGreaterThan(outside.rows[0]?.count ?? 0);

  // RLS makes this intentionally unfiltered query look correct, so the matrix cannot catch bug three by itself.
  const rlsOnly = await timed("missing-filter demonstration", () => forTenant(tenantContext("test-company-a"), (client) => client.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM sales.orders", [],
  )));
  expect(rlsOnly.rows[0]?.count).toBe(scoped.rows[0]?.count);
// Why: This matrix makes many sequential Neon calls, so network latency can exceed the 30-second default.
// Kyun: Ye matrix kai Neon calls aik ke baad aik karti hai; network delay 30 seconds se barh sakta hai.
// Does: Gives only this longer integration test 60 seconds while keeping all its isolation assertions.
// Kya karta hai: Sirf is lambi integration test ko 60 seconds deta hai aur isolation checks rakhta hai.
// If removed: A slow but correct run fails before its final tenant-isolation checks finish.
// Agar hata dein: Dheema magar sahi run aakhri tenant-isolation checks se pehle fail ho jata hai.
}, 60_000);

it("keeps a real sales-tool query isolated by RLS when its org_id WHERE clause is removed", async () => {
  const queryWithoutOrgPredicate = reportSql("recent_orders")
    .replace("org_id = $1 AND ", "")
    .replace(/\$(\d+)/gu, (_match, number: string) => `$${Number(number) - 1}`);
  expect(queryWithoutOrgPredicate).not.toMatch(/org_id\s*=\s*\$1/u);

  const result = await forTenant(tenantContext("test-company-a"), (client) =>
    client.query<{ id: string; value: string | null }>(queryWithoutOrgPredicate, [jan.start, jan.end]));
  expect(result.rows.length).toBeGreaterThan(0);
  expect(result.rows.some(({ id }) => id === "tenant-b-only-order")).toBe(false);
});

