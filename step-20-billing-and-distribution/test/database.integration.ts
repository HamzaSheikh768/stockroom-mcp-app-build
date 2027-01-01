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

const { ownerUrl, connectorUrl } = testConnections();
const onError = () => {};
const migrationFiles = [
  "001_flat_sales.sql",
  "002_first_normal_form.sql",
  "003_second_normal_form.sql",
  "004_third_normal_form.sql",
  "005_reader_grants.sql",
  "006_tenant_rls_and_connector.sql",
  "007_rls_privilege_hardening.sql",
  "008_create_customer_tool.sql",
  "009_company_settings.sql",
  "010_create_product_tool.sql",
  "011_semantic_search.sql",
  "012_policy_document_writes.sql",
  "013_packing_tape_description.sql",
  "014_retrieval_hnsw.sql",
  "015_order_integrity.sql",
  "016_order_integrity_grants.sql",
  "017_order_integrity_lock_grant.sql",
  "018_company_playbook.sql",
  "019_company_settings_grants.sql",
  "020_order_imports.sql",
  "021_order_import_lock_grant.sql",
  // Why: Step 20 adds the report tables and the paged order snapshot after imports.
  // Kyun: Step 20 imports ke baad report tables aur paged order snapshot add karta hai.
  // Does: Keeps the test's expected migration ledger aligned with files 022 and 023.
  // Kya karta hai: Test ki expected migration ledger ko files 022 aur 023 se milata hai.
  // If removed: A successful migration run fails this test on a stale file list.
  // Agar hata dein: Sahi migrations bhi purani file list ki wajah se test fail karengi.
  "022_sales_reports.sql",
  "023_report_order_snapshot.sql",
  "024_tasks.sql",
  "025_events.sql",
  "026_event_outbox_sequence_grant.sql",
  "027_billing.sql",
  "028_checkout_sessions.sql",
  "029_stripe_event_ledger.sql",
];

async function companyAInsertOfCompanyBOrderIsBlocked() {
  return withPostgres(connectorUrl, onError, async (connector) => {
    await connector.query("BEGIN");
    try {
      await connector.query("SELECT set_config('app.tenant_id',$1,true)", ["test-company-a"]);
      await connector.query(`INSERT INTO sales.orders (org_id,order_id,customer_id,sold_at)
        VALUES ('test-company-b','planted-with-check-order','tenant-b-only-customer','2026-01-01T00:00Z')`);
      await connector.query("ROLLBACK");
      return false;
    } catch (error) {
      await connector.query("ROLLBACK").catch(() => undefined);
      if (typeof error === "object" && error !== null && "code" in error && error.code === "42501") return true;
      throw error;
    }
  });
}

async function assertRlsDataMatrixBlocksCrossTenantInsert() {
  if (!await companyAInsertOfCompanyBOrderIsBlocked()) {
    throw new Error("RLS data matrix caught a cross-company order insert.");
  }
}

it("migrates a fresh test database, verifies privileges, and prepares two tenant fixtures", async () => {
  await withPostgres(ownerUrl, onError, async (owner) => {
    const existing = await owner.query("SELECT 1 FROM pg_namespace WHERE nspname IN ('sales', 'staging', 'step05_migrations')");
    const initialized = (existing.rowCount ?? 0) > 0;
    let pendingMigrations = migrationFiles;
    if (initialized) {
      const ledger = await owner.query("SELECT to_regclass('step05_migrations.applied') AS table_name");
      if (!ledger.rows[0]?.table_name) {
        throw new Error("The initialized test database has no migration ledger; it was left unchanged.");
      }
      const prior = await owner.query("SELECT filename FROM step05_migrations.applied ORDER BY filename");
      const priorFiles = prior.rows.map(({ filename }) => filename as string);
      if (priorFiles.some((filename, index) => filename !== migrationFiles[index])) {
        throw new Error("The initialized test database has an unexpected migration ledger; it was left unchanged.");
      }
      pendingMigrations = migrationFiles.filter((filename) => !priorFiles.includes(filename));
    }
    const applied = await migrate(owner);
    expect(applied).toEqual(pendingMigrations);
    expect(await migrate(owner)).toEqual([]);
    const recorded = await owner.query("SELECT filename FROM step05_migrations.applied ORDER BY filename");
    expect(recorded.rows.map(({ filename }) => filename)).toEqual(migrationFiles);
    // A prior run may have been interrupted during the deliberate policy-tampering
    // probe below. Restore both read and write isolation before asserting RLS state.
    await owner.query("ALTER POLICY tenant_isolation ON sales.orders USING (org_id = current_setting('app.tenant_id', true)) WITH CHECK (org_id = current_setting('app.tenant_id', true))");

    const directory = await mkdtemp(join(tmpdir(), "stockroom-migrations-"));
    try {
      await cp(fileURLToPath(new URL("../db/migrations/", import.meta.url).href), directory, { recursive: true });
      // Why: A failure probe must come after all real migrations and use a unique number.
      // Kyun: Failure probe sab asli migrations ke baad aur unique number par honi chahiye.
      // Does: Makes migration 030 fail deliberately, then verifies its transaction rolls back.
      // Kya karta hai: Migration 030 ko jaan boojh kar fail karta aur rollback check karta hai.
      // If removed: The probe collides with a real migration and tests the wrong failure.
      // Agar hata dein: Probe asli migration se takrayegi aur ghalat failure test hoga.
      await writeFile(join(directory, "030_failure_probe.sql"), "CREATE TABLE sales.failure_probe (id int); SELECT 1/0;");
      await expect(migrate(owner, directory)).rejects.toThrow(/030_failure_probe/);
      expect((await owner.query("SELECT to_regclass('sales.failure_probe') AS probe")).rows[0]?.probe).toBeNull();
      expect((await owner.query("SELECT count(*)::int AS count FROM step05_migrations.applied")).rows[0]?.count).toBe(migrationFiles.length);
      await expect(migrate(owner)).resolves.toEqual([]);
    } finally {
      await rm(directory, { recursive: true });
    }

    // Why: A failed earlier run can leave migrations applied before fixture objects are created.
    // Kyun: Pehla failed run migrations laga sakta hai magar fixture objects nahi bana pata.
    // Does: Uses the final fixture table as the completion marker, independently of schema setup.
    // Kya karta hai: Schema se alag, aakhri fixture table ko completion marker manta hai.
    // If removed: A rerun skips missing fixtures and fails its object-existence check.
    // Agar hata dein: Rerun missing fixtures skip karke object check par fail hota hai.
    const fixtureMarker = await owner.query("SELECT to_regclass('staging.future_grant_probe') AS table_name");
    if (!fixtureMarker.rows[0]?.table_name) {
      const written = await seed(owner, "test-company-a");
      // Why: Seeding is idempotent, so a resumed run may insert zero or all template rows.
      // Kyun: Seed idempotent hai, is liye resumed run zero ya tamam template rows likh sakta hai.
      // Does: Accepts either complete outcome while the second seed still proves no duplicates.
      // Kya karta hai: Dono complete outcomes qabool karta hai aur doosra seed duplicates check karta hai.
      // If removed: A partially completed earlier run can fail before fixture recovery.
      // Agar hata dein: Pehle partially complete run ki wajah se fixture recovery se pehle failure hoga.
      expect([0, 48]).toContain(written["sales.orders"]);
      expect([0, 60]).toContain(written["sales.order_items"]);
      expect(Object.values(await seed(owner, "test-company-a")).every((count) => count === 0)).toBe(true);
      await seed(owner, "test-company-b");
      await owner.query("BEGIN");
      await owner.query("SELECT set_config('app.tenant_id',$1,true)", ["test-company-b"]);
      await owner.query("UPDATE sales.order_items SET unit_price = 1.00 WHERE org_id = 'test-company-b'");
      await owner.query("DELETE FROM staging.flat_sales WHERE org_id = 'test-company-b' AND customer_city = 'Lahore'");
      await owner.query("COMMIT");

    // Why: A rerun may resume after company B's fixture transaction already committed.
    // Kyun: Rerun company B ke fixture transaction commit hone ke baad resume ho sakta hai.
    // Does: Keeps each fixture insert repeatable without duplicating company-owned rows.
    // Kya karta hai: Har fixture insert dobara safe rakhta hai aur company rows duplicate nahi karta.
    // If removed: A partial previous run could fail on a unique-key conflict.
    // Agar hata dein: Pehle partial run ki wajah se unique-key conflict aa sakta hai.
    // Owner-only fixture for proving that the connector cannot borrow another company's IDs.
      await owner.query("BEGIN");
      await owner.query("SELECT set_config('app.tenant_id',$1,true)", ["test-company-b"]);
      await owner.query(`INSERT INTO sales.customers (org_id, customer_id, name, email, city)
      VALUES ('test-company-b', 'tenant-b-only-customer', 'Tenant B Fixture', 'tenant-b-only@example.test', 'Fixture City') ON CONFLICT DO NOTHING;
      INSERT INTO sales.categories (org_id, category_id, name)
      VALUES ('test-company-b', 'tenant-b-only-category', 'Tenant B Fixture') ON CONFLICT DO NOTHING;
      INSERT INTO sales.products (org_id, product_id, category_id, name, catalog_price)
      VALUES ('test-company-b', 'tenant-b-only-product', 'tenant-b-only-category', 'Tenant B Product', 7.77) ON CONFLICT DO NOTHING;
      INSERT INTO sales.orders (org_id, order_id, customer_id, sold_at)
      VALUES ('test-company-b', 'tenant-b-only-order', 'tenant-b-only-customer', '2026-01-15T00:00:00Z') ON CONFLICT DO NOTHING;
      INSERT INTO sales.order_items (org_id, source_row_id, item_no, order_id, product_id, quantity, unit_price)
      VALUES ('test-company-b', 'tenant-b-only-line', 1, 'tenant-b-only-order', 'tenant-b-only-product', 1, 7.77) ON CONFLICT DO NOTHING;
      INSERT INTO staging.flat_sales (org_id, source_row_id, order_id, sold_at, customer_id, customer_name,
        customer_email, customer_city, product_ids, product_names, category_names, quantities, unit_prices)
      VALUES ('test-company-b', 'tenant-b-only-row', 'tenant-b-only-order', '2026-01-15T00:00:00Z',
        'tenant-b-only-customer', 'Tenant B Fixture', 'tenant-b-only@example.test', 'Fixture City',
        'tenant-b-only-product', 'Tenant B Product', 'Tenant B Fixture', '1', '7.77') ON CONFLICT DO NOTHING`);
    await owner.query(`CREATE OR REPLACE VIEW sales.unsafe_probe_view AS SELECT org_id, order_id FROM sales.orders;
      CREATE MATERIALIZED VIEW IF NOT EXISTS sales.probe_materialized AS SELECT org_id, order_id FROM sales.orders;
      CREATE OR REPLACE FUNCTION sales.security_definer_probe() RETURNS integer LANGUAGE sql SECURITY DEFINER AS 'SELECT 1'`);
      await owner.query("COMMIT");

      await owner.query("BEGIN");
      await owner.query("SELECT set_config('app.tenant_id',$1,true)", ["test-company-c"]);
      await owner.query(`INSERT INTO sales.customers VALUES ('test-company-c', 'c1', 'Fixture', 'test@example.test', 'Fixture City') ON CONFLICT DO NOTHING;
      INSERT INTO sales.orders
      SELECT 'test-company-c', lpad(n::text, 3, '0'), 'c1', '2026-02-01T00:00:00Z'
      FROM generate_series(1, 55) n ON CONFLICT DO NOTHING;
      INSERT INTO sales.orders VALUES ('test-company-c', 'boundary', 'c1', '2026-01-31T23:59:59Z') ON CONFLICT DO NOTHING;
      INSERT INTO sales.categories VALUES ('test-company-c', 'category', 'Category') ON CONFLICT DO NOTHING;
      INSERT INTO sales.products VALUES
        ('test-company-c', 'p1', 'category', 'Product 1', 2.00),
        ('test-company-c', 'p2', 'category', 'Product 2', 2.00) ON CONFLICT DO NOTHING;
      INSERT INTO sales.order_items VALUES
        ('test-company-c', 'a', 1, 'boundary', 'p1', 1, 2.00),
        ('test-company-c', 'b', 1, '055', 'p2', 1, 2.00) ON CONFLICT DO NOTHING;
      CREATE TABLE IF NOT EXISTS sales.future_grant_probe (id int);
      CREATE TABLE IF NOT EXISTS staging.future_grant_probe (id int)`);
      await owner.query("COMMIT");
    } else {
      const objects = await owner.query(`SELECT
        to_regclass('sales.customers') IS NOT NULL AS customers,
        to_regclass('sales.categories') IS NOT NULL AS categories,
        to_regclass('sales.products') IS NOT NULL AS products,
        to_regclass('sales.orders') IS NOT NULL AS orders,
        to_regclass('sales.order_items') IS NOT NULL AS order_items,
        to_regclass('staging.flat_sales') IS NOT NULL AS flat_sales,
        to_regclass('sales.unsafe_probe_view') IS NOT NULL AS probe_view,
        to_regclass('sales.probe_materialized') IS NOT NULL AS probe_materialized,
        to_regprocedure('sales.security_definer_probe()') IS NOT NULL AS probe_function,
        to_regclass('sales.future_grant_probe') IS NOT NULL AS future_sales_table,
        to_regclass('staging.future_grant_probe') IS NOT NULL AS future_staging_table`);
      expect(Object.values(objects.rows[0] ?? {}).every(Boolean)).toBe(true);
      await owner.query("BEGIN");
      await owner.query("SELECT set_config('app.tenant_id',$1,true)", ["test-company-b"]);
      const fixtures = await owner.query(`SELECT
        (SELECT count(*)::int FROM sales.customers WHERE org_id=$1 AND customer_id=$2) AS customer,
        (SELECT count(*)::int FROM sales.categories WHERE org_id=$1 AND category_id=$3) AS category,
        (SELECT count(*)::int FROM sales.products WHERE org_id=$1 AND product_id=$4) AS product,
        (SELECT count(*)::int FROM sales.orders WHERE org_id=$1 AND order_id=$5) AS order_row,
        (SELECT count(*)::int FROM sales.order_items WHERE org_id=$1 AND source_row_id=$6) AS order_item,
        (SELECT count(*)::int FROM staging.flat_sales WHERE org_id=$1 AND source_row_id=$7) AS staging_row`,
      ["test-company-b", "tenant-b-only-customer", "tenant-b-only-category", "tenant-b-only-product",
        "tenant-b-only-order", "tenant-b-only-line", "tenant-b-only-row"]);
      await owner.query("COMMIT");
      expect(fixtures.rows[0]).toEqual({ customer: 1, category: 1, product: 1, order_row: 1, order_item: 1, staging_row: 1 });
    }

    expect(() => ensureDevTarget(ownerUrl, "postgresql://example.test/wrong", false)).toThrow(/--allow-non-dev/);
    expect(() => ensureDevTarget(ownerUrl, undefined, true)).not.toThrow();
    await owner.query("BEGIN");
    await owner.query("SELECT set_config('app.tenant_id',$1,true)", ["stockroom-demo"]);
    const before = await owner.query("SELECT * FROM staging.flat_sales WHERE org_id = 'stockroom-demo' ORDER BY source_row_id");
    await owner.query("COMMIT");
    expect(await demoAnomalies(owner)).toMatchObject({
      update: { citiesForOneCustomer: ["Karachi", "Lahore", "New City"] },
      insert: { standaloneProductRejected: true },
      delete: { salesDeleted: 12, customerRowsRemaining: "0" },
    });
    await owner.query("BEGIN");
    await owner.query("SELECT set_config('app.tenant_id',$1,true)", ["stockroom-demo"]);
    const after = await owner.query("SELECT * FROM staging.flat_sales WHERE org_id = 'stockroom-demo' ORDER BY source_row_id");
    await owner.query("COMMIT");
    expect(after.rows).toEqual(before.rows);
  });

  await withPostgres(connectorUrl, onError, async (connector) => {
    const role = await connector.query(`SELECT current_user AS login_role,
      login.rolsuper AS login_super, login.rolbypassrls AS login_bypass,
      connector.rolsuper AS connector_super, connector.rolbypassrls AS connector_bypass,
      current_setting('default_transaction_read_only') AS readonly,
      pg_has_role('stockroom_reader','stockroom_connector','member') AS reader_member
      FROM pg_roles login CROSS JOIN pg_roles connector
      WHERE login.rolname=current_user AND connector.rolname=current_user`);
    expect(role.rows[0]).toMatchObject({ login_role: "stockroom_connector", login_super: false, login_bypass: false, connector_super: false, connector_bypass: false, readonly: "off", reader_member: true });
    const productPrivileges = await connector.query(`SELECT
      has_table_privilege('stockroom_connector','sales.categories','INSERT') AS category_insert,
      has_table_privilege('stockroom_connector','sales.products','INSERT') AS product_insert,
      has_table_privilege('stockroom_connector','sales.categories','UPDATE') AS category_update,
      has_table_privilege('stockroom_connector','sales.products','DELETE') AS product_delete`);
    expect(productPrivileges.rows[0]).toEqual({ category_insert: true, product_insert: true, category_update: false, product_delete: false });
    const policies = await connector.query(`SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
        p.polroles::text AS roles, pg_get_expr(p.polqual,p.polrelid) AS using_expression,
        pg_get_expr(p.polwithcheck,p.polrelid) AS check_expression
      FROM pg_class c
      JOIN pg_namespace n ON n.oid=c.relnamespace
      JOIN pg_policy p ON p.polrelid=c.oid
      WHERE n.nspname IN ('sales','staging') AND c.relkind='r' AND EXISTS (
        SELECT 1 FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attname='org_id' AND NOT a.attisdropped
      ) ORDER BY n.nspname,c.relname`);
    // Step 20 adds company billing, Checkout sessions and the Stripe event ledger.
    expect(policies.rows).toHaveLength(22);
    for (const policy of policies.rows) {
      expect(policy.relrowsecurity).toBe(true);
      expect(policy.relforcerowsecurity).toBe(true);
      expect(policy.roles).toContain("0");
      expect(policy.using_expression).toContain("app.tenant_id");
      expect(policy.using_expression).toContain("org_id");
      expect(policy.check_expression).toContain("app.tenant_id");
      expect(policy.check_expression).toContain("org_id");
      expect(policy.check_expression).not.toBeNull();
    }
    const settingsOrg = `settings-${crypto.randomUUID()}`;
    await expect(connector.query("SELECT count(*)::int AS count FROM sales.company_settings"))
      .resolves.toMatchObject({ rows: [{ count: 0 }] });
    await connector.query("BEGIN");
    await connector.query("SELECT set_config('app.tenant_id', $1, true)", [settingsOrg]);
    await connector.query("INSERT INTO sales.company_settings (org_id, currency, fiscal_year_start, sales_threshold) VALUES ($1, 'EUR', 4, 2500)", [settingsOrg]);
    await connector.query("COMMIT");
    await connector.query("BEGIN");
    await connector.query("SELECT set_config('app.tenant_id', $1, true)", ["other-company"]);
    await expect(connector.query("SELECT count(*)::int AS count FROM sales.company_settings"))
      .resolves.toMatchObject({ rows: [{ count: 0 }] });
    await expect(connector.query("UPDATE sales.company_settings SET currency = 'GBP' WHERE org_id = $1", [settingsOrg]))
      .resolves.toMatchObject({ rowCount: 0 });
    await connector.query("COMMIT");
    await connector.query("BEGIN");
    await connector.query("SELECT set_config('app.tenant_id', $1, true)", [settingsOrg]);
    await expect(connector.query("SELECT currency FROM sales.company_settings WHERE org_id = $1", [settingsOrg]))
      .resolves.toMatchObject({ rows: [{ currency: "EUR" }] });
    await connector.query("COMMIT");
    const protectedObjects = await connector.query(`SELECT
        has_table_privilege('stockroom_connector','sales.unsafe_probe_view','SELECT') AS view_select,
        has_table_privilege('stockroom_connector','sales.probe_materialized','SELECT') AS matview_select,
        has_function_privilege('stockroom_connector','sales.security_definer_probe()','EXECUTE') AS definer_execute`);
    expect(protectedObjects.rows[0]).toEqual({ view_select: false, matview_select: false, definer_execute: false });
    await expect(connector.query("SELECT * FROM sales.unsafe_probe_view")).rejects.toMatchObject({ code: "42501" });
    await expect(connector.query("SELECT * FROM sales.probe_materialized")).rejects.toMatchObject({ code: "42501" });
    await expect(connector.query("SELECT sales.security_definer_probe()")).rejects.toMatchObject({ code: "42501" });
    const truncation = await connector.query(`SELECT role_name, bool_or(has_table_privilege(role_name, table_oid, 'TRUNCATE')) AS can_truncate
      FROM (SELECT roles.role_name, c.oid AS table_oid FROM unnest(ARRAY['stockroom_connector','stockroom_reader']) AS roles(role_name)
        CROSS JOIN pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname IN ('sales','staging') AND c.relkind='r') privileges GROUP BY role_name ORDER BY role_name`);
    expect(truncation.rows).toEqual([
      { role_name: "stockroom_connector", can_truncate: false },
      { role_name: "stockroom_reader", can_truncate: false },
    ]);
    await expect(assertRlsDataMatrixBlocksCrossTenantInsert()).resolves.toBeUndefined();
    await withPostgres(ownerUrl, onError, (owner) => owner.query(
      "ALTER POLICY tenant_isolation ON sales.orders USING (true) WITH CHECK (true)",
    ));
    try {
      await expect(assertRlsDataMatrixBlocksCrossTenantInsert()).rejects.toThrow(/data matrix caught/);
    } finally {
      await withPostgres(ownerUrl, onError, (owner) => owner.query(
        "ALTER POLICY tenant_isolation ON sales.orders USING (org_id = current_setting('app.tenant_id', true)) WITH CHECK (org_id = current_setting('app.tenant_id', true))",
      ));
    }
    await expect(assertRlsDataMatrixBlocksCrossTenantInsert()).resolves.toBeUndefined();
    await expect(connector.query("SELECT * FROM sales.future_grant_probe")).rejects.toMatchObject({ code: "42501" });
    await expect(connector.query("SELECT * FROM staging.future_grant_probe")).rejects.toMatchObject({ code: "42501" });
    await expect(connector.query("SELECT * FROM step05_migrations.applied")).rejects.toMatchObject({ code: "42501" });
    await expect(connector.query("DELETE FROM sales.orders")).rejects.toMatchObject({ code: "42501" });
    await connector.query("BEGIN");
    await connector.query("SELECT set_config('app.tenant_id',$1,true)", ["test-company-a"]);
    await expect(connector.query(`INSERT INTO sales.orders VALUES
      ('test-company-a', 'cross-tenant-customer', 'tenant-b-only-customer', '2026-01-01T00:00Z')`)).rejects.toMatchObject({ code: "23503" });
    await connector.query("ROLLBACK");
    await connector.query("BEGIN");
    await connector.query("SELECT set_config('app.tenant_id',$1,true)", ["test-company-a"]);
    await expect(connector.query(`INSERT INTO sales.order_items (org_id,source_row_id,item_no,order_id,product_id,quantity,unit_price)
      VALUES ('test-company-a','cross-tenant-product',1,'order-1-1','tenant-b-only-product',1,1.00)`)).rejects.toMatchObject({ code: "23503" });
    await connector.query("ROLLBACK");
    await connector.query("BEGIN");
    await connector.query("SELECT set_config('app.tenant_id',$1,true)", ["test-company-a"]);
    const ownRows = await connector.query("SELECT count(*)::int AS count FROM sales.orders");
    expect(ownRows.rows[0]?.count).toBeGreaterThan(0);
    await connector.query("COMMIT");
    await expect(connector.query("SELECT count(*)::int AS count FROM sales.orders")).resolves.toMatchObject({ rows: [{ count: 0 }] });
    await expect(connector.query(`INSERT INTO sales.orders (org_id,order_id,customer_id,sold_at)
      VALUES ('test-company-a','missing-tenant-context','customer-1','2026-01-01T00:00Z')`)).rejects.toMatchObject({ code: "42501" });
    const privilege = await connector.query(`SELECT has_schema_privilege(current_user,'sales','CREATE') AS schema_create,
      has_table_privilege(current_user,'sales.orders','TRUNCATE') AS can_truncate,
      has_table_privilege(current_user,'sales.orders','UPDATE') AS can_update,
      has_table_privilege(current_user,'sales.orders','DELETE') AS can_delete,
      has_table_privilege(current_user,'sales.orders','INSERT') AS can_insert`);
    expect(privilege.rows[0]).toEqual({ schema_create:false, can_truncate:false, can_update:false, can_delete:false, can_insert:true });
  });
}, 180_000);

it("enforces uniqueness within a company while allowing the same identifiers in another company", async () => {
  await withPostgres(ownerUrl, onError, async (owner) => {
    const suffix = crypto.randomUUID();
    const email = `tenant-unique-${suffix}@example.test`;
    await owner.query("BEGIN");
    try {
      for (const orgId of ["test-company-a", "test-company-b"]) {
        await owner.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
        await owner.query(`INSERT INTO sales.customers (org_id, customer_id, name, email, city)
          VALUES ($1, $2, 'Tenant uniqueness fixture', $3, 'Fixture City')`, [orgId, `customer-${suffix}`, email]);
        await owner.query(`INSERT INTO sales.categories (org_id, category_id, name) VALUES ($1, $2, $3)`,
          [orgId, `category-${suffix}`, `category-${suffix}`]);
        await owner.query(`INSERT INTO sales.products (org_id, product_id, category_id, name, catalog_price)
          VALUES ($1, $2, $3, 'Tenant uniqueness fixture', 1.00)`, [orgId, `product-${suffix}`, `category-${suffix}`]);
      }

      async function expectCompanyDuplicate(sql: string, values: unknown[]) {
        await owner.query("SAVEPOINT tenant_uniqueness_check");
        let failure: unknown;
        try {
          await owner.query(sql, values);
        } catch (error) {
          failure = error;
        }
        await owner.query("ROLLBACK TO SAVEPOINT tenant_uniqueness_check");
        expect(failure).toMatchObject({ code: "23505" });
      }

      await owner.query("SELECT set_config('app.tenant_id', $1, true)", ["test-company-a"]);
      await expectCompanyDuplicate(
        "INSERT INTO sales.customers (org_id, customer_id, name, email, city) VALUES ($1, $2, 'Duplicate', $3, 'City')",
        ["test-company-a", `another-${suffix}`, email],
      );
      await expectCompanyDuplicate(
        "INSERT INTO sales.products (org_id, product_id, category_id, name, catalog_price) VALUES ($1, $2, $3, 'Duplicate', 1.00)",
        ["test-company-a", `product-${suffix}`, `category-${suffix}`],
      );
    } finally {
      await owner.query("ROLLBACK");
    }
  });
});

it("preserves microseconds in the report keyset cursor so a page never repeats an order", async () => {
  await withPostgres(connectorUrl, onError, async (client) => {
    const page = (after: string | null, orderId: string | null) => client.query<{ order_id: string; sold_at: string }>(`
      WITH orders(order_id, sold_at) AS (VALUES
        ('a', '2026-01-01T00:00:00.123100Z'::timestamptz),
        ('b', '2026-01-01T00:00:00.123200Z'::timestamptz),
        ('c', '2026-01-01T00:00:00.123300Z'::timestamptz))
      SELECT order_id, sold_at::text AS sold_at FROM orders
      WHERE ($1::timestamptz IS NULL OR (sold_at, order_id) > ($1::timestamptz, $2::text))
      ORDER BY sold_at, order_id LIMIT 2`, [after, orderId]);
    const first = (await page(null, null)).rows;
    expect(first.map((row) => row.order_id)).toEqual(["a", "b"]);
    expect(first[1]?.sold_at).toContain(".1232");
    const second = (await page(first[1]!.sold_at, first[1]!.order_id)).rows;
    expect(second.map((row) => row.order_id)).toEqual(["c"]);
  });
});

it("returns a safe MCP timeout when Postgres cancels a blocked query", { timeout: 60_000 }, async () => {
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: "stockroom-integration-test", version: "1.0.0" });
    const keyring = { activeKeyVersion: "test-v1", keys: { "test-v1": "3131313131313131313131313131313131313131313131313131313131313131" } };
    const envDb = { prepare: () => ({ bind: () => ({ first: async () => ({ role: "member" }) }) }) } as unknown as D1Database;
    registerSalesTools(server, { orgId: "test-company-a", userId: "test-user", role: "member", tier: "shared", requestId: "timeout-test" }, connectorUrl, { envDb, orderIntegrityKeyring: keyring, getActiveMembership: async () => true });
    return server;
  });
  const fetchReport = () => handler.fetch(new Request("https://example.test/mcp", {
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
  await withPostgres(ownerUrl, onError, async (owner) => {
    await owner.query("BEGIN");
    try {
      await owner.query("LOCK TABLE sales.orders IN ACCESS EXCLUSIVE MODE");
      const response = await fetchReport();
      expect(await response.json()).toMatchObject({
        result: {
          isError: true,
          content: [{ type: "text", text: "The sales query timed out. Try a shorter date range or retry in a moment." }],
        },
      });
    } finally {
      await owner.query("ROLLBACK");
    }
    const recovered = await fetchReport();
    const payload = await recovered.json() as { result?: { isError?: boolean } };
    expect(payload.result?.isError).not.toBe(true);
    // Why: Neon's free-tier compute sometimes takes longer than Vitest's 30s default to cancel a locked query.
    // Does: Gives the timeout assertion enough room without weakening what the test checks.
  });
});
