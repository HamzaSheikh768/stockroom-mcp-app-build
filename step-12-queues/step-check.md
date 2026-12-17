# Checker report: step check of step-12-queues

Made by the work-checker skill (scripts/check.py). No AI: the same files always give the same report. Saved unedited; to change it, run the check again.

**Read:** `step-12-queues\README.md` (its Submission checklist); the files in `step-12-queues`; git (tracked files, tags, changes); `npm run typecheck`, `npm test` and the architecture check

## Exceptions to look into (15)

- [ ] NOTES.md: no `Practice:` line: step 22's scorer reads it (not graded)
- [ ] Git: no package-lock.json committed: pin versions
- [ ] Secrets: looks like a secret assigned in code or config: if it is real and was ever committed, rotate it, then remove it
- [ ] Secrets: looks like a Postgres connection string with a password: if it is real and was ever committed, rotate it, then remove it
- [ ] Secrets: looks like a Postgres connection string with a password: if it is real and was ever committed, rotate it, then remove it
- [ ] Secrets: looks like a Postgres connection string with a password: if it is real and was ever committed, rotate it, then remove it
- [ ] Secrets: looks like a Postgres connection string with a password: if it is real and was ever committed, rotate it, then remove it
- [ ] Secrets: looks like a Postgres connection string with a password: if it is real and was ever committed, rotate it, then remove it
- [ ] Secrets: looks like a Postgres connection string with a password: if it is real and was ever committed, rotate it, then remove it
- [ ] Secrets: looks like a secret assigned in code or config: if it is real and was ever committed, rotate it, then remove it
- [ ] Secrets: looks like a secret assigned in code or config: if it is real and was ever committed, rotate it, then remove it
- [ ] Secrets: looks like a Postgres connection string with a password: if it is real and was ever committed, rotate it, then remove it
- [ ] Secrets: looks like a Postgres connection string with a password: if it is real and was ever committed, rotate it, then remove it
- [ ] Secrets: looks like a secret assigned in code or config: if it is real and was ever committed, rotate it, then remove it
- [ ] Typecheck, tests and architecture (--run): `npm test` exited with code 1. What it said: [31m❯[39m test/order-import.integration.ts [2m([22m[2m1 test[22m[2m | [22m[31m1 failed[39m[2m)[22m[33m 10036[2mms[22m[39m | [31m   [31m×[31m persists, recovers, processes and isolates bulk orders without duplicates[39m[33m 10031[2mms[22m[39m | [2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m | [2m      Tests [22m [1m[31m1 failed[39m[22m[90m (1)[39m | [90mstderr[2m | test/auth.test.ts[2m > [22m[2mreturns only a sanitized message when the sales c

## What the code checked

**Files the step asks for**

| Check | Result |
| --- | --- |
| `package.json` | yes |
| `cloudflare.config.ts` | yes |
| `tsconfig.json` | yes |
| `NOTES.md` | yes |
| `claude.png` | yes |
| `chatgpt.png` | yes |
| `.dev.vars.example` | yes |

**NOTES.md**

| Check | Result |
| --- | --- |
| NOTES.md starts with the live /mcp URL | yes |
| The URL is this step's Worker | yes |
| A Route line (one route kept) | yes |
| An Hours line with your hours | yes |
| Practice answers line (`Practice: 1 B, 2 D, …`) | **no**: no `Practice:` line: step 22's scorer reads it (not graded) |
| Reflection: what you learned | yes |
| Reflection: what was hard and how you got past it | yes |
| Reflection: what you will learn next on your own | yes |

**Git**

| Check | Result |
| --- | --- |
| `.dev.vars` (local secrets) is not committed | yes |
| `.env` is not committed | yes |
| `node_modules/` is not committed | yes |
| `.wrangler/` is not committed | yes |
| `.cloudflare/` is not committed | yes |
| `dist/` (build output) is not committed | yes |
| A lockfile is committed | **no**: no package-lock.json committed: pin versions |
| Tag step-12-done | not checked: not tagged yet: tag the commit in GitHub Desktop once the step is finished |
| Everything is committed | not checked: 30 changed or new file(s) not committed yet (review them in GitHub Desktop) |

**Secrets**

| Check | Result |
| --- | --- |
| `step-12-queues\.dev.vars` line 1 | **no**: looks like a secret assigned in code or config: if it is real and was ever committed, rotate it, then remove it |
| `step-12-queues\.env.hyperdrive` line 3 | **no**: looks like a Postgres connection string with a password: if it is real and was ever committed, rotate it, then remove it |
| `step-12-queues\.env.hyperdrive` line 4 | **no**: looks like a Postgres connection string with a password: if it is real and was ever committed, rotate it, then remove it |
| `step-12-queues\.env.migrate` line 4 | **no**: looks like a Postgres connection string with a password: if it is real and was ever committed, rotate it, then remove it |
| `step-12-queues\.env.migrate` line 6 | **no**: looks like a Postgres connection string with a password: if it is real and was ever committed, rotate it, then remove it |
| `step-12-queues\.env.test` line 3 | **no**: looks like a Postgres connection string with a password: if it is real and was ever committed, rotate it, then remove it |
| `step-12-queues\.env.test` line 4 | **no**: looks like a Postgres connection string with a password: if it is real and was ever committed, rotate it, then remove it |
| `step-12-queues\vitest.config.ts` line 16 | **no**: looks like a secret assigned in code or config: if it is real and was ever committed, rotate it, then remove it |
| `step-12-queues\vitest.sales-worker.config.ts` line 17 | **no**: looks like a secret assigned in code or config: if it is real and was ever committed, rotate it, then remove it |
| `step-12-queues\vitest.sso.config.ts` line 28 | **no**: looks like a Postgres connection string with a password: if it is real and was ever committed, rotate it, then remove it |
| `step-12-queues\vitest.sso.config.ts` line 29 | **no**: looks like a Postgres connection string with a password: if it is real and was ever committed, rotate it, then remove it |
| `step-12-queues\vitest.sso.config.ts` line 21 | **no**: looks like a secret assigned in code or config: if it is real and was ever committed, rotate it, then remove it |

**The bootcamp's stack and tenancy rules (AGENTS.md)**

| Check | Result |
| --- | --- |
| No wrangler config: the step is configured in cloudflare.config.ts | yes |
| No wrangler dependency | yes |
| compatibilityDate is set in cloudflare.config.ts | yes |
| No nodejs_compat flag (on by default from 2026-08-04) | yes |
| The Worker is named learn-mcp-step-12 | yes |
| No earlier step's name left in the config | yes |
| MCP SDK v2 (@modelcontextprotocol/server), not v1 | yes |
| No deprecated McpAgent class | yes |
| The server uses createMcpHandler | yes |
| Zod 4 is a dependency | yes |
| Input schemas are wrapped in z.object(...) | yes |
| package.json has a `dev` script | yes |
| package.json has a `deploy` script | yes |
| package.json has a `typecheck` script | yes |
| package.json has a `test` script | yes |
| package.json has a `build:widgets` script | yes |
| The deploy script uses cf, not wrangler | yes |
| No data kept in the Worker's memory between requests | yes |
| No tool input takes a company or user ID | yes |
| Migrations force row-level security | yes |
| No role is given BYPASSRLS | yes |
| The company is set per transaction with set_config | yes |
| Only a small tenant/data module imports the database driver | yes |
| A cross-tenant test suite is in the step | yes |

**Typecheck, tests and architecture (--run)**

| Check | Result |
| --- | --- |
| `npm run typecheck` passes | yes |
| `npm test` passes | **no**: `npm test` exited with code 1. What it said: [31m❯[39m test/order-import.integration.ts [2m([22m[2m1 test[22m[2m | [22m[31m1 failed[39m[2m)[22m[33m 10036[2mms[22m[39m | [31m   [31m×[31m persists, recovers, processes and isolates bulk orders without duplicates[39m[33m 10031[2mms[22m[39m | [2m Test Files [22m [1m[31m1 failed[39m[22m[90m (1)[39m | [2m      Tests [22m [1m[31m1 failed[39m[22m[90m (1)[39m | [90mstderr[2m | test/auth.test.ts[2m > [22m[2mreturns only a sanitized message when the sales c |

**Saved checker reports**

| Check | Result |
| --- | --- |
| `step-12-queues\step-check.md` is unedited | yes |


Seal (lets `stepcheck` confirm this report is unedited): b2b259ded0f091fc
