# Step 6 verification notes

## Tenant isolation checks

- `test/database.integration.ts` checks that every business table with `org_id` has RLS enabled and forced, with a policy available to `PUBLIC` and both `USING` and `WITH CHECK` tied to `current_setting('app.tenant_id', true)`. It also checks default-deny reads and writes when no company is set.
- The two-company data matrix in `test/sales.integration.ts` uses the connector role and company B-only marker rows across `staging.flat_sales`, customers, categories, products, orders, and order items. It then checks the report, order-list, and summary tools, alongside the create-order and comparison-tool integration cases.
- The migration test temporarily plants `WITH CHECK (true)` on `sales.orders` in the disposable `stockroom_test_<run_id>` database. A company A connector session then tries to insert an order belonging to company B. The matrix assertion must fail while the bug is present; a `finally` block restores the exact tenant check. This is test-only and never targets production.
- A deliberate query outside `forTenant` runs as the connector without setting `app.tenant_id`. RLS returns zero rows; the matrix's known non-empty company A fixture count exposes that regression.

## Query-level check

A missing `org_id` filter is different: RLS still hides the other company's rows, so a connector-only matrix can appear correct. `tenantQuery` therefore checks the SQL text and the bound company parameter before sending each business query. `test/create-order.test.ts` verifies that a query without an `org_id` predicate, or with the predicate only on a join, is rejected. This catches the missing-filter bug even when RLS would hide the symptom.

## Other protections

Migration `007_rls_privilege_hardening.sql` revokes connector access to views, materialized views, routines, sequences, and `TRUNCATE`, then grants only the business-table reads and order writes. The integration test creates unsafe view, materialized-view, and `SECURITY DEFINER` probes after the migration and verifies the connector cannot access them. It also checks that neither `stockroom_connector` nor `stockroom_reader` can `TRUNCATE` business tables.

Owner connections are used for migrations, test fixtures, and the intentional test-only policy mutation on the disposable database. Tool integration and matrix checks connect as `stockroom_connector`.

## Recent MCP changes and verification

- Added `create_customer` with strict name, email, and city validation. The server assigns the customer ID, scopes the insert to the verified company in `forTenant`, and returns a recoverable duplicate-email error. Its tool annotation is non-read-only, non-destructive, non-idempotent, and closed-world.
- Migration `008_create_customer_tool.sql` grants the connector `INSERT` on `sales.customers`; it adds no update, delete, truncate, or schema privileges. Migration 008 was applied to the production `step-06` branch.
- A demo customer and 10 demo products were added for Sheikh Hamza's company. No orders were created as part of that seed.
- A live `list_orders` call exposed a PostgreSQL grouping error (`customer.name` was selected but not grouped). The query now groups all selected non-aggregate customer/order columns. TypeScript typecheck passed, and the corrected query was run as `stockroom_connector` with tenant context; it returned 0 rows without error.
- The deployment attempt containing the `list_orders` fix failed with Cloudflare CLI `fetch failed`. The production Worker still needs a successful deployment of that fix. The test suite was not run for these changes.
