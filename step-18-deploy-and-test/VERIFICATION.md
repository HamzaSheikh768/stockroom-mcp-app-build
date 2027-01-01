# Verification: Stockroom MCP server, Step 18 release gate, 2026-12-28, commit [redacted-commit]

**Release candidate commit:** `[redacted-commit]` on `main` (approved 2026-12-27 production `workers.dev` revision; bootcamp `step-18-deploy-and-test/README.md` unchanged).  
**Staging Worker:** `learn-mcp-step-18` at `https://learn-mcp-step-18.sheikhhamza.workers.dev/`, current locally deployed version `[redacted-id]` (earlier CI run `[redacted-run]` attempt 7 deployed `[redacted-id]`).  
**Production Worker:** `learn-mcp-step-18-production` is **not deployed**; production smoke evidence does not exist.

**2027-01-01 staging gate update:** The fixed local `scripts/evals.ts` run passed against the live Step 18 staging Worker: 36 tools, 21 widget resources, 30 metadata checks and five read-only calls. January now has 54 orders in Company A; `list_orders` and `answer_business_question` agree on that count. The gate checks first-page pagination and cross-tool consistency instead of assuming the historical four-order January seed. See [evals/results.md](evals/results.md). The independent 48-order seed oracle below is historical and needs a new comparison for the current dataset. GitHub CI has not yet run this code change, so the release gate remains pending.

**Latest manual client update (2026-12-28 UTC):** The learner reports **30/30 PASS in claude.ai, 30/30 PASS in Claude Desktop, and 30/30 PASS in ChatGPT with Company B**. Fifteen claude.ai screenshots were supplied; Claude Desktop and new ChatGPT screenshots were unavailable. Outcomes and evidence provenance are recorded in [the 30-case manual matrix](evals/manual-pass.md). These are learner-verified manual results, not automated evals or an independent agent replay. The full 36-tool / 21-widget plan, deterministic CI gate, and production release remain open.

**Case 23 report fallback update (2026-12-28 UTC):** The learner's ChatGPT result after confirming `generate_sales_report` was “This client does not declare the MCP Tasks extension.” The server intentionally requires Tasks capability for a native task handle. The task-status widget now recognizes that specific response, requests a fresh `start_sales_report` proposal with the same year and idempotency key, requires a separate **GENERATE** confirmation, and polls `get_report_status` after receiving a run ID. The server response also has structured code `tasks_extension_unsupported`. Local typecheck, 5/5 focused widget tests and staging build passed. Staging version `[redacted-id]` deployed; live `/sign-in` returned 200 and unauthenticated `/mcp` returned 401. **A client-rendered fallback click and completed report have not yet been observed. Native Tasks remains unsupported when the client does not declare it.**

**Release gate status: NOT PASSED in CI yet.** The free deterministic staging MCP gate passed locally on 2027-01-01 after the token was refreshed and the fixed seed-count assertion was replaced with live cross-tool consistency. This code change still needs a CI run on a release commit. The historical CI run below predates this change and failed because the old script required `ANTHROPIC_API_KEY`; that dependency has been removed. A historical [30-case direct ChatGPT connector run](evals/chatgpt-connector-run.md) under Company A returned 7 non-error results and 23 errors; it did not observe prompt selection or widget rendering. The learner has since reported the 30-case manual pass in all three clients, but the complete browser check and production release remain pending. Production must not be approved or deployed.

**Staging recovery update (2026-12-28 UTC):** a new Neon `step-18` branch has all 26 migrations and both staging test companies seeded at 48 orders each. A new cache-disabled Hyperdrive configuration and six recreated staging queues are bound to the redeployed staging Worker version `[redacted-id]`. Connector-role SQL confirms 48 own orders and 0 cross-tenant orders per company; `/sign-in` is HTTP 200 and unauthenticated `/mcp` is HTTP 401. The learner reports updating GitHub Actions `STAGING_HYPERDRIVE_ID`; this still needs a CI run to verify. The authenticated staging gate, policy/product embeddings and cross-client UI checks have not been rerun. Historical failures below refer to the old Neon project and old CI script.

**ChatGPT connector rerun (2026-12-28 UTC):** 30 direct plugin cases were attempted on Company B after recovery; see [evals/chatgpt-connector-rerun.md](evals/chatgpt-connector-rerun.md). Core sales calls succeeded, but prompt selection and widget rendering were not observed. Several writes completed without a confirmation response visible to the agent. Local widget confirmation controls are being updated; the deployed ChatGPT widget must be rechecked after the next staging build/deploy. Do not count this as a completed 30-prompt manual pass.

**Staging widget redeploy (2026-12-28 UTC):** local widget controls were updated and deployed to staging version `[redacted-id]`. Focused widget-surface tests passed 4/4; typecheck and widget build passed. `/sign-in` returned 200 and unauthenticated `/mcp` returned 401 after deploy. The built bundle contains the confirm button labels. Actual ChatGPT widget rendering and clicks remain unverified; no production deployment occurred.

**Widget confirmation correction (2026-12-28 UTC):** staging version `[redacted-id]` forces two-call confirmation proposals for widget-linked writes, including the policy PUBLISH tool. Focused confirmation/policy tests passed 28/28, widget-surface tests 4/4, and typecheck/build passed. Live ChatGPT plugin tests confirmed `CLEAR` wrong-word refusal and successful correct-word clear, plus no first-call writes for `UPDATE`, `CREATE`, and `PUBLISH`. The [post-fix 30-case direct run](evals/chatgpt-post-fix.md) had 28 non-error first responses and two expected synthetic-ID not-found results. Full `npm test` is **not green**: after 145 Workers tests and four database integration tests passed, the import integration phase stalled locally and was stopped. No actual ChatGPT/Claude widget clicks or Claude client prompt runs were observed.

The isolated import test's verbose log reached migration completion, fixture completion and import recovery before the local run was stopped. The ignored `.env.test` owner URL now uses the direct Neon host, and a connector `SELECT 1` passed. This is an incomplete local test result, not an import test pass.

| Level | What ran | Result | Evidence |
| --- | --- | --- | --- |
| 1. Source code | `npm run typecheck`, `bash scripts/check-architecture.sh` locally on `[redacted-commit]` (2026-12-28); CI job `test` on the same commit | **Pass**: typecheck exit 0; `Architecture check passed (14 rule checks).`; CI architecture and typecheck steps passed | CI run `[redacted-run]` attempt 7 (`test` job `[redacted-run]`), [ARCHITECTURE.md](ARCHITECTURE.md) |
| 2. Automated tests | CI `test` job: unit, integration and cross-tenant tests on `[redacted-commit]`; staging eval pass-rate gate in CI; staging level 2 MCP oracle calls with Company A and Company B tokens | Tests **pass** (CI job success). **Level 2 MCP oracle: 14 of 14 cases pass** (structured results match oracle; widget URIs declared match expected; cross-tenant OR-06/OR-14 pass with a Company B token). **Eval gate failed/blocked**: `ANTHROPIC_API_KEY` is empty; `evals/results.md` absent; no eval pass rate exists | CI run `[redacted-run]` attempt 7 (`test` job `[redacted-run]`, `staging` job `[redacted-run]`); [evals/README.md](evals/README.md); [verification/oracle.md](verification/oracle.md) |
| 3. Browser | Real-browser check on staging with signed-in test users | **Partial / blocking failure**: ChatGPT OR-01/OR-05 rendered matching seeded values, but `get_my_company` revealed the existing ChatGPT connection was `Nova Tech's company`, not intended Company A. The order-form prompt also selected the wrong tools and rendered no order-form MCP App. | [verification/browser/README.md](verification/browser/README.md), `OR-01-chatgpt.png`, `OR-05-chatgpt.png`, `order-form-chatgpt-fail.png` |
| 4. Domain | Oracle comparison against independently derived answers on staging | **Level 2 MCP 14/14 pass. Level 3 ChatGPT rendered 2 matching oracle values, but they are not accepted as Company A evidence until the client connection is corrected.** | [verification/oracle.md](verification/oracle.md) |

## Level 1: source code

Run from `step-18-deploy-and-test/` on the release candidate (working tree differs only in learner/agent documentation files `NOTES.md` and `REVIEW.md`; source and config match `[redacted-commit]`):

```text
$ npm run typecheck
Exit 0. Generated Workers binding types and passed TypeScript checking.
$ bash scripts/check-architecture.sh
ok [R1] ... ok [R7] tool inputs omit orgId, companyId and userId
Architecture check passed (14 rule checks).
```

CI run `[redacted-run]` attempt 7 on `[redacted-commit]` (https://github.com/HamzaSheikh768/stockroom-mcp-app-build/actions) ran the same architecture check and typecheck in job `test` (`[redacted-run]`) and both passed. `git diff --quiet [redacted-commit] -- step-18-deploy-and-test/README.md` exits 0.

## Level 2: automated tests and staging MCP gate

Current working tree: `scripts/evals.ts` performs deterministic direct staging MCP checks with a test-user token and no paid model API. Local typecheck and the 2027-01-01 live staging gate pass; [evals/results.md](evals/results.md) records the result. The current January count is 54, so this gate now validates pagination and agreement between two read-only tools rather than the historical four-order seed count. Run the updated CI workflow after the learner commits and pushes this change. Record the 30 natural-language client cases separately in `evals/manual-pass.md`; recheck the independent business oracle against current staging data.

The following CI result is historical evidence for commit `[redacted-commit]` and the former Anthropic API script:

**CI tests: pass on `[redacted-commit]`.** Job `test` (`[redacted-run]`) succeeded in run `[redacted-run]` attempt 7 (2026-12-27 UTC): steps `Architecture check`, `Typecheck`, and `Unit, integration and cross-tenant tests` all completed with `success`. The earlier full local `npm test` evidence from the review record was not re-run as a separate local command for this commit; the CI job is the commit-pinned result. The Miniflare Workflow-engine warnings noted in the review record during local tasks tests remain a known observation (tests pass, exit 0) and are not claimed as investigated here.

**Staging eval gate: failed / blocked.** CI job `staging` (`[redacted-run]`) steps `Build widgets and build staging once`, `Deploy the staging prebuilt output` and `Smoke check staging sign-in` all succeeded (Worker version `[redacted-id]`). Step `Staging eval pass-rate gate` failed with:

```text
Set ANTHROPIC_API_KEY in this step's local .dev.vars (never commit it), then rerun npm run evals.
```

The repository secret `ANTHROPIC_API_KEY` is missing/empty and the learner reports 0 Anthropic credits with no paid usage. `scripts/evals.ts` calls the Anthropic API and has no free/offline/mock mode; the eval gate was not skipped, disabled or faked. `evals/results.md` does not exist. `STAGING_EVAL_MCP_TOKEN` is saved as a repository secret but is not readable by the agent and cannot be verified while staging has no users.

## Level 3: the running app in a browser

On 2026-12-27 UTC the learner signed in to staging and ChatGPT; the agent never typed a password or secret. ChatGPT plugin settings showed the exact Step 18 staging MCP URL. Playwright drove the real ChatGPT plugin: OR-01 rendered `ui://stockroom/sales-chart.html`, then an interactive widget reload for January returned one row and `$51.50`; OR-05 rendered `ui://stockroom/orders-table.html` with four expected rows, 21 units and `$51.50`. The values match the seed oracle, but a later `get_my_company` panel proved the existing ChatGPT OAuth connection was `Nova Tech's company`, not intended Company A, so these are widget/data observations rather than accepted Company A evidence.

The same run found a blocker: the explicit read-only order-form prompt did not select `show_order_form`. ChatGPT called `list_customers` and `list_products`, rendered their generic widgets, and synthesized a local form labeled for `Nova Tech's company`; `ui://stockroom/order-form-v2.html` never rendered. ChatGPT also displayed stale `Opened stockroom15` / `Stockroom-5` labels even though its settings showed the Step 18 URL. Host console output included ChatGPT/DIL CSP errors, though the two passing widgets rendered and updated. See the [browser evidence folder](verification/browser/README.md). The full client/tool/widget matrix is still open.

After the learner selected Company B, the connected MCP surface independently returned `Test2 Industry's company` / `admin` from `get_my_company`. Direct calls returned `show_order_form` `status: ready`, OR-01 January sales `51.50`, and OR-05's four expected orders / 21 units / `51.50`. That narrows the earlier order-form failure to the ChatGPT client/model selection path, not the server tool handler. A fresh browser rerun under the confirmed Company B connection is still required.

## Level 4: business oracle

**Oracle answers prepared from seed data; level 2 live comparison 14/14 pass on staging; Level 3 ChatGPT OR-01 and OR-05 pass.** On 2026-12-28 the learner obtained staging eval tokens with `npm run eval:token` for Company A (`Test Industry's company`, org `<test-company-a-org-id>`) and, using `--no-browser` and a private browser window, for Company B (`Test2 Industry's company`, org `<test-company-b-org-id>`), and the agent called the staging `/mcp` endpoint directly. `tools/list` returned 36 tools; declared widget URIs matched the expected ones; OR-01 to OR-05 and OR-07 to OR-13 returned structured results identical to the oracle for Company A, and OR-06/OR-14 passed cross-tenant checks with the Company B token. The later ChatGPT run matched OR-01 and OR-05 in rendered widgets but exposed the order-form/client-label defects recorded above. Other Level 3 and cross-client cases remain pending. No eval pass rate is claimed.

## What failed and what changed

- CI attempts 2-6 on `[redacted-commit]` failed at the staging deploy with Cloudflare `[10000] Authentication error` / `401 Unauthorized`; after the replacement Cloudflare API token was saved to the repository secret, attempt 7 deployed staging and passed the `/sign-in` smoke check. No code or config changed for this fix.
- Attempt 7 failed only at the staging eval gate because `ANTHROPIC_API_KEY` is empty. No eval results were fabricated and the gate was not bypassed.
- Staging D1 was initially empty; the learner created two staging test users/companies and both were seeded with the oracle baseline. The learner then completed the browser sign-ins.
- The first ChatGPT Level 3 run passed OR-01/OR-05 but exposed the order-form tool-selection and stale-label defects described above.
- No source, schema, widget, workflow or deployment configuration changed in this evidence update.

## What this does not prove

- It does not prove the staging eval gate passes; that required check is open.
- It proves only the recorded ChatGPT OR-01/OR-05 widget paths; the order-form path failed and the other widgets/tools remain unverified in a browser.
- It does not prove cross-client support in claude.ai or Claude Desktop, or the full ChatGPT surface; the 36-tool / 21-widget manual plan is incomplete.
- It does not prove production readiness: production secrets, production migrations runtime behavior, production deploy, production smoke and post-release watch have not been verified, and production must not be approved while blocking findings remain.
- It does not prove behavior at real customer data volumes or cover clients/browsers outside the chosen level 3 set.
