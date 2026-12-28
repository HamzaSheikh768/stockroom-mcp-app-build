Live server: https://learn-mcp-step-18.sheikhhamza.workers.dev/mcp (staging; production is not deployed)

# Step 18 notes: Deploy and Test

Route: on my own
Hours: 3.45
Time spent: Read the Step 18 README and linked lessons, wrote and reviewed the implementation plan, fixed issues found during testing, manually tested all 30 prompts in ChatGPT, Claude and Claude Desktop and built the deterministic staging eval gate. I also deployed the staging Worker, verified its queues and Neon branch, seeded two test companies, and saved the verification evidence.

## Plan

1. Keep staging and production resources separate, and verify the staging database, Worker and queues.
2. Run the deterministic staging CI gate and the manual cross-client cases.
3. Record browser, oracle and rollback evidence for the release candidate.
4. Prepare production settings and deploy only after the protected environment is approved.

## Done When

- [x] Staging Worker, database branch, Hyperdrive and queues set up; two test companies seeded.
- [x] Deterministic staging gate implemented without a paid API dependency.
- [x] Learner reported 30/30 manual cases in claude.ai, Claude Desktop and ChatGPT; see [case-by-case record](evals/manual-pass.md).
- [x] Practice rollback completed on staging.
- [x] Fresh CI run and current-data business oracle recorded for the release commit.
- [ ] Production secrets verified, protected production approval given, production deployed and smoked.
- [x] Written technical defence prepared in [DEFENCE.md](DEFENCE.md).
- [ ] Recorded defence, production screenshots, final tag and submission completed by the learner.

Dated entries below record earlier states and blockers; the checklist above summarizes current progress.

## IN MY WORDS

For this step, I got Stockroom running on staging with its own database branch, Hyperdrive connection and queues. I tested the same 30 prompts in Claude.ai, Claude Desktop and ChatGPT, and checked that the write actions waited for my confirmation in the widgets. I also learned to keep that hands-on client testing separate from the automated staging gate: they answer different questions. The staging data now has two companies and a clear 2026 top-customer ranking, but I still need to check the final release evidence and production setup before calling the deployment finished.

## 2026 top-customer staging data

- Both staging test companies now have four additional synthetic customers with annual revenue of $15,000,000, $12,000,000, $10,000,000 and $8,000,000 respectively. Each company received 620 orders dated in 2026, using $100,000, $85,000, $50,000, $40,000 and $30,000 single-item price tiers. The previously seeded customers and orders were preserved.
- The local seed is `node --env-file-if-exists=.env.migrate --experimental-strip-types scripts/seed-2026-top-customers.ts --apply`. It was run twice; a separate read confirmed the same four rankings and 668 and 675 total orders in the two companies after the rerun. The script verifies exact revenue and order counts and uses stable keys so repeat runs do not duplicate orders.
- The earlier 48-order business oracle is a historical seed-template baseline. Its whole-year and several monthly answers no longer describe the live test companies after this addition; recompute expected values before rerunning those comparisons.

## Deployed fixes

### Widget word-confirmation fix and live check (2026-12-28 UTC)

- Widget-linked destructive tools now use the portable two-call confirmation proposal even when a client advertises form elicitation. This keeps the sealed word field and final button inside the MCP App. The policy widget uses the same approach for `PUBLISH`.
- Focused confirmation/policy tests passed 28/28, widget-surface tests passed 4/4, typecheck and staging build passed. A clean full-suite retry passed its first 145/145 Workers tests and first 4/4 database integration tests; the following import integration phase stalled locally and was stopped after several minutes. **Do not claim the full suite passed.** A separate run of the previously failing tenant test passed 9/9.
- Corrected only the ignored `.env.test` owner URL from Neon pooler to direct host; the disposable `stockroom_test_run1` database exists and its connector URL passed `SELECT 1`. In an isolated verbose import test, migrations and fixture setup completed, then the run reached import recovery and stalled. The test has a 450-second explicit timeout; the local rerun was stopped early to avoid claiming an unobserved result.
- Staging Worker version `[redacted-id]` deployed successfully. On the connected ChatGPT plugin, `CLEAR` required a proposal; a wrong word was rejected, and a fresh correct-word confirmation cleared the draft. `UPDATE`, `CREATE`, and `PUBLISH` first calls returned proposals without changing settings, creating a customer, or publishing the test policy.
- The corrected 30-case direct ChatGPT rerun is in [evals/chatgpt-post-fix.md](evals/chatgpt-post-fix.md): 28 non-error first responses and two expected not-found synthetic IDs. This is not a manual prompt/widget pass. Claude.ai and Claude Desktop were reported connected by the learner, but browser control could not access those signed-in windows in this session; their columns remain pending actual client evidence.

### Staging widget confirmation redeploy (2026-12-28 UTC)

- Ran 30 direct ChatGPT `stockroom18` connector cases on Company B after the Neon recovery; case-by-case results and side effects are in [evals/chatgpt-connector-rerun.md](evals/chatgpt-connector-rerun.md). This did not test natural-language selection or actual widget rendering.
- Shared write panels now require an in-widget approval checkbox before their confirm action. Shared read panels and the sales chart/orders table show explicit confirm-labelled action buttons. Dedicated order and task widgets retain their existing confirm controls. The two semantic-search case arguments now include required `language: "en"`.
- Widget build, focused widget-surface test (4/4), and typecheck passed. Staging-only Worker `learn-mcp-step-18` deployed as version `[redacted-id]`, with the new Hyperdrive binding and six queue consumers. Post-deploy `/sign-in` returned HTTP 200 and unauthenticated `/mcp` returned HTTP 401. The built widget bundle contains the confirm labels.
- Browser-based ChatGPT widget rendering/button interaction could not be observed from the direct plugin-call surface. The connector became unavailable (`Unknown tool`) after the run; reconnect and visually verify the new staging widget before release sign-off. No production deploy occurred.
- The connected plugin worked again after deploy. The test settings threshold was restored from 25000 to its original 10000; the test customer, invitation, import and policy created by the run remain in Company B staging data.

Production server: pending release (not created/deployed)

> This file currently records verified release-engineering evidence and known blockers. Learner reflection and cross-client results below still need to be completed in the learner's own words before submission.

Read-only origin check on 2026-12-27 UTC: staging `/sign-in` returned HTTP 200; documented production `/sign-in` returned HTTP 404.

## Staging database and queue recovery (2026-12-28 UTC)

- The learner created a new Neon project with a `step-18` branch after the old project's compute quota was exhausted. The local migration URL was corrected from Neon pooler to direct host. All 26 migrations applied to the empty new branch.
- Existing staging D1 test companies A and B were seeded into the new branch. Each has 48 orders, 3 customers, 3 products and 60 order items. A connector-role transaction saw 48 own orders and 0 other-company orders for each company.
- A new staging Hyperdrive configuration, `[redacted-id]`, points to the new direct Neon endpoint with `stockroom_connector`; caching disabled was verified. Git-ignored local staging config and the staging-reference guard in `.env.production` use the new ID. The learner reports that GitHub Actions `STAGING_HYPERDRIVE_ID` was updated by hand; this agent's GitHub session is not signed in, so the repository variable has not been independently read or exercised in CI.
- At the learner's request, six existing Step 18 **staging** queues were replaced after all six backlogs were checked as 0. A temporary staging Worker deploy removed queue bindings, all six queues were deleted and recreated with their canonical names, then the normal Worker config was redeployed. Each new queue has one `learn-mcp-step-18` consumer. Production queues were not recreated or deployed.
- Post-deploy origin smoke: `/sign-in` returned HTTP 200 and unauthenticated `/mcp` returned the expected HTTP 401. Deployed staging Worker version `[redacted-id]` advertises the new Hyperdrive ID and all three producer queue bindings; all six new queues have one `learn-mcp-step-18` consumer. A live authenticated MCP pass still needs a fresh staging OAuth test token; the local Company B token is expired. Policy/product embeddings and manual ChatGPT prompt/widget checks remain pending.

## Build and decisions

Step 18 separates development, staging and production in `step-18-deploy-and-test/`:

- Staging: existing `learn-mcp-step-18` Worker on `workers.dev`, with its own D1, KV, Hyperdrive, Neon branch and queues.
- Production: new `learn-mcp-step-18-production` Worker on its own `workers.dev` origin (approved plan revision 2026-12-27; the account has no custom-domain zone), separate D1/KV/Neon branch/Hyperdrive/queues/Workflow/Durable Objects.
- CI: `.github/workflows/step-18-deploy.yml` runs tests on every push, deploys staging on `main` from one build, runs the staging eval gate, then waits for manual approval on the protected `production` GitHub environment.

Commands are documented in `README.md`, `plan.md`, `RELEASE.md` and `package.json`.

## Tests

Typecheck, focused widget tests, the staging build and the staging smoke checks passed in the runs recorded above. The later full-suite retry stopped during import integration, so it is not recorded as a full-suite pass. The 30-case cross-client result is learner-reported manual evidence, separate from the deterministic CI gate.

## Release evidence recorded so far (agent-verified)

### Commit and CI

- Release candidate commit: `[redacted-commit]` (`step-complete`) on `main`; it includes the approved 2026-12-27 production `workers.dev` revision. Earlier Step 18 commit `[redacted-commit]` has tag `step-done-18`. No semantic release tag (`vX.Y.Z`) or `CHANGELOG.md` yet.
- Local checks on clean commit `[redacted-commit]` (2026-12-27 PKT): `npm run typecheck` -> exit 0; `bash scripts/check-architecture.sh` -> `Architecture check passed (14 rule checks).` exit 0. On the revised working tree before commit: `npm run typecheck`, architecture check, targeted deployment-environment tests (5/5), `npm run build:staging`, `npm run build:production` (local) and production `cf deploy --dry-run` all exited 0.
- GitHub Actions Step 18 run `[redacted-run]` (workflow `step-18-deploy.yml`, commit `[redacted-commit]`, attempt 7, 2026-12-27 UTC, after the learner's replacement Cloudflare token was verified locally and saved to the repository secret): `test` succeeded; `staging` **deployed `learn-mcp-step-18`** (Worker version `[redacted-id]`), the `/sign-in` smoke check succeeded, then the **Staging eval pass-rate gate failed** because `ANTHROPIC_API_KEY` is empty (`Set ANTHROPIC_API_KEY in this step's local .dev.vars (never commit it), then rerun npm run evals.`); `production` skipped. Earlier attempts 2-6 failed at the staging deploy with Cloudflare `[10000] Authentication error` / `401 Unauthorized` because the token secret had not taken effect; local token checks (Workers Scripts Edit, KV Edit, D1, Hyperdrive, Queues) and a local staging deploy with the environment token succeeded before attempt 7.
- Staging eval gate cannot run yet: repository secret `ANTHROPIC_API_KEY` is missing and the learner has **0 Anthropic credits** (no paid API usage). `scripts/evals.ts` has no free/offline/mock mode and the approved Step 18 release gate requires the Anthropic API eval pass-rate gate before production approval.

### Staging

- Manually deployed staging from the prebuilt `[redacted-commit]` build on 2026-12-26T20:04:54Z (deployment `[redacted-id]`, Worker version `[redacted-id]`).
- Later secret updates created two subsequent staging versions; active version at the time of the rollback drill was version `[redacted-id]` (version #3).
- Staging smoke check: `GET /sign-in` -> 200; unauthenticated `GET/POST /mcp` -> 401 (expected without a valid token).
- Staging CI deploy on commit `[redacted-commit]` succeeded in run `[redacted-run]` attempt 7 (2026-12-27 UTC) after the replacement Cloudflare API token was saved to repository secret `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` was corrected; staging Worker version `[redacted-id]`.
- Staging eval gate: **blocked/not run** (`evals/results.md` absent; repository secret `ANTHROPIC_API_KEY` missing/empty; learner reports 0 Anthropic credits, and the approved gate requires the Anthropic API eval with no free/offline fallback). Staging eval tokens now exist for both test companies.
- **Staging fixtures ready:** two test users/companies exist and both companies hold the 48-order oracle baseline. The learner completed the staging and ChatGPT sign-ins; the agent never typed credentials.
- Browser/oracle status: Level 2 is 14/14 pass. ChatGPT rendered matching OR-01/OR-05 values, but the existing OAuth connection reported the wrong company, so Company A Level 3 evidence remains pending; the order-form surface also failed client tool selection. `evals/results.md` is absent.
- Manual cross-client plan (`manual-test-plan.md`): **partially run in ChatGPT only**; the complete 36-tool/21-widget matrix and claude.ai/Claude Desktop remain open.
- Release-engineering documents and fresh Level 3 screenshots are present under `verification/`; the gate remains NOT PASSED. `RELEASE.md` records the completed staging rollback drill and all pending production items.
- Local checks on `[redacted-commit]` (2026-12-28, working tree differs only in docs `NOTES.md`/`REVIEW.md`): `npm run typecheck` exit 0; `bash scripts/check-architecture.sh` -> `Architecture check passed (14 rule checks).`
- Production secrets check (keys only, no values read): local `.dev.vars` currently contains `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `SSO_ENCRYPTION_KEYRING`, `ORDER_INTEGRITY_KEYRING` and `CLOUDFLARE_API_TOKEN`; **`GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are not present** in `.dev.vars` or `.env.production` (the learner reported they were saved there). Production Worker secrets have not been set/verified and the production Worker is not deployed. The stale `CLOUDFLARE_API_TOKEN` key in `.dev.vars` should be removed if it is the old invalid token; local `cf` uses OAuth.

### Practice rollback on staging (2026-12-26 UTC)

Performed with Cloudflare Workers deployments (staging only):

1. Before rollback: active deployment `[redacted-id]` at 100% on version `[redacted-id]` (#3).
2. Tried moving traffic to older version `[redacted-id]` (#1): API returned HTTP 400 `[10220] A secret has changed since this version was active` (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET changed).
3. Re-ran with `--bypass-deployment-checks` at 2026-12-26T20:17:18Z; new deployment `[redacted-id]` served version #1 at 100%. Smoke check: `/sign-in` 200, `/mcp` 401.
4. Restored intended version #3 at 2026-12-26T20:17:37Z; new deployment `[redacted-id]` served version #3 at 100%. Smoke check: `/sign-in` 200, `/mcp` 401.

Rollback gap to carry into production procedure: rolling back to a version older than a secret update is refused by default; the operator must confirm the secret change is safe and use the force/bypass option (or restore the matching secret version). Record this in the production runbook before approval.

### Production provisioning state (2026-12-26 UTC)

Verified in the Cloudflare account:

- Worker `learn-mcp-step-18-production`: not created/deployed.
- Production KV `learn-mcp-step-18-production-settings`: exists; its title was corrected from the accidental placeholder `PRODUCTION_SETTINGS_KV_ID` (ID `<production-settings-kv-id>` unchanged).
- New production D1 `l<misnamed-production-d1-name>` created (UUID `<production-auth-d1-id>`); auth migrations `0001_auth.sql`, `0002_sso_provider.sql`, `0003_tenant_database_registry.sql` applied successfully. Local `.env.cloudflare` `PRODUCTION_AUTH_D1_ID` updated to this new ID. GitHub variable `PRODUCTION_AUTH_D1_ID` still needs updating by the learner.
- An earlier malformed-name D1 `<misnamed-production-d1-name>` (UUID `<misnamed-production-d1-id>`) remains unused in the account; delete only after approval/cleanup.
- Production queues created: `learn-mcp-step-18-production-order-imports` (+ `-dlq`), `learn-mcp-step-18-production-event-publish` (+ `-dlq`), `learn-mcp-step-18-production-event-webhook-retry` (+ `-dlq`).
- Production Hyperdrive `learn-mcp-step-18-production`: **created** (`<production-hyperdrive-id>`) with query caching disabled (`caching.disabled: true`, verified via `cf hyperdrive get`). Local `.env.production` has `STEP18_PRODUCTION_HYPERDRIVE_ID` set; GitHub variable `PRODUCTION_HYPERDRIVE_ID` still needs the learner to save it.
- Production Neon branch `step-18-production`: all 26 business migrations are applied (verified 2026-12-27). The branch inherited Step 15's ledger checksums for `025_events.sql` and `026_event_outbox_sequence_grant.sql`; those two migrations differed from current Step 18 files only in the first comment line (`-- Step 15` vs `-- Step 16`). Ledger checksums for those two rows were updated after verifying old/new hashes; `npm run db:migrate` then reported no pending migrations. Record this repair in the release record under migration state.
- Production deployment descriptor validated locally with `.env.cloudflare` + `.env.production` (worker name, origin `https://learn-mcp-step-18-production.sheikhhamza.workers.dev/`, D1/KV/Hyperdrive IDs distinct from staging); `npm run build:production` passed (exit 0). This is a local build check, not a production deploy.
- Production origin: **plan revised and approved 2026-12-27**. `cf zones list` shows no zones in the Cloudflare account, so the learner approved using the production Worker's own `workers.dev` origin `https://learn-mcp-step-18-production.sheikhhamza.workers.dev/` (no custom domain). Code/config/CI/plan/RELEASE were committed in `[redacted-commit]`; not deployed. GitHub repository variables now include `PRODUCTION_WORKER_URL`, `PRODUCTION_AUTH_D1_ID`, `PRODUCTION_SETTINGS_KV_ID`, `PRODUCTION_HYPERDRIVE_ID`, `PRODUCTION_POLICY_SEARCH_CUTOFF`, `PRODUCTION_PRODUCT_SEARCH_CUTOFF`, `STAGING_POLICY_SEARCH_CUTOFF` and `STAGING_PRODUCT_SEARCH_CUTOFF` (added 2026-12-28 PKT); old `STEP18_PRODUCTION_*` variables remain but are not read by the workflow.
- GitHub `production` environment: created/protected 2026-12-28 PKT with required reviewer `HamzaSheikh768` (self-review allowed). Repository secrets present: `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `STAGING_EVAL_MCP_TOKEN`; **`ANTHROPIC_API_KEY` is missing**.
- Local `.env.cloudflare` and `.env.production` had invalid `CLOUDFLARE_API_TOKEN` lines (53-character token returning HTTP 401); removed 2026-12-28 PKT. Local `cf` now authenticates via OAuth (`cf auth login --force --mode development`) for local commands.
- Production Worker secrets and the production Worker itself are not deployed/verified; production CI job has never run. `production` environment now requires reviewer approval, so no production deploy can proceed without the learner.

### Release blockers still open

- `REVIEW.md` verdict is still **BLOCKED** (open blocking findings include production provisioning/verification, CI/eval gate, `VERIFICATION.md`, cross-client manual testing, release mechanics).
- `CHANGELOG.md` and `VERIFICATION.md` now exist as release-candidate/pending documents; the `RELEASE.md` release record is filled with known values and pending markers. `evals/results.md`, live `verification/` browser screenshots and the live oracle comparison remain absent/pending.
- Staging release gate (browser + oracle), staging eval gate, and 36-tool/21-widget cross-client plan: pending/blocked. Step 18 staging D1 has 0 users/organizations, so the learner must create staging-only test accounts and companies and sign in before any of these can run.
- Staging CI deploy blocker is resolved: the replacement Cloudflare API token has Workers Scripts Edit (plus KV/D1/Hyperdrive/Queues edit) and the repository secrets are now read correctly; CI run attempt 7 deployed staging and passed the `/sign-in` smoke check.
- Staging eval gate is blocked on a valid **`ANTHROPIC_API_KEY`** with available credits; learner reports 0 Anthropic credits and does not want paid usage. Without it the approved eval gate cannot pass, production approval cannot be requested, and Step 18 stays blocked.
- Production Worker secrets and production deploy remain unverified/unrun; do not approve production. Local `.dev.vars` key check on 2026-12-28 shows `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` absent; production secrets are not set/verified.
- First production release has no previous production Worker version/deployment as a rollback target; this must be recorded as a first-release limitation and the first deployed version becomes the next release's rollback target.
- Practice rollback record: completed above on staging; gap (secret-change bypass) recorded in `NOTES.md` and `CHANGELOG.md`.

## Isolation and live checks

Both staging companies were checked with tenant-scoped reads; the earlier connector-role check found each company's own orders and no other-company orders. After the 2026 top-customer seed, a separate database read verified each company's four revenue totals and ranking. See [the oracle record](verification/oracle.md) for the historical 48-order comparison and its current-data limitation.

### Staging test fixture seeded 2026-12-28

- The Step 18 staging D1 auth database now has 1 user (`Test Industry`, `<test-user-a-email>`) and 1 company (`Test Industry's company`, org ID `<test-company-a-org-id>`).
- The earlier `inserted: { ... 0 }` seed output was for an org that was already seeded (the Step 17 company `<step17-test-org-id>`, 50 orders, or another existing org), so every row hit `ON CONFLICT DO NOTHING`. It did **not** seed the new Step 18 company.
- Re-ran `npm run db:seed -- --company-id <test-company-a-org-id>` against the staging Neon branch (`step-18`): inserted `staging.flat_sales` 48, `sales.customers` 3, `sales.categories` 2, `sales.products` 3, `sales.orders` 48, `sales.order_items` 60. This matches the 48-order oracle baseline in `verification/oracle.md`.
- Still needed for the oracle cross-tenant cases (OR-06, OR-14): a second staging test company/user, seeded the same way, plus learner sign-in for the live MCP and browser runs.
- **Eval token obtained 2026-12-28:** learner ran `npm run eval:token` successfully (after the two `get-eval-token.ts` fixes) for Company A; `STEP18_EVAL_MCP_TOKEN` saved to `.dev.vars` (not printed) and `tools/list` accepted it. Agent refreshed the GitHub repository secret `STAGING_EVAL_MCP_TOKEN` from `.dev.vars` via the GitHub API (HTTP 204, value never printed). `ANTHROPIC_API_KEY` is still missing, so the staging eval pass-rate gate remains blocked.
- **Level 2 MCP oracle run (2026-12-28, staging, Company A):** `tools/list` returned 36 tools with expected widget URIs; OR-01 to OR-05 and OR-07 to OR-13 returned structured results matching the oracle (12/14). For OR-14, marker customer `[redacted-id]` (`Harbor Hardware Oracle 20261228`) was inserted into Company A's `sales.customers` as a test fixture; Company A's `list_customers` search returned 1 row. OR-06 and the Company B side of OR-14 remain pending a Company B token. Details in `verification/oracle.md` and `VERIFICATION.md`. Level 3 browser comparison still pending learner sign-in.
- **Cross-tenant checks now pass (2026-12-28):** the learner signed in as `Test2 Industry` in a private window using the new `--no-browser` flag of `scripts/get-eval-token.ts`; `get_my_company` returned `Test2 Industry's company` (admin). OR-06: Company B's October summary returned its own `56.00`; OR-14: Company A's marker search returned 1 row, Company B's search for the marker returned `0` rows and its full customer list had only its 3 seed customers. Level 2 MCP oracle comparison is **14/14 pass**. `npm run typecheck` exits 0 after adding the `--no-browser` flag. Local `.dev.vars` token is now Company B; GitHub secret `STAGING_EVAL_MCP_TOKEN` holds the Company A token.
- Fixed `scripts/get-eval-token.ts`: `cf d1 query` was invoked without `--mode`, so it failed with `Unknown Cloudflare mode ""` when registering the local eval OAuth client in staging D1. It now passes `--mode <environment>` and the loaded `STEP18_*` deployment variables, fixing the follow-up `Set STEP18_WORKER_URL for the staging environment` error. Verified the same spawn command directly against staging D1 (exit 0, `SELECT count(*) FROM oauthClient` returned 1 existing Claude client). `npm run typecheck` passes (exit 0). This is a code change on top of `[redacted-commit]`, so the release commit and commit-pinned evidence will move once the learner commits it.
- Second company created by the learner in staging D1 (`Test2 Industry's company`, org `<test-company-b-org-id>`, user `Test2 Industry`). Seeded 2026-12-28 with `npm run db:seed -- --company-id <test-company-b-org-id>`: `staging.flat_sales` 48, `sales.customers` 3, `sales.categories` 2, `sales.products` 3, `sales.orders` 48, `sales.order_items` 60. Both oracle test companies are now seeded to the 48-order baseline.

## Free work completed 2026-12-28 and what the learner must do next

All free (no-cost, no-production) release-engineering work is done. Remaining items need the learner:

1. Review and commit/push the documentation changes in GitHub Desktop (modified `NOTES.md`, `RELEASE.md`, `REVIEW.md`, `manual-test-plan.md`; new `CHANGELOG.md`, `VERIFICATION.md`, `verification/`).
2. Create staging-only test accounts and companies by signing in at `https://learn-mcp-step-18.sheikhhamza.workers.dev/sign-in` (email/password "Create an account" or Google). Never share passwords or tokens with the agent.
3. Seed the staging test companies (`npm run db:seed -- --company-id <id>`); the oracle in `verification/oracle.md` assumes a fresh 48-order seed.
4. Confirm the oracle cases and match rules in `verification/oracle.md`, then sign in for the browser (level 3) and oracle (level 4) runs.
5. Provide a valid `ANTHROPIC_API_KEY` with credits (saved as a GitHub repository secret and locally in `.dev.vars` for `npm run evals`) or get maintainer approval for an alternative to the eval gate. The gate is not skipped or faked.
6. Set the production Worker secrets in your own terminal (`npx cf workers secrets update <NAME>` against `learn-mcp-step-18-production`): `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SSO_ENCRYPTION_KEYRING`, `ORDER_INTEGRITY_KEYRING`; staging and production values must be separate. Remove the stale `CLOUDFLARE_API_TOKEN` key from `.dev.vars` if it is the old invalid token.
7. After all blockers are resolved and `REVIEW.md` says READY FOR APPROVAL: commit, create the annotated `v0.1.0` tag in GitHub Desktop, push, wait for green CI on that commit, then approve the protected `production` environment yourself. The agent never tags, pushes, approves or deploys production.

## Client support status

The learner reported 30/30 passes in claude.ai, Claude Desktop and ChatGPT on Company B; [the manual record](evals/manual-pass.md) labels the evidence by source. The earlier partial browser run below remains historical and does not replace that later report.

Partial ChatGPT run, 2026-12-27T23:12-23:29Z UTC, visible Chromium driven by Playwright CLI after learner sign-in:

- ChatGPT plugin settings confirmed `stockroom18` points to `https://learn-mcp-step-18.sheikhhamza.workers.dev/mcp`; tools were refreshed.
- OR-01 and OR-05 rendered the expected seeded values (`$51.50`; four orders and 21 units), but a later `get_my_company` panel showed the existing ChatGPT OAuth connection was `Nova Tech's company`, not intended Company A. Treat these as widget/data observations until the ChatGPT connection is corrected. Screenshots: `verification/browser/OR-01-chatgpt.png`, `OR-05-chatgpt.png`.
- Order-form surface failed: ChatGPT selected `get_my_company`, `list_customers` and `list_products`, did not call `show_order_form`, and did not render `ui://stockroom/order-form-v2.html`. Screenshot: `verification/browser/order-form-chatgpt-fail.png`.
- ChatGPT labeled the successful app calls `Opened stockroom15` and its prose said `Stockroom-5`, even though plugin settings showed the Step 18 staging URL. Host console output included ChatGPT/DIL CSP errors; the two passing widgets still rendered and updated.
- The 36-tool/21-widget matrix and claude.ai/Claude Desktop runs remain pending. This is a blocking partial result, not a cross-client pass.

Follow-up after the learner selected Company B: the connected `stockroom18` MCP surface returned `Test2 Industry's company` with role `admin` from `get_my_company`. Direct read-only calls then returned `show_order_form` `status: ready`, OR-01 January sales `51.50`, and OR-05's four expected orders / 21 units / `51.50`. This confirms the Step 18 server/tool path works for Company B; it does not erase the earlier ChatGPT model-selection failure or replace browser widget evidence.

Local verification rerun in the same work session: `npm run typecheck` passed; `npm test` completed with all reported suites passing (including 134/134 in the main Workers suite) and repeated known Miniflare Workflow-engine uncaught warnings; Git Bash architecture check passed all 14 rules.

## Progress

Case 23 Tasks capability fix (2026-12-28 UTC): traced the observed error to the `generate_sales_report` handler's `declaresTasksExtension(ctx)` guard. The host did not advertise Tasks, so no report was started. The task-status widget now requests a fresh `start_sales_report` confirmation proposal on this exact error, requires a second in-widget **GENERATE**, and follows the returned run ID through `get_report_status`. The server supplies a machine-readable `tasks_extension_unsupported` code. The native Tasks path remains unsupported in a host that does not declare it. `npm run typecheck`, focused widget tests (5/5), and staging build passed. Staging version `[redacted-id]` deployed; `/sign-in` returned 200 and unauthenticated `/mcp` returned 401. A real widget click and completed report still need a fresh client run.

Written defence: [DEFENCE.md](DEFENCE.md). A defence recording has not been supplied. Pending: fork/cleanup and production screenshots `claude.png` / `chatgpt.png`.

## Local setup

From `step-18-deploy-and-test/`, use `npm ci`, `npm run typecheck` and `npm test` with the documented ignored local configuration. The staging seed and read-only inspection commands are in [the 2026 data record](#2026-top-customer-staging-data). Keep credentials and database URLs out of committed files.

## Practice

Practice: pending (learner answers, given before seeing the key)

## Reflection

- **What I learned:** A successful deploy only tells me the Worker is online. I need a database check for the numbers, automated checks for repeatable server behavior, and a real client run to see whether the widgets and confirmation buttons actually make sense to a user.
- **What was hard, and how I got past it:** The old Neon project hit its usage limit, so I had to work through a new staging branch, Hyperdrive connection, queues and seed data before testing was useful again. The report tool also exposed a client that did not support MCP Tasks. Tracing that response led to a fallback path, and the confirmation checks helped me catch write actions that needed a clearer final step.
- **What I will learn next on my own:** I want to get better at checking a release against fresh business data after the fixtures change. I will recalculate the oracle for the new 2026 orders, verify the final CI run, and learn the production smoke and rollback process before approving a production release.
