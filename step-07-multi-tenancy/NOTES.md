# Step 07 notes

## Done When

- [x] A user who belongs to more than one company sees the company names during OAuth connection and can complete the connection for either company without a redirect loop.
- [x] `create_product` is available to company admins, refused to members, and creates the product and category only for the company bound to that connection.
- [x] Cross-company access remains blocked by tenant context and PostgreSQL RLS.
- [x] Migration `010_create_product_tool.sql` and the updated Worker's deployment status are recorded in the verification notes.

## IN MY WORDS

- What I learned: I learned how tenant context, company selection and PostgreSQL RLS work together to keep each company's products and data isolated.
- What was hard and how I got past it: It was difficult to make company selection work through OAuth while also enforcing admin-only product creation. I used the verified connection, membership checks and tenant-scoped transactions to keep the authorization boundary clear.
- What I will learn next on my own: I will learn how to operate tenant-scoped background work safely and re-check membership and role before each consequential action.

## Local setup

Use the Step 07 README and the existing project scripts for local OAuth, tenant, database and MCP endpoint testing.

## Progress

- **2026-12-15:** Organized the existing Step 07 work notes under the required headings and preserved the deployment, implementation and verification history below.

## Deploy

[Step 07 MCP endpoint](https://learn-mcp-step-07.sheikhhamza.workers.dev/mcp)

This is the last known deployed endpoint. The product-creation migration and the latest local picker/tool changes have not been deployed yet.

## Tenant-scoped product creation

- Added the admin-only `create_product` MCP tool. It accepts a product name, category and catalog price; the server derives the company from the verified connection context and generates the product ID.
- Categories are resolved or created inside the selected company's tenant transaction. The tool accepts no company or user ID.
- Added `db/migrations/010_create_product_tool.sql` to grant the connector role insert access to categories and products. Forced RLS remains responsible for row isolation; the application checks the current membership role before allowing product creation.
- Updated the tenant SQL guard to recognize only product/category inserts whose first bound value is `org_id`; added guard and integration coverage.

## Company selection

- The company chooser is the OAuth sign-in page, styled to match the supplied dark reference with a button for each company name.
- It lists memberships for the signed-in user. Better Auth verifies the submitted membership before activating the company and continuing OAuth.
- A company-switch MCP tool was not added. An OAuth connection remains bound to the company selected during connection setup; `list_my_companies` can tell a user when to reconnect.
- The standalone “Your companies” page continues to show company IDs for the existing sample-data workflow.

## Verification record

- `npx.cmd --no-install tsc --noEmit`: passed.
- Focused product integration test: passed (1 test). It checked member refusal, admin creation and visibility isolation from a second company.
- Local auth and tenancy suite: passed (28 tests).
- The full `npm test` pipeline was not confirmed green. A test database run exposed stale `sales.orders` RLS `WITH CHECK (true)` state from an interrupted RLS tampering probe. Test setup now restores that test-only policy before assertions, and the probe restores both `USING` and `WITH CHECK` in `finally`. The final rerun could not be completed because approval to reach the disposable test database was declined.
- The Neon privilege migration has not been applied to production databases, and these changes have not been deployed.
