# Verification draft — Stockroom MCP server, Step 17

The local evidence covers the Step 17 working tree based on Git `HEAD` `[redacted-commit]`. Step 17 source files are untracked, so the base hash alone does not identify the tested implementation. Record the final commit after reviewing and committing the evidence. The deployed Worker version used for the telemetry check is recorded separately in [OBSERVABILITY.md](OBSERVABILITY.md#staging-telemetry-check).

| Level | What ran | Result | Evidence |
| --- | --- | --- | --- |
| 1. Source code | `npm run typecheck`, `bash scripts/check-architecture.sh`, and deliberate R1 driver-import violation | Typecheck and all 14 architecture checks passed. The deliberate violation failed with exit 1 and was reverted. | [Architecture rules](ARCHITECTURE.md) |
| 2. Automated tests | `npm test` with Workers, Postgres, OAuth, isolation and Tasks test suites | 159 tests in 23 files passed in one run. Connector eval skipped. The learner reported a separate final manual pass of 30/30 in each of three clients. | [Manual eval results](evals/Result/result.md) and output below |
| 3. Browser | Claude.ai in Playwright/Edge with one signed-in staging admin | 13 read-only widgets rendered with explicit tool prompts and usable inputs. The two-user oracle browser run is pending. | [Browser runs and screenshots](verification/browser/README.md#recorded-runs) |
| 4. Domain | suggested oracle cases in `verification/oracle.md`; learner works out answers from seed data using own SQL or spreadsheet | PENDING: oracle answers and comparisons not yet filled in by learner | `verification/oracle.md` (answers intentionally blank; no oracle answers were computed by the agent) |

## Level 1: source code

Run from `step-17-testing-and-observability/`:

```text
$ bash scripts/check-architecture.sh
Architecture check passed (14 rule checks).
$ npm run typecheck
Exit 0. Generated Workers binding types and passed TypeScript checking.
```

`npm run typecheck` passed locally. The architecture check enforces the boundaries in `ARCHITECTURE.md`; the deliberate `import { Client } from "pg";` edit in `src/sales.ts` failed check R1 at `src/sales.ts:1` and was reverted (full output in `NOTES.md`). CI workflow `.github/workflows/step-17-testing.yml` runs the architecture check, typecheck and `npm test`; its first push run is still to be linked after the learner commits and pushes.

## Level 2: automated tests and evals

The local suite is run with `npm test`, which builds widgets, runs `scripts/check-sales-query-guard.ts`, Vitest Workers-runtime unit tests (including `test/audit.test.ts`, `test/observability.test.ts` and `test/widget-surface.test.ts`), database integration tests, the sales Worker integration suite and the cross-tenant suites.

The latest complete local `npm test` run exited 0. The output reported `Sales query guard passed` followed by these suite results:

| Suite | Test files | Tests | Result | Duration |
| --- | --- | --- | --- | --- |
| Workers suite (`vitest.config.ts`) | 16 | 127 | passed | 61.79s |
| `test/database.integration.ts` | 1 | 4 | passed | 78.81s |
| `test/order-import.integration.ts` | 1 | 1 | passed | 369.02s |
| `test/sales-tcp.probe.ts` | 1 | 1 | passed | 8.45s |
| `test/sales.integration.ts` | 1 | 20 | passed | 170.63s |
| `test/tenancy/oauth-business.test.ts` | 1 | 1 | passed | 21.62s |
| `test/tenancy/tenant-boundaries.test.ts` | 1 | 2 | passed | 68.36s |
| `test/tenancy/tasks.test.ts` | 1 | 3 | passed | 136.12s |
| **Total** | **23** | **159** | **all suites passed** | |

The Tasks suite printed Miniflare Workflow warnings (`Uncaught (in promise)` / `WorkflowError`). All three Tasks assertions passed and the command exited 0. The OAuth and tenant-boundary suites exercise authenticated MCP calls and company isolation against test fixtures.

`npm run evals` currently stops because `ANTHROPIC_API_KEY` is not set:

```text
Set ANTHROPIC_API_KEY in this step's local .dev.vars (never commit it), then rerun npm run evals.
```

The learner reported a final manual pass of all 30 prompts in Claude.ai, Claude Desktop, and ChatGPT after six initial failures. The automated choice-only and read-only connector evals were skipped. [Manual pass](evals/Result/manual-pass.md)

## Level 3: the running app in a browser

**Claude.ai widget rendering — 13 of 13 read-only cases rendered with explicit tool prompts and usable inputs.** `get_sales_summary` rendered the Stockroom sales widget with six monthly rows and $358.50. The open-ended prompt originally selected `answer_business_question`. The import-status fixture returned “Import not found,” then rendered with an existing import ID. This run used one staging test user. Widget checks for state-changing operations, a second test user and oracle comparisons are pending. [Browser run and screenshots](verification/browser/README.md#recorded-runs)

## Level 4: business oracle

PENDING. `verification/oracle.md` lists suggested cases covering a money total, top-N rankings, date edges, an empty result and a cross-tenant request. The learner chooses the cases and match rule, then fills every oracle answer and how it was worked out (own SQL or spreadsheet, not server code or output) before comparing. No oracle answers were computed by the agent.

## What failed and what changed

- Deliberate architecture check test: adding `import { Client } from "pg";` to `src/sales.ts` made `scripts/check-architecture.sh` exit 1 with `ARCHITECTURE VIOLATION [R1]` at `src/sales.ts:1`; the edit was reverted. This proves the rule blocks the source shape it names.
- An earlier `npm test` run was interrupted during sales integration. The newer full run completed with 159 passing tests.
- `npm run evals` failed as expected with the missing `ANTHROPIC_API_KEY` message; no eval results were fabricated.
- Level 3 found a tool-selection mismatch on the open-ended `sum-01` prompt. The explicit `get_sales_summary` rerun rendered the expected widget. An existing staging import ID was used for the successful `import-02` widget rerun. Level 4 is pending.

## What this does not prove

- It does not prove CI has passed on GitHub until `.github/workflows/step-17-testing.yml` runs on the learner's push; local runs are not a CI run.
- The manual pass records learner-reported tool and widget outcomes. An automated choice-only and connector score is still unavailable.
- The Claude.ai browser run covers read-only widget rendering for one signed-in staging admin. Browser runs in other clients, confirmation flows that change staging state and cross-tenant browser behavior are unverified.
- It does not prove business totals, rankings, date boundaries, empty results or cross-tenant isolation until the learner fills in `verification/oracle.md` and the comparisons pass.
- It does not cover production customer data, load/performance limits, or clients/browsers outside the chosen level 3 set.
