import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { expect, it } from "vitest";
import { demoAnomalies, ensureDevTarget, migrate, seed } from "../scripts/database";
import { testConnections } from "../scripts/test-env";
import { withPostgres } from "../src/postgres";
import { registerSalesTools } from "../src/sales";

const { ownerUrl, readerUrl } = testConnections();
const onError = () => {};

it("migrates a fresh test database, verifies privileges, and prepares two tenant fixtures", async () => {
  await withPostgres(ownerUrl, onError, async (owner) => {
    const existing = await owner.query("SELECT 1 FROM pg_namespace WHERE nspname IN ('sales', 'staging', 'step05_migrations')");
    if (existing.rowCount) throw new Error("This test database is already initialized. Create a fresh disposable database for this run.");
    const applied = await migrate(owner);
    expect(applied).toHaveLength(5);
    expect(await migrate(owner)).toEqual([]);

    const directory = await mkdtemp(join(tmpdir(), "stockroom-migrations-"));
    try {
      await cp(fileURLToPath(new URL("../db/migrations/", import.meta.url).href), directory, { recursive: true });
      await writeFile(join(directory, "006_failure_probe.sql"), "CREATE TABLE sales.failure_probe (id int); SELECT 1/0;");
      await expect(migrate(owner, directory)).rejects.toThrow(/006_failure_probe/);
      expect((await owner.query("SELECT to_regclass('sales.failure_probe') AS probe")).rows[0]?.probe).toBeNull();
      expect((await owner.query("SELECT count(*)::int AS count FROM step05_migrations.applied")).rows[0]?.count).toBe(5);
    } finally {
      await rm(directory, { recursive: true });
    }

    const written = await seed(owner, "test-company-a");
    expect(written["sales.orders"]).toBe(48);
    expect(written["sales.order_items"]).toBe(60);
    expect(Object.values(await seed(owner, "test-company-a")).every((count) => count === 0)).toBe(true);
    await seed(owner, "test-company-b");
    await owner.query("UPDATE sales.order_items SET unit_price = 1.00 WHERE org_id = 'test-company-b'");
    await owner.query("DELETE FROM staging.flat_sales WHERE org_id = 'test-company-b' AND customer_city = 'Lahore'");

    await expect(owner.query(`INSERT INTO sales.orders VALUES
      ('test-company-c', 'cross-company', 'customer-1', '2026-01-01T00:00Z')`)).rejects.toMatchObject({ code: "23503" });
    await expect(owner.query(`INSERT INTO sales.customers VALUES
      ('test-company-c', 'missing-name', NULL, 'missing@example.test', 'City')`)).rejects.toMatchObject({ code: "23502" });

    await owner.query(`INSERT INTO sales.customers VALUES ('test-company-c', 'c1', 'Fixture', 'test@example.test', 'Fixture City');
      INSERT INTO sales.orders
      SELECT 'test-company-c', lpad(n::text, 3, '0'), 'c1', '2026-02-01T00:00:00Z'
      FROM generate_series(1, 55) n;
      INSERT INTO sales.orders VALUES ('test-company-c', 'boundary', 'c1', '2026-01-31T23:59:59Z');
      INSERT INTO sales.categories VALUES ('test-company-c', 'category', 'Category');
      INSERT INTO sales.products VALUES
        ('test-company-c', 'p1', 'category', 'Product 1', 2.00),
        ('test-company-c', 'p2', 'category', 'Product 2', 2.00);
      INSERT INTO sales.order_items VALUES
        ('test-company-c', 'a', 1, 'boundary', 'p1', 1, 2.00),
        ('test-company-c', 'b', 1, '055', 'p2', 1, 2.00);
      CREATE TABLE sales.future_grant_probe (id int);
      CREATE TABLE staging.future_grant_probe (id int)`);

    expect(() => ensureDevTarget(ownerUrl, "postgresql://example.test/wrong", false)).toThrow(/--allow-non-dev/);
    expect(() => ensureDevTarget(ownerUrl, undefined, true)).not.toThrow();
    const before = await owner.query("SELECT * FROM staging.flat_sales WHERE org_id = 'stockroom-demo' ORDER BY source_row_id");
    expect(await demoAnomalies(owner)).toMatchObject({
      update: { citiesForOneCustomer: ["Karachi", "Lahore", "New City"] },
      insert: { standaloneProductRejected: true },
      delete: { salesDeleted: 12, customerRowsRemaining: "0" },
    });
    const after = await owner.query("SELECT * FROM staging.flat_sales WHERE org_id = 'stockroom-demo' ORDER BY source_row_id");
    expect(after.rows).toEqual(before.rows);
  });

  await withPostgres(readerUrl, onError, async (reader) => {
    const role = await reader.query("SELECT current_user AS role, current_setting('statement_timeout') AS timeout, current_setting('default_transaction_read_only') AS readonly");
    expect(role.rows[0]).toEqual({ role: "stockroom_reader", timeout: "5s", readonly: "on" });
    await expect(reader.query("SELECT * FROM sales.future_grant_probe")).resolves.toMatchObject({ rowCount: 0 });
    await expect(reader.query("SELECT * FROM staging.future_grant_probe")).resolves.toMatchObject({ rowCount: 0 });
    await expect(reader.query("SELECT * FROM step05_migrations.applied")).rejects.toMatchObject({ code: "42501" });
    await reader.query("SET default_transaction_read_only = off");
    await expect(reader.query("DELETE FROM sales.orders")).rejects.toMatchObject({ code: "42501" });
  });
}, 60_000);

it("returns a safe MCP timeout when Postgres cancels a blocked query", async () => {
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: "stockroom-integration-test", version: "1.0.0" });
    registerSalesTools(server, "test-company-a", readerUrl, "timeout-test");
    return server;
  });
  await withPostgres(ownerUrl, onError, async (owner) => {
    await owner.query("BEGIN");
    try {
      await owner.query("LOCK TABLE sales.orders IN ACCESS EXCLUSIVE MODE");
      const response = await handler.fetch(new Request("https://example.test/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "MCP-Protocol-Version": "2026-07-28",
          "Mcp-Method": "tools/call",
          "Mcp-Name": "answer_business_question",
        },
        body: JSON.stringify({
          jsonrpc: "2.0", id: 1, method: "tools/call",
          params: {
            name: "answer_business_question",
            arguments: { question: "monthly_revenue", start: "2026-01-01", end: "2026-02-01" },
            _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} },
          },
        }),
      }));
      expect(await response.json()).toMatchObject({
        result: {
          isError: true,
          content: [{ type: "text", text: "The sales query timed out. Try a shorter date range or retry in a moment." }],
        },
      });
    } finally {
      await owner.query("ROLLBACK");
    }
  });
});
