Status: **Approved by the learner in chat on 2026-12-26, revised and re-approved in chat on 2026-12-27 (production hostname revision: production uses its `workers.dev` origin), and implemented in code** (`cloudflare.config.ts`, environment-aware scripts, package scripts and CI workflow `.github/workflows/step-18-deploy.yml`). Every push runs the step-18 tests; a push to `main` builds once and deploys staging, runs the staging eval pass-rate gate (default 100%, optional `STEP18_EVAL_MIN_PASS_RATE` repository variable), then waits on the protected `production` environment for manual approval before building/deploying production. The learner reports that Cloudflare/Neon production resources, environment variables and secrets are provisioned in their account and environment files; the agent does not read those secret files and they must never be committed. Production deploy still needs the learner's explicit approval on the protected GitHub `production` environment.

## 1. Goal

Take the Stockroom MCP server in `step-18-deploy-and-test/` to production on Cloudflare with:

- three environments: **development**, **staging** and **production**
- a **public production origin**. Original plan: a custom domain declared under `worker.domains` and attached by `cf deploy`. **Revised and approved 2026-12-27:** the Cloudflare account has no zones/domains, so production uses its own `workers.dev` origin `https://learn-mcp-step-18-production.sheikhhamza.workers.dev/` and attaches no custom domain (see section 10). This departures from the bootcamp's custom-domain suggestion and is recorded here as an approved plan revision.
- **separate secrets** per deployed environment
- **separate D1 and Neon databases** per environment
- the **Durable Objects, Queues and Workflow** from steps 11 to 13 declared and bound in every environment
- no shared tenant data or settings between staging and production
- a path to safe CI/CD deploy, release, rollback and verification

## 2. Current state and proposed environment mapping

The step-18 resources created earlier (`learn-mcp-step-18`, `learn-mcp-step-18-auth`, `learn-mcp-step-18-settings`, `learn-mcp-step-18` Hyperdrive, the six `learn-mcp-step-18-*` queues and the existing Neon `step-18` branch) are already live in the account and match the step's existing tests.

**Approved mapping (confirmed by the learner in chat on 2026-12-26):**

| Environment | Where it runs | Worker | Custom domain | State |
| --- | --- | --- | --- | --- |
| Development | Local `cf dev --mode development` | Local Miniflare Worker | None | New `step-18-dev` Neon branch; local simulated D1, KV, DO, Queues and Workflow; `.dev.vars` |
| Staging | Cloudflare staging | Existing `learn-mcp-step-18` | None (keep its `workers.dev` URL) | Existing `learn-mcp-step-18` resources and `step-18` Neon branch, left in place |
| Production | Cloudflare production | New `learn-mcp-step-18-production` | None (production Worker's `workers.dev` origin `https://learn-mcp-step-18-production.sheikhhamza.workers.dev/`, approved 2026-12-27; see section 10) | All new production resources and a new `step-18-production` Neon branch |

Why this mapping: it preserves the existing step-18 URL and resources for grading and tests, avoids moving live data, and gives production its own Worker, data and secrets. If you prefer the existing `learn-mcp-step-18` to be production instead, I will revise the plan before implementing; that alternative would require promoting/cleaning the existing resources and creating fresh staging resources.

## 3. Configuration design

Refactor `cloudflare.config.ts` into one explicit switch on `mode`:

- `development` (and `test` for tests) — local bindings, local auth URL, deterministic embedder in tests
- `staging` — existing step-18 Worker, existing resource IDs/names, existing `workers.dev` origin
- `production` — new production Worker, production resource IDs/names, production `workers.dev` origin (revised 2026-12-27)

Details to implement when approved:

- Define an environment descriptor (worker name, origin, D1 binding, KV ID, Hyperdrive ID, enterprise Hyperdrive ID if used, queue/DLQ names, Workflow name).
- Keep the environment descriptors **mode-specific and fail closed**: no production deploy may fall back to a staging ID or placeholder value. Unknown/missing production settings stop the build/deploy.
- Use the selected Worker name in all environment-specific bindings:
  - Durable Object bindings (`USER_STATE`, `COMPANY_EVENTS`) must point to that environment's Worker.
  - `SALES_REPORT_WORKFLOW` must point to that environment's Worker and Workflow name.
  - Queue producer/consumer names and DLQs must be unique to the environment.
- Do not declare `worker.domains` for production: the approved revision uses the production Worker's `workers.dev` URL. Production remains fail-closed: `STEP18_PRODUCTION_WORKER_URL` must be the exact HTTPS origin `https://learn-mcp-step-18-production.<account-subdomain>.workers.dev/`. Staging keeps its existing `workers.dev` URL; development has no domain.
- Keep `BETTER_AUTH_URL` equal to each environment's exact public origin:
  - development: `http://localhost:5173`
  - staging: existing `https://learn-mcp-step-18.sheikhhamza.workers.dev/`
  - production: the production Worker's `workers.dev` origin, e.g. `https://learn-mcp-step-18-production.sheikhhamza.workers.dev/` (approved revision 2026-12-27)
- Update `scripts/deploy.ts`, `src/sso-provider-config.ts`, and environment-sensitive scripts (`get-eval-token.ts`, SSO provisioning, eval/retrieval helpers) so they select the correct environment's D1/URL instead of hard-coding `learn-mcp-step-18` identifiers.
- Add npm scripts that select the mode explicitly, for example `deploy:staging` (`cf deploy --mode staging`) and `deploy:production` (`cf deploy --mode production`), plus matching build/prebuilt paths. Keep local `dev` on development.
- Do not change existing step READMEs or commit any mode-specific secrets or IDs that are meant to stay local. Use committed non-secret defaults only where safe; real IDs/URLs come from environment-specific config supplied locally or by CI.

## 4. Per-environment resources

### Development

- Local D1, KV, Durable Objects, Queues and Workflow simulated by `cf dev` / Miniflare. Do not point local development at staging or production resources.
- Neon branch `step-18-dev` (new, separate from `step-18` and `step-18-production`) and a local git-ignored connection string for `LOCAL_HYPERDRIVE_URL` / test setup.
- `.dev.vars` for local secrets only; keep it git-ignored. Remove stale step-17 values if any remain.
- No custom domain and no Cloudflare deployment.

### Staging

- Keep existing resources to avoid breaking the step:
  - Worker `learn-mcp-step-18`
  - D1 `learn-mcp-step-18-auth` (auth migrations already applied)
  - KV `learn-mcp-step-18-settings`
  - Hyperdrive `learn-mcp-step-18` (query caching disabled)
  - Neon branch `step-18`
  - Queues: `learn-mcp-step-18-order-imports`, `learn-mcp-step-18-order-imports-dlq`, `learn-mcp-step-18-event-publish`, `learn-mcp-step-18-event-publish-dlq`, `learn-mcp-step-18-event-webhook-retry`, `learn-mcp-step-18-event-webhook-retry-dlq`
  - Workflow `learn-mcp-step-18-sales-report` and Durable Object exports `UserState`, `CompanyEvents`
- Staging secrets are set on the staging Worker, separate from production values.

### Production

Create new, non-shared resources:

- Worker `learn-mcp-step-18-production` on its own `workers.dev` origin `https://learn-mcp-step-18-production.sheikhhamza.workers.dev/` (no custom domain; approved revision 2026-12-27). Set GitHub variable `PRODUCTION_WORKER_URL` to that origin.
- D1 `learn-mcp-step-18-production-auth`; apply `migrations/0001_auth.sql`, `0002_sso_provider.sql`, `0003_tenant_database_registry.sql` and verify `d1_migrations`
- KV `learn-mcp-step-18-production-settings`
- Neon branch `step-18-production`, created from a clean/sample baseline and never from real client production data; apply `db/migrations/001` through `026` and seed only required reference/system data
- Hyperdrive `learn-mcp-step-18-production` pointing at the production Neon branch, with query caching disabled (created with the password entered by you in your own terminal)
- Queues: `learn-mcp-step-18-production-order-imports` and its DLQ, `learn-mcp-step-18-production-event-publish` and its DLQ, `learn-mcp-step-18-production-event-webhook-retry` and its DLQ
- Workflow `learn-mcp-step-18-production-sales-report`; Durable Object exports `UserState` and `CompanyEvents` are owned by the production Worker and therefore get isolated namespaces automatically
- If dedicated enterprise databases are used, a separate production Hyperdrive/Neon database per enterprise tenant; never reuse staging Hyperdrive IDs

Production deployment order:

1. Create the D1, KV, Neon branch and migrations, queues and Hyperdrive.
2. Set production Worker secrets.
3. Deploy the production Worker, which registers Durable Object namespaces and the Workflow on its `workers.dev` origin (no custom domain, revised 2026-12-27).
4. Verify DNS/TLS and the production origin, then run smoke checks.

The Cloudflare free-plan D1 limit may block a new production database; check the account's D1 count before creating anything and resolve via `docs/costs-and-cleanup.md` if needed.

## 5. Secrets and configuration handling

Secrets stay out of git and out of `cloudflare.config.ts` values. `cloudflare.config.ts` declares only `bindings.secret()` where needed.

Production and staging each need their own values for:

- `BETTER_AUTH_SECRET`
- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (prefer separate OAuth clients, or at minimum separate authorized redirect URIs for each origin)
- `SSO_ENCRYPTION_KEYRING`
- `ORDER_INTEGRITY_KEYRING`

Rules:

- Set deployed Worker secrets with `npx cf workers secrets update <NAME>` in your own terminal, against the intended Worker; never paste secret values into chat, the repo or issue trackers.
- Development values live in git-ignored `.dev.vars`; local files such as `.env.*` remain git-ignored.
- Eval-only values (`ANTHROPIC_API_KEY`, `STEP18_EVAL_MCP_TOKEN`) are local/CI secrets, not Worker bindings. Generate a separate eval token for production only if production evals are explicitly approved; do not run write-side evals against production.
- GitHub Actions stores Cloudflare account/API token and eval credentials as GitHub environment secrets. Use a narrowly scoped Cloudflare API token and separate protected GitHub environments for staging and production; production requires a manual reviewer.
- Rotate keys with a plan to keep previous keyring versions until old envelopes/tokens expire. Changing the production origin changes the OAuth/token audience, so clients must reconnect after the switch. Under the approved 2026-12-27 revision, production runs on its `workers.dev` origin.
- All `.env*`, `.dev.vars*` (except examples), `hyperdrive.json` and local connection strings stay untracked.

## 6. CI/CD, release and rollback

Extend the step-17 GitHub Actions workflow:

1. On pull requests / pushes: run typecheck, architecture check and tests in the Workers runtime.
2. On merge to `main`: build once for staging with `cf build --mode staging`, deploy that same Build Output with `cf deploy --prebuilt --mode staging`, then run/record staging verification and the eval pass-rate gate (staging eval script with `ANTHROPIC_API_KEY` from GitHub secrets; fail the job and block production when the pass rate is below `STEP18_EVAL_MIN_PASS_RATE`, which defaults to 100%).
3. Production: manual approval through a protected GitHub Environment. Build once for production (`cf build --mode production`) from the approved commit, deploy with `cf deploy --prebuilt --mode production`; do not rebuild between approval and deploy.
4. Keep `--mode` consistent with the mode recorded in Build Output; never deploy staging Build Output to production.
5. After production deploy, run a read-only smoke check on `/mcp` and verify the production `workers.dev` origin (no custom domain under the approved 2026-12-27 revision).
6. Rollback: use Cloudflare Worker versioned deployments to return production traffic to the last known good version; roll forward the code fix rather than reverting database migrations. Database changes must use expand/contract migrations so old and new versions overlap safely.
7. Gradual rollout where possible: upload the new version, move a small percentage of production traffic, watch errors/latency/DLQ/Workflow failures, then raise to 100% or roll back.

Rollback and release checklist must name the production version/tag, migration state and verification evidence; manual cross-client testing (Claude, Claude Desktop, ChatGPT) remains required before production release.

## 7. Verification and acceptance criteria

Before approval-to-implement: nothing changes.

After implementation and before any production traffic:

- [ ] `npm run typecheck`, architecture check and `npm test` pass in `step-18-deploy-and-test/`.
- [ ] Mode dry-runs validate development, staging and production configurations; production refuses missing production IDs/secrets/origin.
- [ ] A check confirms staging and production have different D1, KV, Hyperdrive, Neon branch, queue and Workflow names/IDs.
- [ ] D1 migrations and Neon migrations are applied in the intended environment only.
- [ ] Development uses local bindings and the `step-18-dev` Neon branch only.
- [ ] Staging has all DO/Queue/Workflow bindings working.
- [ ] Production `workers.dev` origin resolves with valid TLS and serves `/mcp`; production has all DO/Queue/Workflow bindings. (Custom domain was replaced by the approved 2026-12-27 revision.)
- [ ] Staging and production each pass tenant-isolation tests/smoke checks; no staging tenant or settings data appears in production.
- [ ] Auth/OAuth works on the production `workers.dev` origin; old-URL clients are told to reconnect.
- [ ] Post-deploy logs, traces, queue DLQ and Workflow health are checked; rollback drill is documented.

## 8. What you must provide or do by hand

1. **Approve the environment mapping** in section 2. The learner approved the 2026-12-27 revision: production uses its `workers.dev` origin because the Cloudflare account has no custom-domain zone. Optionally give a staging hostname; otherwise staging keeps `workers.dev`.
2. **Neon**: create or authorize creation of the `step-18-production` and `step-18-dev` branches from a clean baseline; provide connection strings only through git-ignored files or your own terminal. Never supply real client production data as a branch source.
3. **Hyperdrive**: for the production Neon branch, run the password-bearing `npx cf hyperdrive create` step in your own terminal when I provide the placeholder `hyperdrive.json`; give me only the returned ID and delete the file.
4. **Secrets**: generate fresh production-only values for the Worker secrets and Google OAuth setup; set them in your own terminal for `learn-mcp-step-18-production` (and confirm staging Worker values remain separate). Do not paste them in chat.
5. **GitHub**: add CI secrets/API token, configure protected `production` and `staging` environments, and confirm who approves production deploys.
6. **Plan approvals**: approve production resource creation and production deploy separately before I run each. No custom-domain attachment is needed under the approved 2026-12-27 revision. I will not deploy or push without explicit approval.

## 9. Approval record (2026-12-26)

The learner approved the proposed plan in chat on 2026-12-26. The five questions are answered as proposed:

1. The mapping in section 2 is approved: existing `learn-mcp-step-18` = staging, new `learn-mcp-step-18-production` = production.
2. Under the approved 2026-12-27 revision, production uses its `workers.dev` origin configured in `STEP18_PRODUCTION_WORKER_URL` / GitHub variable `PRODUCTION_WORKER_URL`; the agent does not read secret files and will record the public origin in release evidence only after the learner or CI confirms it.
3. Staging stays on its existing `workers.dev` URL (no staging custom hostname).
4. Production uses the separate clean Neon branch `step-18-production` (and development uses `step-18-dev`).
5. GitHub Actions deploys staging automatically on `main`, with manual approval on the protected `production` environment before production deploy.

The learner also reports that the production resources, environment variables and secrets have been created and set in their environment files. The agent cannot access those files and must not commit or paste their values; CI and the staging/production verification gates must confirm the fail-closed configuration and separation at release time.

## 10. Approved revision (2026-12-27): production `workers.dev` origin

The learner approved this revision in chat on 2026-12-27 after the agent checked the Cloudflare account and found no zones/domains (`cf zones list` returned empty), so the previously planned production custom hostname could not be attached.

- Production now uses the new production Worker's own `workers.dev` origin: `https://learn-mcp-step-18-production.sheikhhamza.workers.dev/`.
- `worker.domains` is not declared for production; `customDomains` is empty for production, as for staging and development.
- `STEP18_PRODUCTION_WORKER_URL` is required and fail-closed: it must be exactly the production Worker's HTTPS `workers.dev` origin (`https://learn-mcp-step-18-production.<account-subdomain>.workers.dev/`). `BETTER_AUTH_URL` and the production CI smoke check use that origin.
- GitHub repository variable `PRODUCTION_WORKER_URL` must be set to `https://learn-mcp-step-18-production.sheikhhamza.workers.dev/`; the previous `PRODUCTION_HOSTNAME` variable is no longer read.
- All other approved mappings stay as recorded in sections 2-9: separate production Worker, D1, KV, Hyperdrive, clean `step-18-production` Neon branch, queues/DLQs, Workflow, Durable Objects, secrets and protected `production` GitHub environment.
- This revision is a deliberate departure from the bootcamp's custom-domain expectation; release evidence and `CHANGELOG.md` must state that production runs on `workers.dev` and that no custom domain is attached.
