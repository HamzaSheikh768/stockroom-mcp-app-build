import { env } from "cloudflare:workers";
import { expect, inject, it } from "vitest";
import { forTenant } from "../src/postgres";
import { consumeImportBatch, IMPORT_QUEUE, type ImportMessage } from "../src/order-import";
import { SalesReportWorkflow } from "../src/sales-report";
import { applySsoMigrations } from "./sso/apply-migrations";

const ownerUrl = inject("postgresTestOwnerUrl");
const connectorUrl = inject("postgresConnectorUrl");

it("stops a queued report and import at their next runtime check after plan cancellation", async () => {
  await applySsoMigrations(env.AUTH_DB);
  const orgId = `billing-job-${crypto.randomUUID()}`;
  const userId = `billing-user-${crypto.randomUUID()}`;
  const runId = crypto.randomUUID();
  const importId = crypto.randomUUID();
  const requestId = crypto.randomUUID();
  const now = new Date().toISOString();
  const scoped = { orgId, connectionString: connectorUrl, onError: () => {} };
  await env.AUTH_DB.prepare('INSERT INTO "user" (id,name,email,emailVerified,createdAt,updatedAt) VALUES (?1,?2,?3,1,?4,?4)')
    .bind(userId, "Billing job test", `${userId}@example.test`, now).run();
  await env.AUTH_DB.prepare("INSERT INTO organization (id,name,slug,createdAt) VALUES (?1,?2,?3,?4)")
    .bind(orgId, orgId, orgId, now).run();
  await env.AUTH_DB.prepare("INSERT INTO member (id,organizationId,userId,role,createdAt) VALUES (?1,?2,?3,'admin',?4)")
    .bind(crypto.randomUUID(), orgId, userId, now).run();
  try {
    await forTenant(scoped, async (client) => {
      await client.query(`INSERT INTO sales.company_billing (org_id,plan,subscription_status)
        VALUES ($1,'pro','active')`, [orgId]);
      await client.query(`INSERT INTO sales.reports
        (org_id,run_id,starter_user_id,idempotency_key,report_year,status,current_stage)
        VALUES ($1,$2,$3,'queued-report',2026,'queued','queued')`, [orgId, runId, userId]);
      await client.query(`INSERT INTO sales.order_imports
        (org_id,import_id,user_id,request_id,idempotency_key,content_hash,row_count)
        VALUES ($1,$2,$3,$4,'queued-import','test-hash',1)`, [orgId, importId, userId, requestId]);
      await client.query("INSERT INTO sales.order_import_chunks (org_id,import_id,chunk_no) VALUES ($1,$2,0)", [orgId, importId]);
      await client.query(`INSERT INTO sales.order_import_rows (org_id,import_id,row_no,chunk_no,raw_values)
        VALUES ($1,$2,1,0,$3::jsonb)`, [orgId, importId,
        JSON.stringify(["customer-1", "product-1", "2", "17.25", "2026-01-01T00:00:00Z"])]);
    });
    // Both jobs were queued while Pro. Stripe's signed cancellation has now
    // changed the tenant plan before either background worker runs.
    await forTenant(scoped, (client) => client.query(`UPDATE sales.company_billing
      SET plan='free',subscription_status='canceled' WHERE org_id=$1`, [orgId]));

    const ranSteps: string[] = [];
    const step = { do: async (name: string) => { ranSteps.push(name); throw new Error("Report work must not start"); } };
    await expect(SalesReportWorkflow.prototype.run.call({} as SalesReportWorkflow,
      { payload: { orgId, userId, requestId, runId, year: 2026 } } as never, step as never))
      .rejects.toThrow("no longer a member");
    expect(ranSteps).toEqual([]);

    let acknowledged = 0;
    let retried = 0;
    const message: ImportMessage = { version: 1, importId, chunkNo: 0, envelope: { orgId, userId, requestId } };
    await consumeImportBatch({ queue: IMPORT_QUEUE, messages: [{ body: message,
      ack() { acknowledged++; }, retry() { retried++; } }] } as never,
    { AUTH_DB: env.AUTH_DB, HYPERDRIVE: { connectionString: connectorUrl }, DATABASE_MODE: "development",
      SETTINGS_KV: env.SETTINGS_KV, ORDER_IMPORT_QUEUE: env.ORDER_IMPORT_QUEUE } as never);
    expect({ acknowledged, retried }).toEqual({ acknowledged: 1, retried: 0 });
    const result = await forTenant(scoped, async (client) => {
      const row = await client.query<{ status: string; reason: string }>(
        "SELECT status,reason FROM sales.order_import_rows WHERE org_id=$1 AND import_id=$2", [orgId, importId]);
      const orders = await client.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM sales.orders WHERE org_id=$1 AND order_id LIKE $2", [orgId, `import:${importId}:%`]);
      const report = await client.query<{ status: string; prepared_at: string | null }>(
        "SELECT status,prepared_at FROM sales.reports WHERE org_id=$1 AND run_id=$2", [orgId, runId]);
      return { row: row.rows[0], orders: Number(orders.rows[0]?.count), report: report.rows[0] };
    });
    expect(result).toMatchObject({ row: { status: "failed", reason: "plan_inactive" },
      orders: 0, report: { status: "queued", prepared_at: null } });
  } finally {
    await forTenant({ ...scoped, connectionString: ownerUrl }, async (client) => {
      await client.query("DELETE FROM sales.order_import_rows WHERE org_id=$1 AND import_id=$2", [orgId, importId]);
      await client.query("DELETE FROM sales.order_import_chunks WHERE org_id=$1 AND import_id=$2", [orgId, importId]);
      await client.query("DELETE FROM sales.order_imports WHERE org_id=$1 AND import_id=$2", [orgId, importId]);
      await client.query("DELETE FROM sales.reports WHERE org_id=$1 AND run_id=$2", [orgId, runId]);
      await client.query("DELETE FROM sales.company_billing WHERE org_id=$1", [orgId]);
    });
    await env.AUTH_DB.prepare("DELETE FROM member WHERE organizationId=?1").bind(orgId).run();
    await env.AUTH_DB.prepare("DELETE FROM organization WHERE id=?1").bind(orgId).run();
    await env.AUTH_DB.prepare('DELETE FROM "user" WHERE id=?1').bind(userId).run();
  }
}, 120_000);
