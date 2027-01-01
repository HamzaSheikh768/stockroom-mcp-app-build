import { Client, type QueryResult, type QueryResultRow } from "pg";
import { pseudonym, withSpan } from "./observability.ts";

const tenantStatementTimeout = "10000ms";

export type TenantContext = {
  connectionString: string;
  orgId: string;
  onError: (error: unknown) => void;
  viaHyperdrive?: boolean;
};

export type TenantQueryValue = string | number | boolean | null | string[] | number[];

function postgresClient(connectionString: string, viaHyperdrive = false) {
  const url = new URL(connectionString);
  if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new Error("Invalid database URL protocol.");
  if (!viaHyperdrive && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    // Override URL parameters that pg would otherwise use instead of verified TLS.
    for (const parameter of ["ssl", "sslrootcert", "sslcert", "sslkey", "sslmode", "uselibpqcompat"]) {
      url.searchParams.delete(parameter);
    }
    url.searchParams.set("sslmode", "verify-full");
  }
  return new Client({ connectionString: viaHyperdrive ? connectionString : url.href,
    connectionTimeoutMillis: viaHyperdrive ? 10_000 : 30_000 });
}

export function databaseErrorCategory(error: unknown) {
  if (typeof error !== "object" || error === null || !("code" in error)) return "unavailable";
  if (error.code === "57014") return "timeout";
  if (error.code === "28P01" || error.code === "28000") return "authentication";
  return "unavailable";
}

export function safeErrorDetail(error: unknown) {
  // Database exception text can contain SQL parameters, connection URLs or customer data.
  const code = typeof error === "object" && error !== null && "code" in error ? error.code : null;
  if (code === "57014") return "statement_timeout";
  if (code === "28P01" || code === "28000") return "database_authentication_failed";
  if (typeof code === "string" && code.startsWith("08")) return "database_connection_failed";
  return "database_operation_failed";
}

export async function withPostgres<T>(
  connectionString: string,
  onError: (error: unknown) => void,
  work: (client: Client) => Promise<T>,
  viaHyperdrive = false,
): Promise<T> {
  return withSpan("db.postgres", { "db.system": "postgresql", "db.hyperdrive": viaHyperdrive }, async () => {
    const client = postgresClient(connectionString, viaHyperdrive);
    client.on("error", onError);
    try {
      await client.connect();
      return await work(client);
    } finally {
      await client.end().catch(onError);
    }
  });
}

/** The only pre-tenant Stripe lookup returns an org ID through a restricted SQL function. */
export async function lookupStripeCompany(connectionString: string, kind: "checkout" | "subscription",
  recordId: string, viaHyperdrive: boolean): Promise<string | null> {
  const functionName = kind === "checkout" ? "lookup_checkout_company" : "lookup_subscription_company";
  return withPostgres(connectionString, () => {}, async (client) => {
    const row = await client.query<{ org_id: string | null }>(`SELECT sales.${functionName}($1) AS org_id`, [recordId]);
    return row.rows[0]?.org_id ?? null;
  }, viaHyperdrive);
}

export function hasTenantPredicate(sql: string) {
  const normalized = sql.replace(/\s+/g, " ").trim();
  const whereClause = normalized.match(/\bwhere\b([\s\S]*)/i)?.[1]
    ?.split(/\b(?:group\s+by|order\s+by|having|limit|returning)\b/i)[0];
  if (whereClause && /(?:\b\w+\.)?\borg_id\b\s*=\s*\$1\b/i.test(whereClause)) return true;
  if (/^insert\s+into\s+sales\.customers\s*\(\s*org_id\b/i.test(normalized)) return true;
  if (/^insert\s+into\s+sales\.(?:categories|products)\s*\(\s*org_id\b/i.test(normalized)) return true;
  if (/^insert\s+into\s+sales\.orders\s*\(\s*org_id\b/i.test(normalized)) return true;
  if (/^insert\s+into\s+sales\.policy_documents\s*\(\s*org_id\b[^)]*\)\s*values\s*\(\s*\$1\s*,/i.test(normalized)) return true;
  if (/^insert\s+into\s+sales\.policy_passages\s*\(\s*org_id\b[^)]*\)\s*select\s+\$1\s*,/i.test(normalized)) return true;
  if (/^insert\s+into\s+sales\.order_integrity\s*\(\s*org_id\b/i.test(normalized)) return true;
  // Event outbox rows are company-owned; allow inserts only when org_id is the first bound column.
  if (/^insert\s+into\s+sales\.event_outbox\s*\(\s*org_id\b/i.test(normalized)) return true;
  // Report rows are company-owned; allow their inserts only when org_id is the first bound column.
  if (/^insert\s+into\s+sales\.(?:reports|report_page_totals)\s*\(\s*org_id\b/i.test(normalized)) return true;
  // Task ledger rows are org_id-scoped.
  if (/^insert\s+into\s+sales\.report_tasks\s*\(\s*org_id\b/i.test(normalized)) return true;
  // Input request rows are org_id-scoped.
  if (/^insert\s+into\s+sales\.report_input_requests\s*\(\s*org_id\b/i.test(normalized)) return true;
  // Report preparation replaces one tenant's page rows transactionally.
  if (/^delete\s+from\s+sales\.report_page_totals\s+where\s+org_id\s*=\s*\$1\b/i.test(normalized)) return true;
  if (/^insert\s+into\s+sales\.order_items\b[\s\S]*?select\s+\$1[\s\S]*?join\s+sales\.products\s+\w+\s+on\s+\w+\.org_id\s*=\s*\$1/i.test(normalized)) return true;
  if (/^delete\s+from\s+sales\.order_integrity\s+where\s+org_id\s*=\s*\$1\b/i.test(normalized)) return true;
  if (/^select\b[\s\S]*\bfrom\s+sales\.order_integrity\b[\s\S]*\bwhere\b[\s\S]*\borg_id\s*=\s*\$1\b/i.test(normalized)) return true;
  return false;
}

export async function tenantQuery<T extends QueryResultRow = QueryResultRow>(
  ctx: TenantContext,
  client: Client,
  sql: string,
  values: TenantQueryValue[],
): Promise<QueryResult<T>> {
  if (values[0] !== ctx.orgId || !hasTenantPredicate(sql)) {
    throw new Error("Business SQL must bind the selected company and include an org_id predicate.");
  }
  return client.query<T>(sql, values);
}

type TenantTransactionMode = "default" | "report_snapshot";

async function runTenantTransaction<T>(ctx: TenantContext, mode: TenantTransactionMode, work: (client: Client) => Promise<T>): Promise<T> {
  const reportSnapshot = mode === "report_snapshot";
  return withSpan(reportSnapshot ? "db.report_transaction" : "db.transaction", {
    "db.system": "postgresql",
    "tenant": pseudonym(ctx.orgId),
    "db.hyperdrive": ctx.viaHyperdrive === true,
  }, () => withPostgres(ctx.connectionString, ctx.onError, async (client) => {
    await client.query(reportSnapshot ? "BEGIN ISOLATION LEVEL REPEATABLE READ" : "BEGIN");
    try {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [ctx.orgId]);
      await client.query("SELECT set_config('statement_timeout', $1, true)", [reportSnapshot ? "120000ms" : tenantStatementTimeout]);
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(ctx.onError);
      throw error;
    }
  }, ctx.viaHyperdrive));
}

export function forTenant<T>(ctx: TenantContext, work: (client: Client) => Promise<T>): Promise<T> {
  return runTenantTransaction(ctx, "default", work);
}

/** Keep all reads in a long report snapshot consistent while the report is prepared. */
export function forTenantReportSnapshot<T>(ctx: TenantContext, work: (client: Client) => Promise<T>): Promise<T> {
  return runTenantTransaction(ctx, "report_snapshot", work);
}
