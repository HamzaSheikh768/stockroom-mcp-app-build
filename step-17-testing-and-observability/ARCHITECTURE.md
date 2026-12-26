# Architecture

This is the shape of the Stockroom MCP server in `step-17-testing-and-observability/`, and the few boundaries every change must keep inside. Coding agents write most changes from here on, so the boundaries are enforced by `scripts/check-architecture.sh` in CI rather than by hoping every line is read.

The check enforces the rules a search can prove. Rules that need judgement are marked **review**; a code review or test has to hold those.

## Modules and responsibilities

| Module | Responsibility | Boundary |
| --- | --- | --- |
| `src/index.ts` | Worker entry, auth gate, scope/role/rate-limit/confirmation checks, MCP request routing, queue consumers and scheduled recovery | everything below, wiring only |
| `src/auth.ts` | Better Auth, OAuth provider and authentication data in D1 | Owns Google credentials and the SSO keyring. Exposes a Google sign-in availability boolean to the sign-in page. |
| `src/tenant.ts` | Resolves the caller's company, user, role and tier. Builds scoped KV keys and Durable Object names. | Exposes `tenantKey`, `getUserState` and `getCompanyEvents`. |
| `src/postgres.ts` | Owns runtime `pg` imports, connections, transaction control and `app.tenant_id` | Exposes `forTenant`, `forTenantReportSnapshot` and `tenantQuery`. |
| `src/sales-report.ts` | Report tools and Workflow entrypoint | Uses `forTenantReportSnapshot` for repeatable-read snapshots with a 120-second statement timeout. |
| `src/company.ts` | Company settings and playbook tools; the only tenant-scoped reader/writer of `SETTINGS_KV`, always with `tenantKey` | `src/tenant.ts`, `src/postgres.ts` |
| `src/sales.ts`, `src/retrieval.ts`, `src/policy-tool.ts`, `src/policy-storage.ts`, `src/order-import.ts`, `src/sales-report.ts`, `src/tasks.ts` | Business tools and their storage; always reach Neon through `forTenant` / `tenantQuery` | `src/postgres.ts`, `src/tenant.ts` |
| `src/order-import.ts` | Import tools and the queue consumer; the only other file that touches `SETTINGS_KV`, and only for the non-tenant queue recovery cursor (`order-import-recovery-cursor`) | `src/postgres.ts`, `src/tenant.ts` |
| `src/events.ts`, `src/events-extension.ts`, `src/events-queue.ts`, `src/company-events.ts` | Event outbox, Events extension, publish/webhook queue consumers, and the per-company `CompanyEvents` Durable Object | `src/tenant.ts`, `src/postgres.ts` (`src/events.ts` may import `pg` **types** only) |
| `src/tasks.ts`, `src/user-state.ts` | Tasks extension (task ledger in Neon) and the per-user `UserState` Durable Object | `src/postgres.ts`, `src/tenant.ts` |
| `src/widgets/**` | Browser UI bundled into `ui://` resources; pure React + MCP Apps SDK | React, `@modelcontextprotocol/ext-apps`, `./*`, `../tool-ui-config.ts` only |
| `src/pages/**` | Server-rendered sign-in, consent, company-selection and invitation pages | Local page helpers, `src/auth.ts`, `src/sso-provider-config.ts` and `cloudflare:workers` for auth data and the public auth URL. |
| `src/skills.ts` | Skills over MCP (`skill://` resources) | `src/tenant.ts`, `src/postgres.ts` |

## Rules

1. **Only `src/postgres.ts` imports the database driver at runtime.** Type-only `pg` imports (`import type` and TypeScript inline `import("pg").Type` in type positions) emit no runtime import and are allowed where needed. Tools never import `pg` at runtime or call `postgresClient`/`withPostgres` directly.
2. **Only `src/postgres.ts` controls Neon business transactions and sets tenant context.** Runtime callers use `forTenant` or `forTenantReportSnapshot`. Both establish `app.tenant_id` and handle commit and rollback. The report helper preserves repeatable-read isolation and a 120-second statement timeout. `src/order-import.ts` may create, release and roll back to a savepoint inside an existing `forTenant` transaction for row-level recovery. Local Durable Object storage transactions are a separate mechanism.
3. **`src/tenant.ts` builds tenant KV keys and Durable Object names.** It alone calls `idFromName` and `getByName`. Callers use `getUserState(namespace, tenant)`, `getCompanyEvents(namespace, orgId)` and `tenantKey(...)`. Event ownership checks may compare a principal prefix, and operational logs may label the company. These strings are outside KV and Durable Object naming.
4. **KV access is limited to two places.** The company module reads and writes `SETTINGS_KV` through its `tenantKey(ctx, "settings")` cache key. `src/order-import.ts` uses the fixed `order-import-recovery-cursor` key for scheduled service work. `src/index.ts` passes the binding to that service during wiring.
5. **Secret reads are restricted by binding.** `src/auth.ts` owns Google credentials and `SSO_ENCRYPTION_KEYRING`. `src/auth.ts` and `src/index.ts` may read `BETTER_AUTH_SECRET` for authentication and confirmation signing, respectively. `src/index.ts` owns `ORDER_INTEGRITY_KEYRING`. The sign-in page receives only the Google availability boolean. Logs omit secret binding values and `Authorization` headers.
6. **Imports follow the runtime boundary.** `src/index.ts` wires the server modules. Business tools, resources and background handlers use the `postgres.ts` helpers for Neon. `src/widgets/**` may import React, the MCP Apps SDK, local UI files and `src/tool-ui-config.ts`. `src/pages/**` may import local page helpers, auth, SSO provider config and `cloudflare:workers`. Pages can access `AUTH_DB` and `BETTER_AUTH_URL` for authentication. Widget and page binding checks enforce these boundaries for directly named bindings.
7. **Tool input schemas omit `orgId`, `userId` and `companyId`.** The verified token and tenant module provide the caller's identity. Named internal queue envelopes and the company members output schema may carry these fields. The source check looks for direct `orgId: z.`-style declarations. Composed schemas and alternative field names need review.
8. **Tool modules use Zod 4 strict objects for inputs and return structured content plus a short text summary.** (`review`; covered by `test/input-validation.test.ts` and `test/create-order.test.ts`.)
9. **Background work re-checks membership and role before consequential writes.** Queue, Workflow and task handlers re-read the member row right before writes, payments, approvals or sends; none trusts a role captured when the work was queued. (`review`; covered by the queue, task and policy tests.)
10. **Every business row is tenant-scoped with `org_id` and row-level security is forced.** No query bypasses `forTenant` / `tenantQuery` or omits the tenant predicate. (`review`; covered by the cross-tenant suite in `test/tenancy/` and row-level security tests.)

## Changing a rule

Rules and the code they govern are never changed in the same commit. First submit a change to this document and `scripts/check-architecture.sh` (and the reviewer decides it makes sense), then make the code change in a separate commit. A deliberate crossing to prove the check works is made without committing and then reverted; the failure output is recorded in `NOTES.md`.

## What the check cannot catch

Run `bash scripts/check-architecture.sh` from the step folder. The checker scans `src/**/*.ts` and `src/**/*.tsx`, excluding the generated widget bundle. Findings print the rule, source file and line. Exit `1` indicates a violation. Exit `2` indicates missing required paths or a failed search. The check recognizes named source patterns and has these limits:

- indirect access through an unlisted re-export, an aliased import, a dynamic `import()`, or a binding or helper passed between modules;
- a secret split across lines or assembled at runtime;
- a tenant predicate that is syntactically present but semantically wrong (for example `org_id = $1` with a value other than the resolved company);
- a role or membership check that is missing, or trusts a stale role, in a handler;
- data leaking through an MCP output schema or text summary that contains another company's row;
- a new directory or file that the rules list as allowed, or a rule about runtime behaviour rather than source shape.

Those are covered by the cross-tenant integration suite, the task/queue/policy tests, the audit tests and review. Run `npm test` and `npm run typecheck` with this check in CI.
