import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import type { Client } from "pg";
import { expect, it } from "vitest";
import { hasTenantPredicate, tenantQuery } from "../src/postgres";
import { createOrderInputSchema, registerSalesTools, validateCreateOrderInput } from "../src/sales";

const validInput = {
  customerId: " customer-1 ",
  items: [{ productId: " P1 ", quantity: 2 }],
};

it("normalizes valid order IDs and preserves the requested quantities", () => {
  const result = validateCreateOrderInput(validInput);
  expect(result).toEqual({
    success: true,
    data: { customerId: "customer-1", items: [{ productId: "P1", quantity: 2 }] },
  });
});

it.each([
  [{ customerId: "customer-1", items: [] }, "items"],
  [{ customerId: "customer-1", items: [{ productId: "P1", quantity: 0 }] }, "items.0.quantity"],
  [{ customerId: "customer-1", items: [{ productId: "P1", quantity: -1 }] }, "items.0.quantity"],
  [{ customerId: "customer-1", items: [{ productId: "P1", quantity: 1.5 }] }, "items.0.quantity"],
  [{ customerId: "customer-1", items: [{ productId: "P1\nother", quantity: 1 }] }, "items.0.productId"],
  [{ customerId: "customer-1", items: [{ productId: "P1", quantity: 1, unitPrice: 0.01 }] }, "items.0"],
  [{ customerId: "customer-1", items: [{ productId: "P1", quantity: 1 }, { productId: "P1", quantity: 2 }] }, "items.1.productId"],
  [{ customerId: "customer-1", items: [{ productId: "P1", quantity: 1 }], total: 0.01 }, ""],
])("rejects malformed order input with a field path", (input, field) => {
  const result = validateCreateOrderInput(input);
  expect(result.success).toBe(false);
  if (!result.success) {
    expect(result.error.code).toBe("invalid_input");
    expect(result.error.field).toBe(field || "input");
    expect(result.error.recoverable).toBe(true);
    expect(result.error.message.length).toBeGreaterThan(0);
  }
});

it("publishes strict validation rules through the MCP tool schema", () => {
  const parsed = createOrderInputSchema.safeParse({ ...validInput, extra: true });
  expect(parsed.success).toBe(false);
});

it("rejects a business query that lacks its own org_id filter", async () => {
  const ctx = { connectionString: "postgres://unused", orgId: "test-company-a", onError: () => {} };
  const missingFilter = "SELECT order_id FROM sales.orders WHERE order_id = $1";
  const filterOnlyOnJoin = "SELECT o.order_id FROM sales.orders o JOIN sales.products p ON p.org_id = $1";
  expect(hasTenantPredicate("SELECT order_id FROM sales.orders WHERE org_id = $1 AND order_id = $2")).toBe(true);
  expect(hasTenantPredicate("INSERT INTO sales.categories (org_id, category_id, name) VALUES ($1, $2, $3)")).toBe(true);
  expect(hasTenantPredicate("INSERT INTO sales.products (org_id, product_id, category_id, name, catalog_price) VALUES ($1, $2, $3, $4, $5)")).toBe(true);
  expect(hasTenantPredicate("INSERT INTO sales.products (product_id, category_id, name, catalog_price) VALUES ($1, $2, $3, $4)")).toBe(false);
  expect(hasTenantPredicate(missingFilter)).toBe(false);
  expect(hasTenantPredicate(filterOnlyOnJoin)).toBe(false);
  await expect(tenantQuery(ctx, {} as Client, missingFilter, [ctx.orgId, "order-1"])).rejects.toThrow(/org_id predicate/);
});

it("registers create_order as a non-idempotent write without destructive or open-world effects", async () => {
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: "create-order-test", version: "1.0.0" });
    const keyring = { activeKeyVersion: "test-v1", keys: { "test-v1": "3131313131313131313131313131313131313131313131313131313131313131" } };
    const envDb = { prepare: () => ({ bind: () => ({ first: async () => ({ role: "member" }) }) }) } as unknown as D1Database;
    registerSalesTools(server, { orgId: "test-company-a", userId: "test-user", role: "member", tier: "shared", requestId: "annotation-test" }, "postgres://test:test@127.0.0.1:5432/test", { envDb, orderIntegrityKeyring: keyring, getActiveMembership: async () => true });
    return server;
  });
  const response = await handler.fetch(new Request("https://example.test/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2026-07-28",
      "Mcp-Method": "tools/list",
    },
    body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "tools/list",
      params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} } },
    }),
  }));
  const payload = await response.json() as { result?: { tools?: Array<{ name: string; annotations?: Record<string, unknown> }> } };
  const tool = payload.result?.tools?.find(({ name }) => name === "create_order");
  expect(tool).toBeDefined();
  expect(tool?.annotations).toMatchObject({
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  });
});



