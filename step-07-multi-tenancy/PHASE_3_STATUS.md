# Phase 3 — Multi-Tenancy, Security & Submission Status

**Date:** 2026-12-13  
**Verdict:** **NOT READY for production.** Shared-tier tenant enforcement passed the disposable database checks. The D1 tier registry, synthetic shared/enterprise route selection, migration runner, and failure behavior are implemented. No dedicated Neon project was configured, so enterprise database access has not been verified end to end. No deployment, production database, or real Google credential was used.

## Audit and completed implementation

- Audited `PHASE_2_STATUS.md`, `TENANCY.md`, `src/tenant.ts`, the MCP entrypoint, company/sales handlers, auth and SSO/OAuth tests. Before this phase, `resolveTenant` assigned every company the `shared` tier. It now reads the current D1 membership role and the `tenantDatabase` registry on each request. A missing registry row means the shared default; registry query failure or an invalid explicit row refuses the request.
- Added `migrations/0003_tenant_database_registry.sql`. It permits a shared route through `HYPERDRIVE` and one optional enterprise route through `ENTERPRISE_HYPERDRIVE`; the database constraints reject unknown tiers and mismatched bindings. No remote migration was run.
- Added `tenantDatabaseRoute` and request-time route selection. The tenant comes from verified MCP OAuth claims, current membership/role comes from D1, and no tool input can supply `orgId`, `userId`, tier, or a binding. Enterprise requests fail with 503 if their configured binding is absent. Existing `forTenant` and forced PostgreSQL RLS remain in place for both routes.
- `cloudflare.config.ts` declares the enterprise Hyperdrive binding only when the non-secret `STEP07_ENTERPRISE_HYPERDRIVE_ID` is configured. No enterprise ID or resource was supplied or created during this phase.
- Added `scripts/migrate-tenant-databases.ts` and `db:migrate:tenants`. It requires direct URLs and explicit disposable target URLs, rejects pooled or duplicate targets, applies the same numbered migrations sequentially, and reports partial completion without implying fleet-wide atomicity.
- Added local D1 tests for shared defaults, enterprise registry routing to a distinct synthetic binding, missing enterprise configuration, bad registry values, registry read failure, forged company claims, membership demotion/removal, and migration constraints.
- Added the D1 registry migration to isolated SSO and auth regression setup. Kept isolated Cloudflare Vitest configurations from running alongside one another by narrowing the default Vitest include list.
- Updated `TENANCY.md` with tier routing, RLS behavior, operator variables, migration recovery, D1 sequential-write recovery, measured isolation evidence, and explicit limits. Updated `README.md` with local checks, required configuration names, deployment prerequisites, and links to the tenancy decision and this report.

Existing handlers still receive the resolved tenant context. Business reads and writes continue through `forTenant`, transaction-local `app.tenant_id`, the bound `org_id` query guard, forced RLS, and composite tenant keys. Auth and SSO tests confirm current membership and role changes are applied on the next request. No MCP resources or prompts are registered in this server. KV settings use the existing tenant-scoped key helper.

## Verification evidence

The pre-existing auth and tenant tests were run before adding the new router tests: **2 files, 22 tests passed**. The final checks were then run sequentially to avoid overlapping Miniflare/Workerd pools.

| Command | Result |
| --- | --- |
| `npx.cmd --no-install tsc --noEmit` | PASS |
| `npx.cmd --no-install vitest run --config vitest.sso.config.ts` | PASS — 8 files, 43 tests. Includes SSO, encryption, migrations, tenant-routing tests; temporary mock bundle cleanup reported. |
| `npx.cmd --no-install vitest run --config vitest.sso-adapter-prototype.config.ts` | PASS — 1 file, 6 tests, including sequential D1 partial-write behavior; temporary mock bundle cleanup reported. |
| `npx.cmd --no-install vitest run --config vitest.config.ts test/auth.test.ts test/tenant.test.ts` | PASS — 2 files, 22 tests. |
| `npm.cmd test` | PASS — guarded test database validation, sales query guard, auth/tenant suite, database integration (2 tests), TCP probe, and sales integration (18 tests) completed with exit code 0. |

The database guard accepted only matching disposable `stockroom_test_<run_id>` targets. The integration checks confirmed the non-owner connector role does not own tables or have `BYPASSRLS`, all tenant tables have forced RLS, missing tenant context returns zero rows and rejects writes, transaction-local context does not persist after commit, cross-company reads/inserts are blocked, foreign keys prevent cross-company order references, and a failed order leaves no partial rows. Sales-tool matrices exercised overlapping tenant IDs. Auth tests covered forged tool arguments, current role, member removal/demotion, and company membership behavior. SSO tests and adapter tests continued to pass, including provider immutability and encrypted-secret protections.

The main auth regression Worker emitted a warning that `SSO_ENCRYPTION_KEYRING` is absent; this is intentional in that suite, which proves password authentication does not need SSO keys. The tests passed. No secret value was printed.

## Remaining requirements and blockers

- **Enterprise data routing is not end-to-end verified.** Unit tests prove the D1 registry resolves `enterprise` to a distinct synthetic binding and refuses a missing binding. There is no configured dedicated Neon project, local disposable enterprise database, or Hyperdrive resource to test actual queries, RLS, migrations, and cutover. Do not describe the enterprise tier as operational until those checks pass.
- The migration runner's sequential multi-target behavior is implemented but was not executed against two disposable PostgreSQL targets. Recovery instructions are documented; test this with disposable shared and enterprise targets before enabling the tier.
- The shared-tier RLS integration suite passed, but the evidence does not substitute for testing the dedicated project's role grants, policies, tenant context, backup/restore, and region controls.
- No deployed Worker, Cloudflare production binding, or real Google OIDC sign-in was tested. Those remain outside the authorized scope.
- `TENANCY.md` marks untested duplicate-key constraints and a two-company MCP token/data round trip as pending or partial. Claude and ChatGPT client checks and screenshots remain learner submission tasks.

## Changed files

- `src/tenant.ts`, `src/index.ts`, `cloudflare.config.ts`
- `migrations/0003_tenant_database_registry.sql`
- `scripts/migrate-tenant-databases.ts`, `package.json`
- `test/tenancy/tenant-routing.test.ts`, `test/sso/apply-migrations.ts`, `test/sso/migrations.test.ts`, `test/auth.test.ts`
- `vitest.config.ts`, `vitest.sso.config.ts`
- `TENANCY.md`, `README.md`, `PHASE_3_STATUS.md`

No Step 06 files, production databases, Cloudflare resources, deployment settings, or Google credentials were changed.
