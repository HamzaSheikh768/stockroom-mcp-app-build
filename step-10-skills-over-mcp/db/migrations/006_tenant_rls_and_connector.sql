DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'stockroom_connector') THEN
    CREATE ROLE stockroom_connector LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
END $$;

GRANT stockroom_connector TO stockroom_reader;
REVOKE ALL ON SCHEMA sales, staging FROM PUBLIC, stockroom_reader, stockroom_connector;
GRANT USAGE ON SCHEMA sales, staging TO stockroom_connector;
REVOKE ALL ON ALL TABLES IN SCHEMA sales, staging FROM PUBLIC, stockroom_reader, stockroom_connector;
GRANT SELECT ON ALL TABLES IN SCHEMA sales, staging TO stockroom_connector;
GRANT INSERT ON sales.orders, sales.order_items TO stockroom_connector;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA sales, staging FROM PUBLIC, stockroom_reader, stockroom_connector;
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA sales, staging FROM PUBLIC, stockroom_reader, stockroom_connector;
REVOKE CREATE ON SCHEMA sales, staging FROM PUBLIC, stockroom_reader, stockroom_connector;
ALTER DEFAULT PRIVILEGES IN SCHEMA sales, staging REVOKE ALL ON TABLES FROM PUBLIC, stockroom_reader, stockroom_connector;
ALTER DEFAULT PRIVILEGES IN SCHEMA sales, staging REVOKE ALL ON SEQUENCES FROM PUBLIC, stockroom_reader, stockroom_connector;

ALTER TABLE staging.flat_sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE staging.flat_sales FORCE ROW LEVEL SECURITY;
ALTER TABLE sales.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.customers FORCE ROW LEVEL SECURITY;
ALTER TABLE sales.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.categories FORCE ROW LEVEL SECURITY;
ALTER TABLE sales.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.products FORCE ROW LEVEL SECURITY;
ALTER TABLE sales.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.orders FORCE ROW LEVEL SECURITY;
ALTER TABLE sales.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.order_items FORCE ROW LEVEL SECURITY;

DO $$
DECLARE relation regclass;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'staging.flat_sales'::regclass,
    'sales.customers'::regclass,
    'sales.categories'::regclass,
    'sales.products'::regclass,
    'sales.orders'::regclass,
    'sales.order_items'::regclass
  ] LOOP
    EXECUTE format('CREATE POLICY tenant_isolation ON %s USING (org_id = current_setting(''app.tenant_id'', true)) WITH CHECK (org_id = current_setting(''app.tenant_id'', true))', relation);
  END LOOP;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_customer_tenant_fk') THEN
    ALTER TABLE sales.orders ADD CONSTRAINT orders_customer_tenant_fk
      FOREIGN KEY (org_id, customer_id) REFERENCES sales.customers (org_id, customer_id);
  END IF;
END $$;

-- No sequence-backed columns exist in this schema. If one is added, grant USAGE
-- on that sequence explicitly in its migration rather than granting future sequences by default.
