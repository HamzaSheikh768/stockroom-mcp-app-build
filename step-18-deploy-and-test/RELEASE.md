# Release Checklist: Stockroom MCP Server (Step 18)

Use this checklist for every release of the Step 18 server. It complements the approved [plan.md](plan.md), the review rules in [REVIEW.md](REVIEW.md), the architecture rules in [ARCHITECTURE.md](ARCHITECTURE.md), the cross-client [manual-test-plan.md](manual-test-plan.md), and the release evidence package in `VERIFICATION.md`.

Rules that apply throughout:

- Never paste secrets, tokens, passwords, connection strings, private customer data or full emails into chat, docs, tickets or screenshots.
- The learner commits, tags and pushes in GitHub Desktop. Claude never commits, pushes or deploys.
- Only a named person approves the protected GitHub `production` environment. Do not deploy production while any blocking finding in the release review or any required check is unresolved.
- If the work has to depart from the approved plan, stop, explain why, revise the plan and wait for explicit approval before continuing.
- Record every release's results and evidence, using placeholders where values are sensitive.

## Release record

Fill this in for each release and keep the completed record with the release evidence (`NOTES.md` or a linked file).

| Field | Value |
| --- | --- |
| Release version / git tag | `v0.1.0` proposed (matches `package.json`); **annotated tag not created yet** - learner tags after the release review is ready and production is approved |
| Git commit SHA (full) | `[redacted-commit]` (release candidate on `main`) |
| Previous production release tag / commit | none - this is the first production release |
| Cloudflare Worker version / deployment ID | Staging: version `[redacted-id]`, deployment `[redacted-id]` (CI run `[redacted-run]` attempt 7). Production: not deployed |
| Staging URL / production URL | Staging: `https://learn-mcp-step-18.sheikhhamza.workers.dev/`. Production planned: `https://learn-mcp-step-18-production.sheikhhamza.workers.dev/` (not deployed) |
| Release date (UTC) and approver | Pending - production not approved or deployed |
| Changelog entry | [CHANGELOG.md](CHANGELOG.md) `v0.1.0` release candidate entry |
| Database migration state (Neon + D1) | Production Neon branch `step-18-production`: all 26 business migrations applied (ledger checksums for `025_events.sql` and `026_event_outbox_sequence_grant.sql` repaired after verifying comment-only Step 15 baseline differences); production D1 `l<misnamed-production-d1-name>`: auth migrations `0001_auth.sql`, `0002_sso_provider.sql`, `0003_tenant_database_registry.sql` applied; no destructive changes |
| Automated test result / staging MCP gate | CI tests passed on a historical commit (historical run attempt 7). The free deterministic gate is implemented in the working tree but has not passed locally or in CI for a new release commit; the local Company B token returns HTTP 401. `evals/results.md` is absent. The learner reports 30/30 manual passes in claude.ai, Claude Desktop and ChatGPT; see `evals/manual-pass.md` |
| Release gate evidence | [VERIFICATION.md](VERIFICATION.md) at `[redacted-commit]` - level 1 and CI tests pass; eval blocked; levels 3 and 4 not run (staging D1 has 0 users/organizations); **gate NOT passed** |
| Rollback target (previous known-good version and tag) | **None** - first production release has no previous production version/deployment. Staging rollback drill is recorded in [NOTES.md](NOTES.md); after the first production deploy, record that version as the rollback target for the next release |
| Gradual rollout path used | Not used yet. Proposed Option B (immediate 100% via the CI `cf deploy --prebuilt --mode production` path) because the current workflow publishes 100% and this first release has no production baseline or previous version; learner must confirm this choice before approval. Do not claim a gradual rollout happened |
| Post-release watch | start: pending production deploy; end (24 h): pending. Baselines/thresholds in section 7.5 and a named decision owner must be confirmed before production approval |

## 1. Versioning

- [ ] Choose the release version before tagging. Production releases use semantic versions `vMAJOR.MINOR.PATCH` on an annotated git tag pointing at the exact release commit. This tag is separate from the bootcamp's `step-18-done` submission tag.
- [ ] Bump `version` in `package.json` (and `package-lock.json`) to match the release, or record why it stays unchanged.
- [ ] Breaking changes require a MAJOR bump: removing or renaming a tool, input/output field, confirmation word, widget resource URI or widget behavior, changing auth audience or default behavior. Backward-compatible tools, optional fields or widgets are MINOR. Fixes and non-contract changes are PATCH.
- [ ] Never move a published tag. Any code change after tagging produces a new commit and a new version.
- [ ] Record the Cloudflare-assigned Worker version and deployment ID after deploy; these identify the rollback target beside the git tag.
- [ ] Tag only the reviewed commit; the release tag, deployed commit and `VERIFICATION.md` header must all name the same commit.

## 2. Changelog

- [ ] Add an entry to `CHANGELOG.md` in this step folder (create it on the first release) dated in UTC with the release version.
- [ ] Cover what changed: Added, Changed, Fixed, Security, Verification and Rollback notes. List every tool, schema, description, annotation, widget, auth, domain, configuration or migration change a client or operator can notice.
- [ ] State breaking changes, client reconnect requirements and migration order (expand before deploy, contract after old versions retire).
- [ ] Include the release gate summary (browser check and oracle comparison rerun on staging) and what this release does not cover.
- [ ] Never include secrets, tokens, connection strings, personal data or real customer data. Use placeholder environment names only.
- [ ] Commit the changelog with the release change and tag the release commit.

## 3. Release gate from `docs/agentic-app-verification.md`

This gate is required **before production approval**, and is run **on staging for the exact commit being released**. It follows [Agentic Application Verification](../docs/agentic-app-verification.md): before each release, rerun the oracle comparison and the browser check on staging and update `VERIFICATION.md` for the commit being released. A stale `VERIFICATION.md` (older commit, older tag or older staging Worker version) is a blocking finding.

- [ ] Freeze the release commit and tag. Deploy that exact commit to staging (not a later working tree); confirm CI on that commit passed typecheck, architecture check, all tests including cross-tenant suites, and the staging eval pass-rate gate.
- [ ] **Level 1 — source code:** record `npm run typecheck` and `bash scripts/check-architecture.sh` results for this commit.
- [ ] **Level 2 — automated tests and staging MCP gate:** record `npm test` and the deterministic gate result. Attach or link `evals/results.md` and the CI run for this commit. Record the 30 model and client cases separately in `evals/manual-pass.md`.
- [ ] **Level 3 — browser check rerun on staging:** run the browser check with a real browser/agent against staging using test users and test companies only. The learner signs in; the agent never types a password or secret. Cover every changed tool/widget plus the core flows, and record what was seen (values, tool/widget names, screenshot paths, console/network errors), not a judgement like "looks good".
- [ ] **Level 4 — oracle comparison rerun on staging:** compare the staging tool's structured result and the widget shown in the browser against the business oracle answers in `verification/oracle.md`. Answers must be derived independently (spreadsheet or own SQL on seed data), never from the server's code or output. Include at least one money total (exact to the cent), one ranking/top-N, one date edge, one empty result and one cross-tenant request. State the match rule before running.
- [ ] Update `VERIFICATION.md` for this commit: title/header with the exact commit hash and date; the four-level table with results; evidence file paths; what failed and what changed; what this does not prove; staging Worker version used. Remove or clearly archive stale claims from earlier commits.
- [ ] Re-run the affected rows of `manual-test-plan.md` in claude.ai, Claude Desktop and ChatGPT on staging after any tool/widget/schema change; record passes, fallbacks and support limitations.
- [ ] If any fix changes the release commit, repeat this gate and update `VERIFICATION.md` again before production review. Do not deploy production on evidence for a different commit.
- [ ] Record in `NOTES.md` or `VERIFICATION.md` that the gate passed and where the evidence lives. Production approval must not be requested while the gate or any blocking finding is open.

## 4. Pre-deployment checks

- [ ] `REVIEW.md` is approved and the release review for this commit is complete: zero open blocking findings, zero unresolved required checks; every important finding fixed or explicitly accepted in writing by the learner; minor findings recorded.
- [ ] Any departure from the approved plan was explained, the revised plan approved, and the implementation matches it.
- [ ] CI on the release commit is green (architecture check, typecheck, unit/integration/cross-tenant tests). Staging is deployed from the same commit and its eval gate passed.
- [ ] Staging manual cross-client testing confirms claude.ai, Claude Desktop and ChatGPT, with documented support limitations and working fallbacks where a feature is unsupported.
- [ ] Production resources are separate from staging: Worker `learn-mcp-step-18-production`, its own D1, KV, Hyperdrive, Neon branch, queues + DLQs, Workflow and Durable Objects. Run the deploy config fail-closed checks and confirm no staging ID/name is reused. Check the account D1 database limit before creating anything.
- [ ] Migrations are backward-compatible expand/contract changes. Apply the expand migrations to production before deploying code that needs them; never make a destructive schema change in the same release. Record the migration version and rollback-compatible state. D1 auth migrations are applied to the production D1 database only.
- [ ] Production secrets are set in your own terminal with `npx cf workers secrets update <NAME>` against the production Worker: `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SSO_ENCRYPTION_KEYRING`, `ORDER_INTEGRITY_KEYRING` at minimum. Values are freshly generated per environment, never pasted into chat, config or git; staging values remain separate. Confirm `.dev.vars*` and `.env*` (except examples) are untracked.
- [ ] Production configuration includes the approved production `workers.dev` origin (`STEP18_PRODUCTION_WORKER_URL`; no custom domain under the 2026-12-27 plan revision), exact `BETTER_AUTH_URL`, and complete production vars/secrets. If the production origin is new or changed, plan the OAuth redirect/audience update and tell clients they must reconnect.
- [ ] For a secret or key rotation, keep the previous keyring version until old envelopes/tokens expire.
- [ ] GitHub `staging` and `production` environments are protected, `production` has required reviewers, and the production reviewer is available. Only the learner can approve production.
- [ ] Record the previous known-good production Worker version/deployment ID and tag before deploying (`npx cf workers deployments list --worker learn-mcp-step-18-production`). Confirm the rollback target is still available.
- [ ] Pre-agree the watch baselines and rollback thresholds for this release (section 7), and the gradual rollout path (section 6) or why gradual rollout is not used.
- [ ] Practice rollback on staging has been completed and recorded (section 10). Never practise on production without separate explicit approval.
- [ ] Release tag and changelog are committed and pushed by the learner; CI on the tagged commit is green.

## 5. Production deploy and smoke check

- [ ] The learner approves the protected GitHub `production` environment for this exact commit. Claude never approves, and never runs a production deploy without explicit instruction and approval.
- [ ] The production job builds once from the approved commit (`cf build --mode production`) and deploys that exact prebuilt output (`cf deploy --prebuilt --mode production`). No rebuild or staging build output reaches production.
- [ ] Record the new production Worker version/deployment ID in the release record.
- [ ] Verify the production `workers.dev` origin resolves with valid TLS and serves `/sign-in` and `/mcp`; check OAuth sign-in with a test user on the production origin. (Custom domain was replaced by the approved 2026-12-27 plan revision.)
- [ ] Run a read-only production smoke check on `/mcp` as a test user: call `tools/list` and one read-only tool (for example `get_my_company`), and confirm expected text and structured content (and widget if the client supports it). Do not run write tools against production unless explicitly approved for a disposable production test company and cleaned up afterwards.
- [ ] Update evidence with production smoke results tied to the same commit (for example in `NOTES.md` or a production section of `VERIFICATION.md`), without overwriting the staging gate evidence.

## 6. Gradual rollout

The current CI path uses `cf deploy --prebuilt --mode production`, which publishes the new version to production traffic. It does not itself split traffic by percentage. Choose one path before release and record it:

- [ ] **Option A — Cloudflare gradual deployment (preferred when supported):** confirm the installed `cf`/account/plan and the Worker's Durable Object and Workflow bindings support Cloudflare Workers versions and gradual deployments. Upload the production version without sending it 100% of traffic using the Cloudflare dashboard/API (or supported `cf` version commands), then step traffic through the new version. Keep the previous known-good version available at every step.
  - [ ] 1% of traffic: observe at least 15–30 minutes (or a full agreed window), checking section 7 signals.
  - [ ] 10%: observe the same window; promote only if within baseline.
  - [ ] 50%: observe the same window; promote only if within baseline.
  - [ ] 100%: promote and continue the post-release watch (section 7).
  - [ ] At every step, stop and roll back immediately on any isolation, security, data-corruption or sustained error/latency threshold breach; never wait for the full window on a security signal.
- [ ] **Option B — immediate 100% deploy (record why):** if gradual deployment is not supported for this Worker, record "gradual rollout not available/used" with the reason, and rely on the staging release gate, protected approval, immediate read-only smoke check, active log/trace watching and a verified rollback target. Do not claim a gradual rollout happened.
- [ ] Do not change code, config or build artifacts between rollout steps. Only traffic percentages move.

## 7. Post-release watch: logs, traces and metrics

Watch actively for the first 15 minutes, closely for the first hour, then check at least once before closing the release at 24 hours. Record the observation times, filters, version and findings in the release evidence.

Commands / places (run from this step folder):

```bash
# Live tail of structured Worker logs
npx cf observability tail --worker learn-mcp-step-18-production

# Confirm which Worker version/deployment is serving traffic
npx cf workers deployments list --worker learn-mcp-step-18-production

# Telemetry/logs/traces/metrics queries (see current cf syntax)
npx cf o11y telemetry query --help
```

Also use the Cloudflare dashboard: Workers & Pages -> `learn-mcp-step-18-production` -> Logs, Traces, Metrics, Queues/DLQ and Workflows.

### 7.1 Tool audit logs (`event = "mcp_tool_audit"`)

Every tool call writes one structured line with `event`, `company`, `user`, `requestId`, `tool`, `result`, `errorType`, optional `denialReason`, `durationMs` and `at`. `company` and `user` are pseudonyms; raw IDs, arguments, SQL, bodies, emails and tokens must never appear.

- [ ] Volume by `tool` and `result` compared with the pre-release baseline. Expected results are `ok` and `confirmation_required`; investigate spikes in `tool_error`, `server_error`, `denied`, `rate_limited` or `streamed_uninspected`.
- [ ] `errorType` and `denialReason` breakdown: distinguish expected role denials (`admin_required`, `missing_scope`, `inactive_membership`) from unexpected authentication or confirmation-state failures (`invalid_state`, etc.).
- [ ] Per-tool `durationMs` median/p95/p99 vs baseline; identify tools that slowed sharply (especially `create_order`, `get_sales_summary`, `start_sales_report`, `generate_sales_report`, `get_report_status`, imports, retrieval).
- [ ] Spot-check a `requestId` into traces and confirm the audit line redaction: pseudonymous company/user, no raw tenant/user IDs, no argument values, bodies, SQL, emails, tokens or secrets. Any leak is an immediate incident and rollback trigger.
- [ ] Confirm `confirmation_required` behavior is not stuck or looping for write tools, and no write tool returns `ok` without the expected confirmation flow.

### 7.2 Traces and metrics

- [ ] Watch spans `mcp.request`, `mcp.tool_call`, `db.tenant_lookup`, `db.transaction`, `db.postgres`, `db.report_transaction`, `queue.consume`, `queue.send`, `cron.order_import_recovery`, `cron.event_outbox_recovery`, `workflow.sales_report.run` and `workflow.binding.*` for error status and duration jumps.
- [ ] Slow tool: open the trace from the tool audit request ID; check `db.transaction`/`db.report_transaction`/queue/workflow spans for the bottleneck.
- [ ] Workers metrics: requests, 5xx/Worker errors, CPU time, queue backlog and DLQ depth, Workflow runs/failures. Compare with baseline.
- [ ] Auth/edge after any domain or secret change: sign-in success rate, 401/403 spikes, OAuth redirect/audience errors, TLS/DNS health.

### 7.3 Order integrity logs

Search for the integrity event names and watch for unexpected jumps: `prepare_order`, `token_rejected`, `replay_window_expired`, `idempotency_input_conflict`, `replay_membership_denied`, `idempotent_replay`, `token_expired_new_write`, `create_order_attempt`, `idempotent_replay_tx`, `price_drift`, `order_committed`, `idempotent_replay_after_conflict`, `unique_conflict`, `create_order_failed`.

- [ ] Any new or spiking `price_drift`, `token_rejected`, `create_order_failed`, `unique_conflict` or membership-denied replay is investigated; suspected pricing/integrity defects trigger rollback.

### 7.4 Queue, DLQ, workflow and scheduled recovery logs

- [ ] Import logs: `order_import_exhausted_delivery`, `order_import_dlq_ownership_mismatch`, `order_import_database_error`, `order_import_message_retry`, `order_import_send_uncertain`, `order_import_send_uncertain_receipt`, `order_import_row_unexpected`, `order_import_message_ownership_mismatch`, `order_import_recovery_route_unavailable`, `order_import_recovery_service`, `order_import_recovery_send_uncertain`.
- [ ] Event logs: `event_publish_exhausted`, `event_webhook_retry_exhausted`, `event_publish_refused`, `event_queue_database_error`, `event_publish_send_uncertain`, `event_publish_fallback_failed`, `event_webhook_refused`, `event_queue_unhandled`, `event_queue_message_retry`, `event_publish_recovered`, `event_recovery_service`, `events_extension_error`, `recent_events_database_error`, `event_page_database_error`.
- [ ] DLQ depth stays at 0 for expected steady traffic; any exhausted-delivery or ownership-mismatch line is investigated. Confirm the every-five-minute recovery logs (`order_import_recovery_service`, `event_recovery_service`) appear as expected and never report new stuck work.
- [ ] Report workflow: runs complete or wait for approval as designed; no stuck `awaiting_approval`/`approval_delivery_pending` beyond the expected window, no repeated Workflow errors, task handlers (`tasks/*`) fail cleanly without leaking data and with membership re-checked.

### 7.5 Rollback triggers (pre-agree values before release)

Decide and record the actual thresholds before deploying, using the previous production traffic as the baseline. Suggested defaults for a low-traffic launch:

| Signal | Suggested trigger |
| --- | --- |
| Tenant isolation, unauthorized access/write, secret/PII exposure, data corruption | Immediate rollback; investigate and rotate affected secrets afterwards |
| `server_error` or `tool_error` share | More than 2x baseline, or more than 5% of calls over a 5-minute window (lower if volume is small) |
| 5xx / auth failures after release | Sustained above baseline, or new 401/403 wave after domain/secret/config change |
| Latency | p95 above 2x baseline for 10 minutes on core tools |
| Queues / DLQ | New `order_import_exhausted_delivery`, `event_publish_exhausted`, `event_webhook_retry_exhausted`, ownership mismatch, or growing backlog |
| Workflows / reports | New failing runs, or reports stuck beyond expected completion/approval flow |
| Release gate / smoke | Failing production read-only smoke check or reproduced manual regression |

- [ ] Thresholds recorded in the release record; a named decision owner is available during rollout and watch.

## 8. Rollback procedure

Rollback restores the previous known-good Worker version quickly while the database stays backward-compatible. Do not try to fix forward on a broken production release unless the learner explicitly decides that is safer.

- [ ] Before deploy, record the rollback target: previous production Worker version/deployment ID, git tag/commit, and migration compatibility state. Confirm the previous version is still available in Cloudflare.
- [ ] On a trigger: decide rollback (immediately for any security/isolation/data issue), announce in the incident/release note, and move production traffic back to the previous known-good Worker version using Cloudflare Workers versions/deployments in the dashboard or API. Do not rebuild from old source while the intact version exists.
- [ ] Confirm via `npx cf workers deployments list --worker learn-mcp-step-18-production` and logs that the previous version is serving production and the new version receives no traffic. Record the version IDs and time.
- [ ] Database: never run destructive down migrations as part of rollback. Old code must work with the expanded schema because migrations were backward-compatible. If a migration itself is faulty, roll forward with a reviewed compensating migration or restore from a verified backup/point-in-time copy only with explicit approval; record the data decision.
- [ ] Queues/DLQ: do not purge DLQs or in-flight messages. Keep failed messages for replay/inspection. Confirm the previous version can consume existing message shapes (expand/contract envelopes); if not, coordinate a safe pause/replay rather than blindly draining.
- [ ] Secrets/config: do not casually rotate/restore secrets during rollback. If a secret change caused the failure, restore the previous value from your secret manager in your own terminal and record the rotation; keep old keyring versions for valid tokens.
- [ ] Origin/OAuth: rolling back the Worker version does not change the production `workers.dev` origin (under the approved 2026-12-27 plan revision). If the origin/config change itself caused the failure, revert that config with a reviewed revision and redeploy; tell clients to reconnect only if the origin/audience actually changes.
- [ ] After rollback, verify `/sign-in` and run the read-only `/mcp` smoke test as a test user, check audit logs show the previous version, and confirm error rates/latency return toward baseline.
- [ ] Record the incident in `NOTES.md`: trigger, evidence, rollback version/time, data/queue handling, client impact, follow-up fix owner, and the new regression test/eval/plan update. The fixed release then goes through this checklist and review again.

## 9. Release close-out

- [ ] Release record completed: version/tag/commit, Worker version/deployment ID, URLs, migration state, eval pass rate, release gate evidence, rollout path, watch results and rollback target.
- [ ] `VERIFICATION.md` updated with the release gate results and production smoke evidence for the released commit; failures/limitations documented honestly.
- [ ] `CHANGELOG.md` entry matches what was actually deployed; tag pushed and CI green on the tag.
- [ ] `NOTES.md` records the live `/mcp` URL, cross-client results and reflection required by the step.
- [ ] Inform clients of any reconnect, behavior or support-surface change; keep rollback target available for the agreed retention window.
- [ ] If production was rolled back, complete the incident follow-up and do not mark the release closed until the fix and evidence are updated.

## 10. Practice rollback (staging only, after review fixes)

Complete this before the first production deploy (and repeat when rollback mechanics change). Never practise on production without separate explicit approval.

- [x] Confirm staging has a current version and a previous version to return to; record both staging Worker version IDs and the staging URL. (2026-12-26 drill: previous version #1 `[redacted-id]`, intended version #3 `[redacted-id]`; current CI version is `[redacted-id]` at `https://learn-mcp-step-18.sheikhhamza.workers.dev/`.)
- [x] Perform the rollback on staging using the same mechanism planned for production (Cloudflare dashboard/API Workers versions/deployments): move traffic to the previous staging version. (Done 2026-12-26; required `--bypass-deployment-checks` because a secret had changed since the older version.)
- [x] Verify the staging smoke path (`/sign-in`, read-only `/mcp` call), confirm logs show the previous version, and confirm no staging data or queue state was lost or leaked. (`/sign-in` 200, `/mcp` 401 for both rollback and restore; no data/queue change.)
- [x] Return staging to the intended release version, verify smoke again, and record the exact steps, commands/UI actions, timestamps, version IDs and outcome in `NOTES.md`. (Restored 2026-12-26; full record in `NOTES.md`.)
- [x] Note any gap between the practice mechanism and the production plan; fix the plan/checklist before requesting production approval. (Gap: rollback across a secret update is refused by default; production runbook must confirm the secret change is safe and use the bypass option or restore matching secrets. Recorded in `NOTES.md` and `CHANGELOG.md`.)
