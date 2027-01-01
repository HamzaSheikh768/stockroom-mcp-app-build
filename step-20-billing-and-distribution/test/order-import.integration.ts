import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { expect, inject, it } from "vitest";
import { migrate } from "../scripts/database";
import { testConnections } from "../scripts/test-env";
import { forTenant, withPostgres } from "../src/postgres";
import { consumeImportBatch, recoverImports, registerImportTools, type ImportMessage, IMPORT_DLQ, IMPORT_QUEUE } from "../src/order-import";

const connectorUrl = inject("postgresConnectorUrl");
const ownerUrl = testConnections().ownerUrl;
const orgId = `order-import-test-${crypto.randomUUID()}`;
const userId = "import-admin";
const tenant = { orgId, userId, role: "admin" as const, tier: "shared" as const, requestId: "import-request" };
const route = { connectionString: connectorUrl, viaHyperdrive: false };
const context = { connectionString: connectorUrl, orgId, onError: () => {} };
const ownerContext = { connectionString: ownerUrl, orgId, onError: () => {} };
const messages: ImportMessage[] = [];
let role: "admin" | "member" | null = "admin";
let membershipReads = 0;
let demoteAfter: number | null = null;
let removeAfter: number | null = null;
let failSend = false;
let cursor: string | null = null;
const queue = { async send(message: ImportMessage) { if (failSend) throw new Error("uncertain send"); messages.push(message); } };
const authDb = {
  prepare(sql: string) {
    return {
      bind(..._args: unknown[]) {
        return {
          async first() {
            if (!sql.includes("FROM member")) return null;
            membershipReads++;
            if (demoteAfter !== null && membershipReads > demoteAfter) role = "member";
            if (removeAfter !== null && membershipReads > removeAfter) role = null;
            return role ? { role } : null;
          },
          async all() { return { results: [{ id: orgId }] }; },
        };
      },
      async all() { return { results: [{ id: orgId }] }; },
    };
  },
};
const settingsKv = { async get() { return cursor; }, async put(_key: string, value: string) { cursor = value; } };
const environment = {
  AUTH_DB: authDb, HYPERDRIVE: { connectionString: connectorUrl }, DATABASE_MODE: "development",
  ORDER_IMPORT_QUEUE: queue, SETTINGS_KV: settingsKv,
} as unknown as Env;
type ToolResult = { isError?: boolean; structuredContent?: Record<string, unknown>; content?: Array<{ text?: string }> };

async function callTool(name: string, args: Record<string, unknown>, company = orgId, callerUserId = userId): Promise<ToolResult> {
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: "import-integration", version: "1" });
    registerImportTools(server, { ...tenant, orgId: company, userId: callerUserId }, route, environment);
    return server;
  });
  const response = await handler.fetch(new Request("https://example.test/mcp", {
    method: "POST", headers: {
      "Content-Type": "application/json", Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/call", "Mcp-Name": name,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: {
      name, arguments: args, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} },
    } }),
  }));
  const data = await response.json() as { result?: ToolResult };
  if (!data.result) throw new Error(`No MCP result: ${response.status}`);
  return data.result;
}
async function deliver(message: ImportMessage, queueName = IMPORT_QUEUE) {
  let acknowledged = 0, retried = 0;
  await consumeImportBatch({ queue: queueName, messages: [{ body: message, ack() { acknowledged++; }, retry() { retried++; } }] } as unknown as MessageBatch<unknown>, environment);
  return { acknowledged, retried };
}
async function deliverWithRetries(message: ImportMessage, queueName = IMPORT_QUEUE) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const result = await deliver(message, queueName);
    if (result.acknowledged) return result;
    expect(result).toEqual({ acknowledged: 0, retried: 1 });
  }
  throw new Error("Queue delivery did not finish within four attempts.");
}
const header = "customer_id,product_id,quantity,unit_price,sold_at\n";
const validRow = "customer-1,product-1,2,17.25,2025-01-01T10:00:00+05:00";

it("persists, recovers, processes and isolates bulk orders without duplicates", async () => {
  // Why: A remote Neon slowdown can exhaust this test's timeout without showing which phase stalled.
  // Does: Prints elapsed time at major boundaries so a timeout points to the slow operation.
  // If removed: A timeout again reports only the test's first line, hiding the stalled phase.
  // Kyun: Remote Neon slow ho to timeout sirf test ki pehli line dikhata hai, phase nahi.
  // Kya karta hai: Bare phases ka guzra waqt print karta hai taa-ke slow jagah samajh aaye.
  // Agar hata dein: Agla timeout phir yeh nahi batayega ke test kahan ruka.
  const startedAt = performance.now();
  const stage = (name: string) => console.info("order_import_test_stage", { name, elapsedMs: Math.round(performance.now() - startedAt) });
  await withPostgres(ownerUrl, () => {}, (client) => migrate(client));
  stage("migrations finished");
  await forTenant(ownerContext, async (client) => {
    await client.query("INSERT INTO sales.customers (org_id,customer_id,name,email,city) VALUES ($1,'customer-1','Test','import@test.invalid','Karachi')", [orgId]);
    await client.query("INSERT INTO sales.customers (org_id,customer_id,name,email,city) VALUES ($1,'customer-boom','Boom','boom@test.invalid','Karachi')", [orgId]);
    await client.query("INSERT INTO sales.categories (org_id,category_id,name) VALUES ($1,'category-1','Test')", [orgId]);
    await client.query("INSERT INTO sales.products (org_id,product_id,category_id,name,catalog_price) VALUES ($1,'product-1','category-1','Test',1.00)", [orgId]);
    await client.query("INSERT INTO sales.company_billing (org_id,plan,subscription_status) VALUES ($1,'pro','active')", [orgId]);
  });
  stage("fixture finished");
  try {
    const before = await forTenant(context, async (client) => (await client.query<{ count: string }>("SELECT count(*) AS count FROM sales.order_imports WHERE org_id=$1", [orgId])).rows[0].count);
    expect((await callTool("bulk_import_orders", { csv: "wrong\n1,2,3", idempotencyKey: "bad" })).isError).toBe(true);
    expect(await forTenant(context, async (client) => (await client.query<{ count: string }>("SELECT count(*) AS count FROM sales.order_imports WHERE org_id=$1", [orgId])).rows[0].count)).toBe(before);

    failSend = true;
    const csv = header + `${validRow}\nmissing,product-1,1,1.00,2025-01-01T10:00:00Z\n`;
    const [first, replay] = await Promise.all([
      callTool("bulk_import_orders", { csv, idempotencyKey: "same" }),
      callTool("bulk_import_orders", { csv, idempotencyKey: "same" }),
    ]);
    const importId = String(first.structuredContent?.importId);
    expect(importId).toBe(String(replay.structuredContent?.importId));
    expect((await callTool("bulk_import_orders", { csv: csv + validRow, idempotencyKey: "same" })).isError).toBe(true);
    expect(messages).toHaveLength(0);
    await forTenant(ownerContext, (client) => client.query("UPDATE sales.order_import_chunks SET next_send_at=clock_timestamp()-interval '1 second' WHERE org_id=$1 AND import_id=$2", [orgId, importId]));
    failSend = false;
    await recoverImports(environment);
    expect(messages).toHaveLength(1);
    expect(await deliver(messages[0])).toEqual({ acknowledged: 1, retried: 0 });
    expect(await deliver(messages[0])).toEqual({ acknowledged: 1, retried: 0 });
    const status = await callTool("get_import_status", { importId });
    expect(status.structuredContent).toMatchObject({ total: 2, done: 1, failed: 1, pending: 0, finished: true, failureSummary: [{ reason: "customer_not_found", count: 1 }], failedRows: [{ rowNo: 2, reason: "customer_not_found" }], nextFailedOffset: null });
    expect(status.content?.[0]?.text).toContain("customer_not_found (1)");
    expect((await callTool("get_import_status", { importId }, "other-company")).isError).toBe(true);
    expect((await callTool("get_import_status", { importId }, orgId, "other-user")).isError).toBe(true);
    const orders = await forTenant(context, async (client) => (await client.query<{ count: string }>("SELECT count(*) AS count FROM sales.orders WHERE org_id=$1 AND order_id=$2", [orgId, `import:${importId}:1`])).rows[0].count);
    expect(Number(orders)).toBe(1);

    const busy = await callTool("bulk_import_orders", { csv: header + validRow, idempotencyKey: "busy-import-lock" });
    const busyId = String(busy.structuredContent?.importId);
    const busyMessage = messages.at(-1)!;
    await forTenant(ownerContext, async (client) => {
      await client.query("SELECT 1 FROM sales.order_imports WHERE org_id=$1 AND import_id=$2 FOR UPDATE", [orgId, busyId]);
      expect(await deliver(busyMessage)).toEqual({ acknowledged: 1, retried: 0 });
    });
    expect((await callTool("get_import_status", { importId: busyId })).structuredContent).toMatchObject({ pending: 1, done: 0 });
    expect(await deliver(busyMessage)).toEqual({ acknowledged: 1, retried: 0 });
    expect((await callTool("get_import_status", { importId: busyId })).structuredContent).toMatchObject({ pending: 0, done: 1 });

    role = "member";
    const second = await callTool("bulk_import_orders", { csv: header + validRow, idempotencyKey: "demoted" });
    expect(second.isError).toBe(true);
    role = "admin";
    const third = await callTool("bulk_import_orders", { csv: header + validRow, idempotencyKey: "later-demoted" });
    role = "member";
    // Why: Neon can surface a transient connection error during a real integration run.
    // Does: Retries the same queue message like the real queue would, until the revoke path completes.
    expect(await deliverWithRetries(messages.at(-1)!)).toEqual({ acknowledged: 1, retried: 0 });
    role = "admin";
    expect((await callTool("get_import_status", { importId: third.structuredContent?.importId })).structuredContent).toMatchObject({ failed: 1, pending: 0, failedRows: [{ reason: "admin_access_revoked" }] });

    const removed = await callTool("bulk_import_orders", { csv: header + validRow, idempotencyKey: "later-removed" });
    role = null;
    expect(await deliverWithRetries(messages.at(-1)!)).toEqual({ acknowledged: 1, retried: 0 });
    role = "admin";
    expect((await callTool("get_import_status", { importId: removed.structuredContent?.importId })).structuredContent).toMatchObject({ failed: 1, pending: 0, failedRows: [{ reason: "admin_access_revoked" }] });

    const revokedAcrossChunks = await callTool("bulk_import_orders", { csv: header + `${validRow}\n`.repeat(51), idempotencyKey: "revoked-across-chunks" });
    const revokedId = String(revokedAcrossChunks.structuredContent?.importId);
    const revokedMessages = messages.filter((message) => message.importId === revokedId);
    expect(revokedMessages).toHaveLength(2);
    role = null;
    expect(await deliverWithRetries(revokedMessages[0])).toEqual({ acknowledged: 1, retried: 0 });
    role = "admin";
    expect((await callTool("get_import_status", { importId: revokedId })).structuredContent).toMatchObject({ total: 51, done: 0, failed: 51, pending: 0, finished: true });
    expect(await deliverWithRetries(revokedMessages[1])).toEqual({ acknowledged: 1, retried: 0 });
    const refusedOrders = await forTenant(context, async (client) => (await client.query<{ count: string }>(
      "SELECT count(*) AS count FROM sales.orders WHERE org_id=$1 AND order_id LIKE $2", [orgId, `import:${revokedId}:%`])).rows[0].count);
    expect(Number(refusedOrders)).toBe(0);
    stage("access revocation finished");

    const midRun = await callTool("bulk_import_orders", { csv: header + `${validRow}\n${validRow}\n`, idempotencyKey: "mid-run-demotion" });
    demoteAfter = membershipReads + 2;
    await deliver(messages.at(-1)!);
    demoteAfter = null; role = "admin";
    expect((await callTool("get_import_status", { importId: midRun.structuredContent?.importId })).structuredContent).toMatchObject({ done: 1, failed: 1, pending: 0 });

    const midRunRemoval = await callTool("bulk_import_orders", { csv: header + `${validRow}\n${validRow}\n`, idempotencyKey: "mid-run-removal" });
    removeAfter = membershipReads + 2;
    await deliver(messages.at(-1)!);
    removeAfter = null; role = "admin";
    expect((await callTool("get_import_status", { importId: midRunRemoval.structuredContent?.importId })).structuredContent).toMatchObject({ done: 1, failed: 1, pending: 0 });

    failSend = true;
    const overdue = await callTool("bulk_import_orders", { csv: header + validRow, idempotencyKey: "expired" });
    failSend = false;
    await forTenant(ownerContext, (client) => client.query("UPDATE sales.order_imports SET deadline=clock_timestamp()-interval '1 second' WHERE org_id=$1 AND import_id=$2", [orgId, overdue.structuredContent?.importId]));
    await recoverImports(environment);
    expect((await callTool("get_import_status", { importId: overdue.structuredContent?.importId })).structuredContent).toMatchObject({ failed: 1, pending: 0, failedRows: [{ reason: "expired" }] });
    stage("expiry finished");

    failSend = true;
    const overlap = await callTool("bulk_import_orders", { csv: header + validRow, idempotencyKey: "overlap" });
    await forTenant(ownerContext, (client) => client.query("UPDATE sales.order_import_chunks SET next_send_at=clock_timestamp()-interval '1 second' WHERE org_id=$1 AND import_id=$2", [orgId, overlap.structuredContent?.importId]));
    failSend = false;
    const priorMessages = messages.length;
    await Promise.all([recoverImports(environment), recoverImports(environment)]);
    expect(messages.length - priorMessages).toBe(1);
    stage("concurrent recovery finished");

    const invalid = await callTool("bulk_import_orders", { csv: header +
      "customer-1,product-1,0,1.00,2025-01-01T00:00:00Z\n" +
      "customer-1,product-1,1,10000000000.00,2025-01-01T00:00:00Z\n" +
      "customer-1,product-1,1,1.00,2025-01-01T00:00:00\n", idempotencyKey: "invalid-fields" });
    expect(await deliverWithRetries(messages.at(-1)!)).toEqual({ acknowledged: 1, retried: 0 });
    const invalidStatus = (await callTool("get_import_status", { importId: invalid.structuredContent?.importId })).structuredContent;
    expect(invalidStatus).toMatchObject({ failed: 3, pending: 0 });
    expect((invalidStatus?.failedRows as Array<{ reason: string }>).map((row) => row.reason)).toEqual([
      expect.stringContaining("quantity"), expect.stringContaining("unitPrice"), expect.stringContaining("soldAt"),
    ]);
    stage("invalid rows finished");

    await forTenant(ownerContext, async (client) => {
      // Why: A timed-out earlier run can leave this test-only trigger in the reusable test database.
      // Does: Removes that stale trigger before installing this run's failure injection.
      // If removed: A rerun can fail with "trigger already exists" before testing retry behavior.
      // Kyun: Pehli timed-out run reusable test database mein yeh test trigger chhor sakti hai.
      // Kya karta hai: Is run ki failure injection se pehle purana trigger hata deta hai.
      // Agar hata dein: Dobara run par "trigger already exists" error aa sakta hai.
      await client.query("DROP TRIGGER IF EXISTS order_import_test_fail ON sales.orders");
      await client.query(`CREATE OR REPLACE FUNCTION sales.order_import_test_fail() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW.org_id = '${orgId}' AND NEW.customer_id = 'customer-boom' THEN RAISE EXCEPTION 'injected row failure' USING ERRCODE = 'XX000'; END IF; RETURN NEW; END $$`);
      await client.query("CREATE TRIGGER order_import_test_fail BEFORE INSERT ON sales.orders FOR EACH ROW EXECUTE FUNCTION sales.order_import_test_fail()");
    });
    const unexpected = await callTool("bulk_import_orders", { csv: header + `${validRow}\ncustomer-boom,product-1,1,2.00,2025-01-01T10:00:00Z\n`, idempotencyKey: "unexpected" });
    const unexpectedMessage = messages.at(-1)!;
    expect(await deliver(unexpectedMessage)).toEqual({ acknowledged: 0, retried: 1 });
    expect(await deliver(unexpectedMessage)).toEqual({ acknowledged: 0, retried: 1 });
    expect(await deliver(unexpectedMessage)).toEqual({ acknowledged: 1, retried: 0 });
    expect((await callTool("get_import_status", { importId: unexpected.structuredContent?.importId })).structuredContent).toMatchObject({ done: 1, failed: 1, pending: 0, failedRows: [{ rowNo: 2, reason: "internal_error" }] });
    await forTenant(ownerContext, async (client) => {
      await client.query("DROP TRIGGER order_import_test_fail ON sales.orders");
      await client.query("DROP FUNCTION sales.order_import_test_fail()");
    });
    stage("unexpected row retries finished");

    const largeCsv = header + `${validRow}\n`.repeat(500);
    const large = await callTool("bulk_import_orders", { csv: largeCsv, idempotencyKey: "500" });
    expect(large.structuredContent?.acceptedRows).toBe(500);
    const chunks = await forTenant(context, async (client) => (await client.query<{ count: string }>("SELECT count(*) AS count FROM sales.order_import_chunks WHERE org_id=$1 AND import_id=$2", [orgId, large.structuredContent?.importId])).rows[0].count);
    expect(Number(chunks)).toBe(10);
    const rowCounts = await forTenant(context, async (client) => (await client.query<{ chunk_no: number; count: string }>(
      "SELECT chunk_no,count(*) AS count FROM sales.order_import_rows WHERE org_id=$1 AND import_id=$2 GROUP BY chunk_no ORDER BY chunk_no", [orgId, large.structuredContent?.importId])).rows);
    expect(rowCounts.map(({ count }) => Number(count))).toEqual(Array(10).fill(50));
    expect(messages.filter((message) => message.importId === large.structuredContent?.importId).map((message) => message.chunkNo)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(messages.at(-1)?.envelope).toEqual({ orgId, userId, requestId: tenant.requestId });
    expect(await deliverWithRetries(messages.filter((message) => message.importId === large.structuredContent?.importId)[0], IMPORT_DLQ))
      .toEqual({ acknowledged: 1, retried: 0 });
    const completed = (await callTool("get_import_status", { importId: large.structuredContent?.importId })).structuredContent;
    expect(completed).toMatchObject({ total: 500, done: 0, failed: 50, pending: 450, finished: false, failureSummary: [{ reason: "delivery_exhausted", count: 50 }], nextFailedOffset: 10 });
    expect(completed?.failedRows).toHaveLength(10);
    expect((completed?.failedRows as Array<{ reason: string }>).every((row) => row.reason === "delivery_exhausted")).toBe(true);
    const nextFailures = (await callTool("get_import_status", { importId: large.structuredContent?.importId, offset: 10, limit: 5 })).structuredContent;
    expect((nextFailures?.failedRows as Array<{ rowNo: number }>).map((row) => row.rowNo)).toEqual([11, 12, 13, 14, 15]);
    expect(nextFailures?.nextFailedOffset).toBe(15);
    const exhausted = await forTenant(context, async (client) => (await client.query<{ exhausted_deliveries: number; pending: string }>(
      `SELECT c.exhausted_deliveries,(SELECT count(*) FROM sales.order_import_rows r WHERE r.org_id=c.org_id AND r.import_id=c.import_id AND r.chunk_no=c.chunk_no AND r.status='pending') AS pending
      FROM sales.order_import_chunks c WHERE c.org_id=$1 AND c.import_id=$2 AND c.chunk_no=0`, [orgId, large.structuredContent?.importId])).rows[0]);
    expect(exhausted).toMatchObject({ exhausted_deliveries: 1, pending: "0" });
    stage("large import finished");
  } finally {
    stage("cleanup started");
    role = "admin"; failSend = false; demoteAfter = null; removeAfter = null;
    try {
      await withPostgres(ownerUrl, () => {}, async (client) => {
        await client.query("BEGIN");
        try {
          // Why: Cleanup runs after a long Neon-heavy test; the normal 10s tenant timeout can expire here.
          // Does: Uses a longer timeout for best-effort cleanup of this unique test org.
          await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
          await client.query("SELECT set_config('statement_timeout', '120000ms', true)");
          await client.query("DROP TRIGGER IF EXISTS order_import_test_fail ON sales.orders");
          await client.query("DROP FUNCTION IF EXISTS sales.order_import_test_fail()");
          for (const table of ["sales.order_items", "sales.orders", "sales.order_import_rows", "sales.order_import_chunks", "sales.order_imports", "sales.products", "sales.categories", "sales.customers", "sales.company_billing"]) {
            await client.query(`DELETE FROM ${table} WHERE org_id=$1`, [orgId]);
          }
          await client.query("COMMIT");
        } catch (error) {
          await client.query("ROLLBACK").catch(() => {});
          throw error;
        }
      });
    } catch {
      // Cleanup is best-effort: the orgId is unique to this run, so leftover rows do not affect later runs.
      console.warn("order_import_test_cleanup_failed", { orgId, category: "cleanup_failed" });
    }
  }
}, 450_000);
