# Step 18 notes: Deploy and Test

Live server: https://learn-mcp-step-18.sheikhhamza.workers.dev/mcp (staging is live; production is **not deployed yet**)
Production server: pending release (not created/deployed)
Route: TBD by learner
Hours: in class ___ | at home ___ | total ___ (TBD by learner)
Defence video: TBD by learner

> This file currently records verified release-engineering evidence and known blockers. Learner reflection and cross-client results below still need to be completed in the learner's own words before submission.

## What I built and how to run it

Step 18 separates development, staging and production in `step-18-deploy-and-test/`:

- Staging: existing `learn-mcp-step-18` Worker on `workers.dev`, with its own D1, KV, Hyperdrive, Neon branch and queues.
- Production: new `learn-mcp-step-18-production` Worker on its own `workers.dev` origin (approved plan revision 2026-12-27; the account has no custom-domain zone), separate D1/KV/Neon branch/Hyperdrive/queues/Workflow/Durable Objects.
- CI: `.github/workflows/step-18-deploy.yml` runs tests on every push, deploys staging on `main` from one build, runs the staging eval gate, then waits for manual approval on the protected `production` GitHub environment.

Commands are documented in `README.md`, `plan.md`, `RELEASE.md` and `package.json`.

## Release evidence recorded so far (agent-verified)

### Commit and CI

- Release candidate commit: `34ce06deb2a8de92a8a137506f534e6cb9c21351` (`step-complete`) on `main`, with submission tag `step-done-18`.
- Semantic release tag (`vX.Y.Z`) and `CHANGELOG.md`: not created yet.
- Local checks on clean commit `34ce06d` (2026-12-27 PKT):
  - `npm run typecheck` -> exit 0.
  - `bash scripts/check-architecture.sh` -> `Architecture check passed (14 rule checks).` exit 0.
- Latest GitHub Actions Step 18 run `51977572464` (workflow `step-18-deploy.yml`) is still **failed**: `test` succeeded (1m 35s), `staging` failed after 12s, `production` skipped. This run has not been re-run after the staging deployment/variables changes.
- Earlier successful run `51977572503` is the Step 17 workflow, not Step 18.

### Staging

- Manually deployed staging from the prebuilt `34ce06d` build on 2026-12-26T20:04:54Z (deployment `490b49ad-a5ba-4d3c-a0a6-2b385c12a11c`, Worker version `ad3e583a-0ac2-4e5b-90fe-bbb798039aff`).
- Later secret updates created two subsequent staging versions; active version at the time of the rollback drill was version `86790e31-75ce-4edf-9394-7e59cfa6c341` (version #3).
- Staging smoke check: `GET /sign-in` -> 200; unauthenticated `GET/POST /mcp` -> 401 (expected without a valid token).
- Staging eval gate: **not run** (`evals/results.md` absent; staging eval token/test-user sign-in pending).
- Browser check (level 3) and oracle comparison (level 4): **not run**; `VERIFICATION.md` and `verification/` absent.
- Manual cross-client plan (`manual-test-plan.md`): **not run** for Step 18.

### Practice rollback on staging (2026-12-26 UTC)

Performed with Cloudflare Workers deployments (staging only):

1. Before rollback: active deployment `ee6e9547-b0ef-4b96-a86b-2c2ceefc551b` at 100% on version `86790e31-75ce-4edf-9394-7e59cfa6c341` (#3).
2. Tried moving traffic to older version `ad3e583a-0ac2-4e5b-90fe-bbb798039aff` (#1): API returned HTTP 400 `[10220] A secret has changed since this version was active` (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET changed).
3. Re-ran with `--bypass-deployment-checks` at 2026-12-26T20:17:18Z; new deployment `f690afa2-3b91-4635-9942-3800b12eafbd` served version #1 at 100%. Smoke check: `/sign-in` 200, `/mcp` 401.
4. Restored intended version #3 at 2026-12-26T20:17:37Z; new deployment `b204a590-55af-4994-a712-267094c13b82` served version #3 at 100%. Smoke check: `/sign-in` 200, `/mcp` 401.

Rollback gap to carry into production procedure: rolling back to a version older than a secret update is refused by default; the operator must confirm the secret change is safe and use the force/bypass option (or restore the matching secret version). Record this in the production runbook before approval.

### Production provisioning state (2026-12-26 UTC)

Verified in the Cloudflare account:

- Worker `learn-mcp-step-18-production`: not created/deployed.
- Production KV `learn-mcp-step-18-production-settings`: exists; its title was corrected from the accidental placeholder `PRODUCTION_SETTINGS_KV_ID` (ID `05e50359ed5b4401b240c73cfce8e046` unchanged).
- New production D1 `learn-mcp-step-18-production-auth` created (UUID `b48a51bd-2aff-402e-939f-d99d964a87ac`); auth migrations `0001_auth.sql`, `0002_sso_provider.sql`, `0003_tenant_database_registry.sql` applied successfully. Local `.env.cloudflare` `PRODUCTION_AUTH_D1_ID` updated to this new ID. GitHub variable `PRODUCTION_AUTH_D1_ID` still needs updating by the learner.
- An earlier malformed-name D1 `earn-mcp-step-18-production-auth` (UUID `431436bd-b7cc-4112-90c0-af91fa4a99cf`) remains unused in the account; delete only after approval/cleanup.
- Production queues created: `learn-mcp-step-18-production-order-imports` (+ `-dlq`), `learn-mcp-step-18-production-event-publish` (+ `-dlq`), `learn-mcp-step-18-production-event-webhook-retry` (+ `-dlq`).
- Production Hyperdrive `learn-mcp-step-18-production`: **created** (`a81fb661472547efb5888e6caf070b64`) with query caching disabled (`caching.disabled: true`, verified via `cf hyperdrive get`). Local `.env.production` has `STEP18_PRODUCTION_HYPERDRIVE_ID` set; GitHub variable `PRODUCTION_HYPERDRIVE_ID` still needs the learner to save it.
- Production Neon branch `step-18-production`: all 26 business migrations are applied (verified 2026-12-27). The branch inherited Step 15's ledger checksums for `025_events.sql` and `026_event_outbox_sequence_grant.sql`; those two migrations differed from current Step 18 files only in the first comment line (`-- Step 15` vs `-- Step 16`). Ledger checksums for those two rows were updated after verifying old/new hashes; `npm run db:migrate` then reported no pending migrations. Record this repair in the release record under migration state.
- Production deployment descriptor validated locally with `.env.cloudflare` + `.env.production` (worker name, origin `https://learn-mcp-step-18-production.sheikhhamza.workers.dev/`, D1/KV/Hyperdrive IDs distinct from staging); `npm run build:production` passed (exit 0). This is a local build check, not a production deploy.
- Production origin: **plan revised and approved 2026-12-27**. `cf zones list` shows no zones in the Cloudflare account, so the learner approved using the production Worker's own `workers.dev` origin `https://learn-mcp-step-18-production.sheikhhamza.workers.dev/` (no custom domain). Code/config/CI/plan/RELEASE updated in the working tree; not committed or deployed yet. Local `.env.cloudflare` `PRODUCTION_WORKER_URL`/`STEP18_PRODUCTION_WORKER_URL` set; GitHub variable `PRODUCTION_WORKER_URL` must be saved by the learner.
- Production Worker secrets and GitHub `production` environment variables/secrets/protected reviewers: not verified; production CI job has never run.
- Production Neon branch `step-18-production`: existence not verified (no Neon API token/access).

### Release blockers still open

- `REVIEW.md` verdict is still **BLOCKED** (open blocking findings include production provisioning/verification, CI/eval gate, `VERIFICATION.md`, cross-client manual testing, release mechanics).
- `CHANGELOG.md`, completed `RELEASE.md` record, `VERIFICATION.md`, `verification/`, `evals/results.md`: absent/pending.
- Staging release gate (browser + oracle), staging eval gate, and 36-tool/21-widget cross-client plan: pending.
- Practice rollback record: completed above.

## Cross-client manual test results

Pending (requires signed-in test user in claude.ai, Claude Desktop and ChatGPT; see `manual-test-plan.md`).

## Submission checklist notes

Pending (fork/cleanup, defence video, screenshots `claude.png` / `chatgpt.png`).

## Practice

Practice: pending (learner answers, given before seeing the key)

## Reflection

- What I learned: (learner to write)
- What was hard, and how I got past it: (learner to write)
- What I will learn next on my own: (learner to write)
