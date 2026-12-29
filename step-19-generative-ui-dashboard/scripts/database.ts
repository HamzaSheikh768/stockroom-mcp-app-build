import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, URL } from "node:url";
import type { Client } from "pg";
import { z } from "zod";

const migrationsDir = fileURLToPath(new URL("../db/migrations/", import.meta.url));
const demoOrg = "stockroom-demo";
const migrationLock = 1505062026;

export class DbCommandError extends Error {}

export function databaseTarget(input: string) {
  try {
    const url = new URL(input);
    if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname || url.pathname.length <= 1) throw new Error();
    const hostname = url.hostname.toLowerCase();
    const database = decodeURIComponent(url.pathname.slice(1));
    return { hostname, database, port: url.port || "5432", pooled: hostname.split(".")[0]?.endsWith("-pooler") ?? false };
  } catch {
    throw new DbCommandError("Expected a PostgreSQL URL that includes an endpoint and database.");
  }
}

export function requireDirectUrl(value: string) {
  if (databaseTarget(value).pooled) throw new DbCommandError("Use the direct PostgreSQL URL with Neon connection pooling turned off.");
  return value;
}

async function transaction<T>(client: Client, rollback: boolean, work: () => Promise<T>): Promise<T> {
  await client.query("BEGIN");
  try {
    const result = await work();
    await client.query(rollback ? "ROLLBACK" : "COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

async function setTenantContext(client: Client, orgId: string) {
  await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
}

// Why: A killed or concurrent test run can leave the advisory lock held for a short while.
// Does: Waits for the lock instead of failing a valid migration run on a stale holder.
async function acquireMigrationLock(client: Client): Promise<void> {
  for (let attempt = 0; attempt < 15; attempt++) {
    const { rows: [lock] } = await client.query<{ acquired: boolean }>("SELECT pg_try_advisory_lock($1) AS acquired", [migrationLock]);
    if (lock?.acquired) return;
    if (attempt < 14) await new Promise<void>((resolve) => setTimeout(resolve, 2000));
  }
  throw new DbCommandError("Another migration run holds the lock. Retry after it finishes.");
}

export async function migrate(client: Client, directory = migrationsDir) {
  const filenames = (await readdir(directory)).filter((name) => name.endsWith(".sql")).sort();
  const numbers = filenames.map((name) => /^([0-9]{3})_[a-z0-9_]+\.sql$/.exec(name)?.[1]);
  if (!filenames.length || numbers.includes(undefined) || new Set(numbers).size !== numbers.length) {
    throw new DbCommandError("Expected SQL migration files with unique three-digit prefixes.");
  }
  const migrations = await Promise.all(filenames.map(async (filename) => {
    const sql = (await readFile(join(directory, filename), "utf8")).replace(/\r\n/g, "\n");
    return { filename, sql, checksum: createHash("sha256").update(sql).digest("hex") };
  }));
  await acquireMigrationLock(client);
  try {
    const result = await client.query("SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = $1 AND rolcanlogin", ["stockroom_reader"]);
    if (!result.rowCount) throw new DbCommandError("Provision the stockroom_reader login and role defaults on this branch before running migrations.");
    await transaction(client, false, async () => {
      await client.query("CREATE SCHEMA IF NOT EXISTS step05_migrations");
      await client.query(`CREATE TABLE IF NOT EXISTS step05_migrations.applied (
        filename text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
      )`);
    });
    const applied = await client.query<{ filename: string; checksum: string }>("SELECT filename, checksum FROM step05_migrations.applied");
    const known = new Map(migrations.map(({ filename, checksum }) => [filename, checksum]));
    for (const { filename, checksum } of applied.rows) {
      if (known.get(filename) !== checksum) throw new DbCommandError(`Applied migration changed or is missing: ${filename}`);
    }
    const history = new Set(applied.rows.map(({ filename }) => filename));
    const lastApplied = applied.rows.map(({ filename }) => filename).sort().at(-1);
    if (lastApplied && migrations.some(({ filename }) => filename < lastApplied && !history.has(filename))) {
      throw new DbCommandError("An unapplied migration predates the last applied file. Add new migrations at the end.");
    }
    const added: string[] = [];
    for (const { filename, sql, checksum } of migrations) {
      if (history.has(filename)) continue;
      try {
        await transaction(client, false, async () => {
          // Tenant-aware data migrations run with a transaction-local company context.
          // A migration touching another company's rows must set that tenant explicitly.
          await setTenantContext(client, demoOrg);
          await client.query(sql);
          await client.query("INSERT INTO step05_migrations.applied (filename, checksum) VALUES ($1, $2)", [filename, checksum]);
        });
      } catch (error) {
        const code = typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
          && /^[A-Z0-9]{5}$/.test(error.code) ? ` (Postgres code ${error.code})` : "";
        const detail = error instanceof Error ? ` ${error.message}` : "";
        throw new DbCommandError(`Migration ${filename} failed${code}.${detail} The runner stopped.`);
      }
      added.push(filename);
    }
    return added;
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [migrationLock]);
  }
}

const seedTables = [
  { table: "staging.flat_sales", columns: "source_row_id, order_id, sold_at, customer_id, customer_name, customer_email, customer_city, product_ids, product_names, category_names, quantities, unit_prices", key: "source_row_id" },
  { table: "sales.customers", columns: "customer_id, name, email, city", key: "customer_id" },
  { table: "sales.categories", columns: "category_id, name", key: "category_id" },
  { table: "sales.products", columns: "product_id, category_id, name, catalog_price", key: "product_id" },
  { table: "sales.orders", columns: "order_id, customer_id, sold_at", key: "order_id" },
  { table: "sales.order_items", columns: "source_row_id, item_no, order_id, product_id, quantity, unit_price", key: "source_row_id, item_no" },
] as const;

export function companyId(input: unknown) {
  const result = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).safeParse(input);
  if (!result.success || result.data === demoOrg) throw new DbCommandError("Pass the learner's D1 company ID with --company-id.");
  return result.data;
}

export async function seed(client: Client, orgId: string) {
  companyId(orgId);
  return transaction(client, false, async () => {
    await setTenantContext(client, demoOrg);
    const templateRows = new Map<typeof seedTables[number], Record<string, unknown>[]>();
    for (const definition of seedTables) {
      const result = await client.query(`SELECT ${definition.columns} FROM ${definition.table}
        WHERE org_id = $1 ORDER BY ${definition.key}`, [demoOrg]);
      templateRows.set(definition, result.rows);
    }
    if (!templateRows.get(seedTables[0])?.length) {
      throw new DbCommandError("Synthetic template data is missing. Check this branch's migrations.");
    }

    const counts: Record<string, number> = {};
    await setTenantContext(client, orgId);
    for (const definition of seedTables) {
      const { table, columns, key } = definition;
      const columnNames = columns.split(",").map((column) => column.trim());
      const rows = templateRows.get(definition) ?? [];
      const values: unknown[] = [];
      const valueGroups = rows.map((row) => {
        const rowValues = [orgId, ...columnNames.map((column) => row[column])];
        const first = values.length + 1;
        values.push(...rowValues);
        return `(${rowValues.map((_, index) => `$${first + index}`).join(",")})`;
      });
      const result = valueGroups.length
        ? await client.query(`INSERT INTO ${table} (org_id, ${columns}) VALUES ${valueGroups.join(",")}
            ON CONFLICT (org_id, ${key}) DO NOTHING`, values)
        : { rowCount: 0 };
      counts[table] = result.rowCount ?? 0;
    }
    return counts;
  });
}

export function ensureDevTarget(directUrl: string, devTarget: string | undefined, allowNonDev: boolean) {
  if (allowNonDev) return;
  if (devTarget) {
    const actual = databaseTarget(directUrl);
    const expected = databaseTarget(devTarget);
    if (!expected.pooled && actual.hostname === expected.hostname && actual.port === expected.port && actual.database === expected.database) return;
  }
  throw new DbCommandError("Anomaly demo requires the configured dev target in DEV_DATABASE_TARGET or an explicit --allow-non-dev override.");
}

export async function demoAnomalies(client: Client) {
  return transaction(client, true, async () => {
    await setTenantContext(client, demoOrg);
    await client.query(`UPDATE staging.flat_sales SET customer_city = 'New City'
      WHERE org_id = $1 AND source_row_id = 'row-1-1'`, [demoOrg]);
    const update = await client.query(`SELECT array_agg(DISTINCT customer_city ORDER BY customer_city) AS cities
      FROM staging.flat_sales WHERE org_id = $1 AND customer_id = 'customer-1'`, [demoOrg]);

    await client.query("SAVEPOINT before_incomplete_insert");
    let insertBlocked = false;
    try {
      await client.query(`INSERT INTO staging.flat_sales (org_id, source_row_id, product_ids, product_names)
        VALUES ($1, 'demo-new-product', 'P9', 'New Product')`, [demoOrg]);
    } catch (error) {
      if (typeof error !== "object" || error === null || !("code" in error) || error.code !== "23502") throw error;
      insertBlocked = true;
    } finally {
      await client.query("ROLLBACK TO SAVEPOINT before_incomplete_insert");
    }

    const deleted = await client.query(`DELETE FROM staging.flat_sales
      WHERE org_id = $1 AND customer_id = 'customer-2'`, [demoOrg]);
    const remaining = await client.query<{ remaining: string }>(`SELECT count(*)::text AS remaining
      FROM staging.flat_sales WHERE org_id = $1 AND customer_id = 'customer-2'`, [demoOrg]);
    return {
      update: { citiesForOneCustomer: update.rows[0]?.cities },
      insert: { standaloneProductRejected: insertBlocked },
      delete: { salesDeleted: deleted.rowCount, customerRowsRemaining: remaining.rows[0]?.remaining },
    };
  });
}

