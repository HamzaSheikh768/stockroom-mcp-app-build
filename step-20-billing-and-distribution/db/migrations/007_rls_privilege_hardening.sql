-- Revoke table-like privileges first so existing views and materialized views
-- are not left readable through the connector. Grant only the business tables.
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA sales, staging
  FROM PUBLIC, stockroom_reader, stockroom_connector;
GRANT SELECT ON TABLE
  staging.flat_sales,
  sales.customers,
  sales.categories,
  sales.products,
  sales.orders,
  sales.order_items
  TO stockroom_connector;
GRANT INSERT ON TABLE sales.orders, sales.order_items TO stockroom_connector;

REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA sales, staging
  FROM PUBLIC, stockroom_reader, stockroom_connector;
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA sales, staging
  FROM PUBLIC, stockroom_reader, stockroom_connector;
REVOKE CREATE ON SCHEMA sales, staging FROM PUBLIC, stockroom_reader, stockroom_connector;

-- PostgreSQL grants EXECUTE on new routines to PUBLIC by default.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA sales, staging
  FROM PUBLIC, stockroom_reader, stockroom_connector;
REVOKE ALL ON ALL PROCEDURES IN SCHEMA sales, staging
  FROM PUBLIC, stockroom_reader, stockroom_connector;

ALTER DEFAULT PRIVILEGES IN SCHEMA sales, staging
  REVOKE ALL ON TABLES FROM PUBLIC, stockroom_reader, stockroom_connector;
ALTER DEFAULT PRIVILEGES IN SCHEMA sales, staging
  REVOKE ALL ON SEQUENCES FROM PUBLIC, stockroom_reader, stockroom_connector;
-- PUBLIC EXECUTE is a global PostgreSQL default and cannot be canceled by a
-- schema-only REVOKE, so disable it for future routines created by the owner.
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON ROUTINES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA sales, staging
  REVOKE EXECUTE ON ROUTINES FROM PUBLIC, stockroom_reader, stockroom_connector;
