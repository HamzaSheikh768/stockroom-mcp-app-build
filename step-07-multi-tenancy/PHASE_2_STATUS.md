# Phase 2 — Production SSO integration status

**Date:** 2026-12-13  
**Verdict:** **Phase 2 integration implemented and locally verified; NOT READY for production deployment.** Synthetic OIDC now reaches MCP OAuth authorization, consent, access-token issuance, token verification, and tenant membership enforcement. Real Google and deployed Worker behavior remain untested. No production resource was changed.

## Completed implementation

- `src/auth.ts` now exposes cached asynchronous `getAuth()`. Concurrent calls share one initialization promise, and a failed initialization clears the cache for retry. All known auth consumers in `src/index.ts`, `src/company.ts`, `src/pages/select-company.ts`, `src/pages/accept-invitation.ts`, and auth tests use it. Password login, invitations, and ordinary company selection remain available.
- The runtime auth uses the public Better Auth 1.7.30 Kysely adapter through `src/sso-adapter.ts`. The decorator delegates ordinary auth operations, wraps transaction callback adapters, decrypts only the fixed enterprise provider on trusted reads, and refuses provider create, bulk update, delete, deleteMany, consume, and increment. The installed SSO plugin needs one exact same-value `providerId` update while linking an account; that no-op update is allowed only when both provider row ID and fixed provider ID match, then its result is decrypted for the plugin. D1's transaction fallback remains sequential, not atomic.
- The SSO plugin is enabled with the fixed provider ID, preconfigured Google endpoint values, `member` provisioning, implicit account linking disabled, and native provider management paths disabled. Every SSO callback checks a verified email with the exact configured domain before a new membership is assigned. The trusted adapter rejects any provider row whose issuer or OIDC endpoints differ from the fixed Google values, before decrypting its secret. The callback does not add Google endpoints to browser `trustedOrigins`.
- The sign-in page offers optional company SSO. `src/pages/sso-activate.ts` derives the company from the fixed provider row, requires a linked SSO account and current D1 membership, activates that company server-side, and ignores browser-supplied organization IDs. The existing tenant module and token membership checks were not changed.
- `scripts/sso-provision.ts` performs insert-only local provisioning after checking an existing organization and admin/owner user. It encrypts the Client Secret before parameterized D1 insertion, accepts identical retries, and rejects mismatched records. `scripts/sso-provision-local.ts` exposes this through a local Miniflare D1 database under the git-ignored `.sso-local/` path, reading input from stdin and a keyring from the process environment. No provider or credential was registered in a production database.
- `TENANCY.md` records the verified-domain rule, optional login, multi-company behavior, and account-collision policy. The committed `0002_sso_provider.sql` migration was reused; no migration was applied remotely.

## Partially implemented or unverified

- The local CLI's TypeScript entrypoint and `--help` command ran, and its provisioning function passed disposable D1 tests. A complete CLI invocation against a separately prepared local D1 with an existing owner was not executed. It cannot provision a remote D1 database and is intentionally limited to local storage.
- The SSO landing's `oauth_query` continuation path is covered through local registration, authorization, SSO, company activation, consent, token issuance, `requireMcpAuth` verification, and `resolveTenant` membership checks. The test also calls the exported production `/mcp` Worker route and verifies that it accepts the token, then denies the same token after membership removal. A live external MCP client has not been exercised.
- Existing password-account email collisions fail closed without silent linking or duplicate users in the isolated tests. A verified, user-controlled recovery/linking flow is documented as necessary but is not implemented.
- The cached `getAuth()` concurrent-success path was tested. Initialization failure followed by retry was implemented but not directly forced in a test.
- D1 does not provide native interactive transactions for this adapter. A rejected SSO callback can leave a user/account/session database record without a browser session or enterprise membership. Recovery and cleanup of such partial records need an isolated test and an operator procedure before deployment.
- No real Google credentials, real Google callback, remote migration, Cloudflare secret, or deployed Worker was exercised. The fixed provider ID and endpoints are code configuration; an actual enterprise organization and Google OAuth client still need controlled setup after readiness gates pass.

## Test evidence

| Command | Result |
| --- | --- |
| `npx.cmd --no-install tsc --noEmit` | PASS |
| `npx.cmd --no-install vitest run --config vitest.sso.config.ts` | PASS: 7 files, 37 tests; mock Worker bundle cleaned after teardown |
| `npx.cmd --no-install vitest run --config vitest.sso-adapter-prototype.config.ts` | PASS: 1 file, 6 tests |
| `npx.cmd --no-install vitest run --config vitest.config.ts test/auth.test.ts` | PASS: 1 file, 20 tests, including ordinary auth with no SSO keyring |
| `npm.cmd run sso:provision:local -- --help` | PASS: TypeScript CLI started without reading credentials or opening D1 |

The isolated tests cover raw D1 ciphertext, decryption, wrong key/AAD and tamper rejection, fixed Google endpoint validation, fixed-provider immutability including the plugin's no-op row update, disabled management routes for GET/POST and trailing slashes, synthetic OIDC callback, production user-creation hook, new `member` role, preservation of a separate personal organization, company activation, removal before a later activation, outside-domain and unverified identity rejection, repeat provisioning, and a locally issued MCP access token accepted by the production Worker route and denied after membership removal. No test used a real Google Client Secret.

## Remaining gates

1. Exercise the deployed Worker with a real Google identity and an MCP client only after the local security gates and operator review. The local test exercises the exported production `/mcp` route with a synthetic OIDC identity and a real locally issued OAuth token.
2. Implement and test the account-collision recovery/linking process, or document an operator-controlled onboarding procedure that prevents collisions before enabling SSO for staff.
3. Test and document cleanup for partial D1 writes, callback retries, and concurrent SSO attempts. Recheck the provider row's fixed organization binding during any future provisioning/export process.
4. Only after these gates, run the committed migration against the intended Step 07 D1 using the repository's local-first procedure, configure the Worker keyring as a secret, and provision the real enterprise provider through a separately reviewed secure process. Those production actions were outside this phase and were not performed.
