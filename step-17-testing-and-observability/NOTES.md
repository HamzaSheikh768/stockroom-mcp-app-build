Live server: https://learn-mcp-step-17.sheikhhamza.workers.dev/mcp

# Step 17 notes — Testing, Evals and Observability

Route: On my own  
Hours: 5
Time spent: Read the Step 17 README and linked lessons, wrote and reviewed the implementation plan, fixed issues found during testing, and manually tested all 30 prompts in Claude.ai, Claude Desktop, and ChatGPT. I also built the automated tests, added architecture and observability checks, deployed the Worker, and saved the verification evidence.

## Plan

1. Give Step 17 its own staging resources and move the test fixtures to its Neon branch.
2. Run unit and integration tests with Workers bindings and check MCP access as two test users.
3. Define the architecture boundaries and wire the checker and tests into CI.
4. Run the 30-prompt client pass, fix the confirmation widget, and capture staging telemetry.
5. Record the four verification levels and compare the chosen oracle cases with independent seed-data answers.

## Done When

- [x] Step 17 staging Worker, Neon branch, and Hyperdrive config set up with isolated resources.
- [x] Typecheck and all 14 architecture checks passed locally. A deliberate driver import failed R1 and was reverted.
- [x] Full local `npm test` passed 159 tests in 23 files, including authenticated MCP and tenant isolation.
- [x] Push workflow configured for the architecture check, typecheck, and full test suite.
- [x] Learner-reported final manual pass reached 30/30 in Claude.ai, Claude Desktop, and ChatGPT.
- [x] Step 17 deployed with its scheduled trigger. Claude.ai tool calls appeared in live logs, trace queries, and metrics.
- [x] Claude.ai browser smoke run rendered all 13 read-only widgets with explicit tool prompts and usable inputs.
- [x] First GitHub Actions run for the submitted commit captured.
- [ ] Independent oracle answers and match rules recorded, followed by MCP comparison and browser verification as two staging test users.
- [x] Final commit, evidence, and `step-17-done` tag reviewed for submission.

## IN MY WORDS

Step 17 adds checks at several points in Stockroom. The architecture script catches forbidden code patterns. The automated tests exercise runtime behavior and authenticated tenant boundaries. The browser run shows which widgets actually appear in Claude.ai, and Cloudflare telemetry links a tool call to its server-side trace. The final business check still needs expected answers worked out independently from the seed data.

## Build and decisions

- Use Vitest with Cloudflare's Workers runtime for binding-aware tests. The suite covers audit records, observability spans, the widget surface, database integration, OAuth, and cross-tenant MCP behavior.
- Log each MCP tool call with the tool name, pseudonymous company and user identifiers, request ID, duration, result, and error type when present. Use custom spans for tool calls, database transactions, queues, workflows, and scheduled recovery. [Observability guide](OBSERVABILITY.md)
- Keep business transactions and tenant setup in `src/postgres.ts`. The report helper uses repeatable read and a 120-second statement timeout. The ordinary helper uses read committed and a 10-second timeout. The import path can use savepoints. [Architecture rules](ARCHITECTURE.md)
- Run architecture, typecheck, and `npm test` on every push through the Step 17 workflow. CI uses a disposable Postgres service. [CI workflow](../.github/workflows/step-17-testing.yml)
- Keep retrieval evals in their existing suite. The Step 17 eval runner measures tool and widget selection, and its connector phase limits access to tools with `readOnlyHint: true`. Client widget rendering was checked separately. [Eval setup](evals/README.md)

## Deployed fixes

- The first copied configuration pointed to Step 16's Hyperdrive and Neon resources. Step 17 was moved to its own Neon branch and Hyperdrive configuration with caching disabled. The test company was seeded and the staging read tools returned its data.
- The `create_customer` confirmation panel hid the required confirmation word input when the tool also had form fields. The shared tool panel now renders the confirmation input alongside fields for non-policy confirmation tools. The rebuilt staging widget exposed the input, and the learner reported a successful customer creation on retest.
- Worker version `691d8cbe-2080-46bb-bd6d-942eb8dcef0d` deployed with its queues, workflow, and five-minute scheduled trigger. An earlier attempt had hit the account's cron limit. The latest deployment output confirmed the trigger.
- Live tail captured `get_sales_summary` at 1,558 ms and `get_company_settings` at 1,844 ms. Both returned `ok`. The sales trace recorded 27 spans and zero trace errors. [Deployment telemetry](OBSERVABILITY.md#staging-telemetry-check)

## Tests

| Command | Result |
| --- | --- |
| `npm run typecheck` | Passed |
| `bash scripts/check-architecture.sh` | All 14 checks passed |
| `npm test` | Exit 0, 159 tests across 23 files |
| `npm run evals` | Automated score skipped. The attempted run returned Anthropic HTTP 401, and Claude API credits were unavailable. |

The full local test run completed successfully after an earlier run stopped during sales integration. The Tasks suite printed Miniflare Workflow warnings and passed all three assertions. [Suite-by-suite evidence](VERIFICATION.md#level-2-automated-tests-and-evals)

### Architecture check — deliberate failure

A temporary runtime `pg` import in `src/company.ts` made the checker exit 1:

```text
ARCHITECTURE VIOLATION [R1] runtime pg imports belong in src/postgres.ts
  src/company.ts:1
Architecture check failed (14 rule checks).
```

The edit was reverted, the file hash matched the original, and the checker passed again. A later repeat in `src/sales.ts` also failed R1 and was reverted. Separate missing-folder and failed-search probes each exited 2. [Verification record](VERIFICATION.md#what-failed-and-what-changed)

## Isolation and live checks

- **Levels 1 and 2:** Typecheck, architecture, and automated tests passed locally. Test fixtures exercised authenticated MCP access and tenant isolation.
- **Level 3:** The Claude.ai run used one staging admin in Playwright/Edge. The open-ended revenue prompt selected a text-answer tool, and the explicit `get_sales_summary` rerun rendered the Stockroom chart. Import status returned “Import not found” for the sample ID and rendered the widget with an existing test import ID. [Browser runs and screenshots](verification/browser/README.md#recorded-runs)
- **Level 4:** The 14-case oracle table contains provisional observations from the learner's screenshots. Independent seed-data answers, match rules, MCP comparisons, and the second staging user's matching browser checks are pending. [Business oracle and evidence checklist](verification/oracle.md)

## Client support status

| Client | Learner-reported final manual result |
| --- | --- |
| Claude.ai | 30/30 pass |
| Claude Desktop | 30/30 pass |
| ChatGPT | 30/30 pass |

Six prompts failed in the initial pass. The final pass followed fixes and retests. **Automated connector score: Skipped — manual pass used.** ChatGPT's pass is learner-reported. Its post-deploy Cloudflare trace was not correlated. [Manual case history](evals/Result/manual-pass.md) · [Eval summary](evals/Result/result.md)

## Local setup

Run these commands from `step-17-testing-and-observability/` after configuring local test bindings and credentials.

```sh
npm ci
bash scripts/check-architecture.sh
npm run typecheck
npm test
```

Keep OAuth credentials, approval tokens, database URLs, and other secrets in ignored local configuration. Use separate staging test accounts and companies when collecting browser evidence.

## Progress

- **Deployment evidence:** [Claude screenshot](claude.png), [ChatGPT screenshot](chatgpt.png), and [Cloudflare audit logs, trace, and metrics](OBSERVABILITY.md#staging-telemetry-check).
- **Verification evidence:** [Four-level record](VERIFICATION.md), [browser run log](verification/browser/README.md#recorded-runs), and [oracle submission checklist](verification/oracle.md#submission-evidence).
- **Still pending:** Passing GitHub Actions evidence for the submitted commit and the independent two-user oracle comparison.

## Reflection

- **What I learned** — I learned what each verification level tells me. Automated tests check the behavior I specified, browser runs show what users see, and an independent SQL or spreadsheet answer tells me whether a business figure is correct.
- **What was hard, and how I got past it** — Six prompts failed on the first pass, including customer creation because the form had no confirmation input. After the fixes, I reran all 30 prompts in each client and recorded the final results.
- **What I will learn next on my own** — I will work out expected totals from the seed data with SQL, write down how I calculated them, and compare the results from two test accounts with what their browser widgets show.
