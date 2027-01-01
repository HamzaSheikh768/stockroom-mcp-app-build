# Step 20 code review

Reviewed with the `code-review-and-quality` five-axis checklist and the repository `work-checker`. The rule-based report is [step-check.md](step-check.md); it is kept unedited. This review covers the Step 20 billing path, its tests, configuration, migrations and submission evidence. The work-checker scanned the step folder; this is not a line-by-line claim about every inherited Step 19 file.

## Verification

| Check | Result |
| --- | --- |
| `npm run typecheck` | Passed on the latest rerun; `npm run build` passed in an earlier run |
| Focused plans-page regression test | 1 passed |
| `npm run test:billing` | Latest rerun passed: 12/12 Worker, 2/2 database and 1/1 queued-jobs tests |
| `npm run test:listing` | Latest rerun passed: 1/1 listing Worker test |
| `npm test` | Prior full run: 196 passed. Latest run: stopped at sales Worker proxy connection failures after 172 passing tests; rerun needed when the proxy is healthy |
| Live `/billing/plans` | HTTP 200; three cards and glow CSS present |
| Live `/mcp` without sign-in | HTTP 401; made-up token refused |
| Live OAuth resource metadata | Independently read: contains `authorization_servers` with the Step 20 auth URL |
| `scripts/check-architecture.sh` | Passed all 14 checks through Git Bash |

## Findings, highest priority first

1. **Test code fixed; latest full gate blocked by proxy connectivity.** The Worker suite uses the validated disposable `.env.test` connector. The import fixture has an active plan, and the migration and RLS expectations include Step 20 billing tables. An earlier `npm test` passed 196 tests. After the listing changes, the latest full run passed Workers 166/166, database 4/4, import 1/1 and the TCP probe, then the sales Worker proxy lost connectivity (`proxy request failed`) and its sales cases failed. Focused listing, billing, widget, tenant boundary and task suites pass. Rerun the full gate when the proxy is healthy. `step-check.md` is an unedited historical snapshot.
2. **Resolved — architecture check passes.** Billing Durable Object names are built in `src/tenant.ts`; the only pre-tenant Stripe lookups are narrow functions in `src/postgres.ts`. The checker explicitly allows the dashboard widget's one type-only data contract import. `ARCHITECTURE.md` records these boundaries. The Git Bash run passed all 14 rules. `step-check.md` remains an unedited historical snapshot.
3. **Implemented; live review pending — public ChatGPT listing mode.** `chatgpt-listing` uses a separate Worker name, shared Step 20 company usage Durable Object, neutral `get_my_usage`, and no `request_upgrade`, price or checkout route. `npm run test:listing` and a listing build pass. Add the listing origin to OAuth, deploy the separate Worker and test a fresh ChatGPT connection before directory submission.
4. **Learner action — practice and Git submission remain open.** `NOTES.md` has no `Practice:` line; only the learner can supply their own answers. Git has not committed `package-lock.json` or the Step 20 work, and `step-20-done` has not been tagged. Keep the learner's normal GitHub Desktop review, commit, tag and push process.

## Five-axis assessment

- **Correctness:** The billing acceptance cases cover non-admin denial, company-bound Checkout, duplicate and older Stripe events, concurrent quota calls and canceled queued work. The latest focused billing and listing suites passed; an earlier full suite passed before the listing changes, while the latest full rerun stopped at a proxy connection failure. The screenshots show Free at 10/10 daily calls and Pro after the reported test upgrade in both clients; the Claude capture shows the reached counter, while the ChatGPT capture also shows a denied follow-up request.
- **Readability:** `billingPage` in `src/billing.ts:131` keeps all three cards and their styles in one HTML template. It is self-contained and uses the canonical `plans` limits, but the long inline CSS makes future page changes harder to review. **Optional:** move the HTML/CSS into a focused billing-page module if this page grows.
- **Architecture:** `cloudflare.config.ts` uses `deployment.workerName`, which resolves to `"learn-mcp-step-20"` for the normal Worker and `"learn-mcp-step-20-staging"` for listing mode. Tenant resolution rechecks D1 membership. Billing counter names come from `src/tenant.ts` and point to the same Durable Object export in both deployments.
- **Security:** `src/billing.ts:89` requires a `sk_test_` key and `src/billing.ts:118` requires a `cs_test_` session. `src/stripe-webhook.ts:47` looks up a company from the recorded session, and `db/migrations/029_stripe_event_ledger.sql:4–13` narrows that lookup to the company ID. The work-checker's real-secret alerts point to ignored local `.dev.vars`/`.env.*` files; `git check-ignore` and `git ls-files` showed those files are ignored and untracked. The warnings on `vitest.config.ts` are synthetic test values. Keep all local secrets out of the eventual commit. The live resource metadata contains `authorization_servers`; the work-checker's missing-metadata warning did not reproduce in an independent request.
- **Performance:** `src/company-billing.ts:21–38` adds monthly, daily and idempotency keys but has no old-key cleanup. **Consider:** prune expired keys after a retention window if usage over many companies makes Durable Object storage cost material. Quota checks are serialized by a storage transaction, and the concurrency test passed.

## Submission checklist evidence

The current client captures are `claude-pro-plan.png`, `claude-usage-&-limit.png`, `chatgpt-pro-plan.png`, `chatgpt-usage.png` and `chatgpt-usage-limit.png`. The Step 20 README checklist still asks for exact filenames `claude.png` and `chatgpt.png`; those filenames are currently missing. `NOTES.md` starts with the live `/mcp` URL and ends with the three reflection prompts. `DISTRIBUTION.md` contains drafts and remaining directory work. The screenshots do not independently prove webhook signature checks, cross-tenant isolation or form-mode elicitation; use the tests and a recorded client run for those claims.

**Ready to commit:** The latest full test gate needs a clean rerun after the proxy recovers. Learner practice answers and GitHub Desktop review remain. The separate listing Worker still needs its OAuth callback, live deployment and client validation before a directory submission. A code review is not a grading result.
