# Changelog: Stockroom MCP Server (Step 18)

All dates are UTC. Releases use semantic version tags `vMAJOR.MINOR.PATCH` separate from the bootcamp submission tag `step-18-done`. Never include secrets, tokens, connection strings, personal data or real customer data here.

## v0.1.0 - release candidate, not yet deployed to production (commit `[redacted-commit]`, 2026-12-27)

This is the first production release candidate for the Step 18 server. **It is not a completed release:** staging eval, browser/oracle release gate and cross-client manual testing are still pending/blocked (see [VERIFICATION.md](VERIFICATION.md) and [REVIEW.md](REVIEW.md)). The version matches `package.json` (`0.1.0`); the learner creates the annotated `v0.1.0` tag only after the release review is ready and production approval is granted.

### Added

- Environment-aware Cloudflare configuration and fail-closed deployment descriptors for development, staging (`learn-mcp-step-18`) and production (`learn-mcp-step-18-production`), with separate D1 auth databases, KV settings namespaces, Hyperdrive configurations, Neon branches, queues/DLQs, Workflows and Durable Objects.
- Production `workers.dev` origin `https://learn-mcp-step-18-production.sheikhhamza.workers.dev/` (approved plan revision 2026-12-27; the account has no custom-domain zone and no custom domain is attached).
- GitHub Actions workflow `.github/workflows/step-18-deploy.yml`: tests on every push; on `main`, builds once, deploys staging from the prebuilt output, runs the staging eval pass-rate gate, then requires manual approval on the protected `production` GitHub environment before building/deploying production.
- Release governance files: `plan.md`, `RELEASE.md`, `REVIEW.md`, `manual-test-plan.md`, `VERIFICATION.md`, `verification/oracle.md` and `verification/browser/README.md`.
- Local staging smoke evidence (`/sign-in` 200, unauthenticated `/mcp` 401), staging rollback drill record and production provisioning record in `NOTES.md`.

### Changed

- Step 18 copies the Step 17 Stockroom server surface (36 tools and 21 widget resources: 4 dedicated MCP Apps and 17 shared tool-panel widgets) with per-environment resource names and origins.
- Staging `draft-01` eval expectation corrected to expect no widget (`null`) for `add_to_draft`.
- `create_product` tool-panel form fields aligned to the strict tool schema: `name`, `category`, `catalogPrice`.
- Stale Step 17 eval artifacts and a stale copied `verification/` folder removed from the Step 18 folder; `evals/README.md` corrected to 30 cases covering 28 of 36 tools and 21 widget resources.
- Production `BETTER_AUTH_URL` and OAuth resource/redirect expectations use the production `workers.dev` origin; clients connecting to production must use the production `/mcp` URL and sign in again (no production client has connected yet).

### Fixed

- `scripts/get-eval-token.ts` now passes `--mode <environment>` and the loaded `STEP18_*` deployment variables to `cf d1 query` when registering the local eval OAuth client, fixing `Unknown Cloudflare mode ""` and `Set STEP18_WORKER_URL for the staging environment`; it also accepts `--no-browser` so a private browser window can sign in as a different staging test company.
- `test/widget-surface.test.ts` now cross-checks registered tool widget URIs, eval `expectedWidget` values and tool-panel form keys against tool input schemas.
- Stale count comments in `src/tool-ui-config.ts`, `src/tool-widgets.ts` and `scripts/build-widgets.ts` updated to 17 tool-panel widgets.

### Security

- Production configuration fails closed on missing or reused staging resource identifiers; Worker runtime uses Hyperdrive and holds no direct production connection string.
- Secrets are Worker secret bindings only; staging and production values must be separate. No secret values are recorded in this changelog or other release documents.
- Tenant isolation, role checks, sealed confirmation tokens and row-level security are unchanged from the reviewed Step 17 implementation; cross-tenant test coverage remains part of the test suite.

### Verification

- **Level 1 (source code): pass on `[redacted-commit]`.** Local `npm run typecheck` exit 0 and `bash scripts/check-architecture.sh` passed 14 rule checks; CI job `test` passed the same checks on the commit.
- **Level 2 (automated tests): tests pass in CI; staging eval gate NOT passed.** CI run `[redacted-run]` attempt 7 job `test` succeeded; the staging job deployed `learn-mcp-step-18` (version `[redacted-id]`) and passed the `/sign-in` smoke check, then failed the eval gate because `ANTHROPIC_API_KEY` is missing (learner has 0 Anthropic credits). `evals/results.md` is absent and no pass rate is claimed.
- **Level 3 (browser): not run.** Step 18 staging D1 has 0 users/organizations; the learner must create staging test accounts and companies and sign in.
- **Level 4 (oracle): oracle draft prepared from seed SQL; live comparison not run.** See `verification/oracle.md`.
- **Cross-client manual plan (36 tools / 21 widgets, claude.ai + Claude Desktop + ChatGPT): not run.**
- **Production smoke and post-release watch: not run; production is not deployed.**

### Rollback notes

- This is the first production release, so there is **no previous production Worker version/deployment ID** to roll back to. The rollback target for a future release is the first deployed production version recorded in the release record.
- Migrations for production are already applied on the clean `step-18-production` Neon branch (26 business migrations) and the production D1 auth migrations (`0001`-`0003`) are applied; migrations are backward-compatible expand/contract changes and no destructive down migration is part of this release.
- Staging practice rollback was completed on 2026-12-26: rolling back across a secret update was refused by default (HTTP 400 `[10220] A secret has changed since this version was active`); the operator must confirm the secret change is safe and use the deployment-check bypass (or restore matching secrets). Restoring the intended staging version succeeded. See `NOTES.md`.
- Rolling back the Worker version does not change the production `workers.dev` origin; clients reconnect only if the origin/audience changes.
