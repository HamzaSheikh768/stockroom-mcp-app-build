## Local verification and configuration

Run these from this step folder. The SSO suites use isolated local D1/KV and synthetic credentials; `npm test` also requires the disposable PostgreSQL target accepted by `scripts/test-env.ts`.

```powershell
npx.cmd --no-install tsc --noEmit
npx.cmd --no-install vitest run --config vitest.sso.config.ts
npx.cmd --no-install vitest run --config vitest.sso-adapter-prototype.config.ts
npx.cmd --no-install vitest run --config vitest.config.ts test/auth.test.ts test/tenant.test.ts
npm.cmd test
```

The shared database uses `HYPERDRIVE`. A dedicated company needs a separate Neon project, its own Hyperdrive resource, and the non-secret `STEP07_ENTERPRISE_HYPERDRIVE_ID`; its local connection override is `LOCAL_ENTERPRISE_HYPERDRIVE_URL`. The tenant registry lives in D1. Business migrations use `DATABASE_URL_DIRECT` and `DEV_DATABASE_TARGET`, plus `ENTERPRISE_DATABASE_URL_DIRECT` and `DEV_ENTERPRISE_DATABASE_TARGET` when a dedicated target is configured. Authentication and SSO use the secret bindings `BETTER_AUTH_SECRET` and `SSO_ENCRYPTION_KEYRING`. Configure secrets through the Cloudflare secret flow; never put values in this README or in a tracked environment file.

No enterprise Neon project or production binding was configured or deployed for this implementation. Synthetic tests prove route selection and fail-closed behavior only; they do not prove a dedicated database can be reached or that production Google sign-in works. See [TENANCY.md](TENANCY.md) for recovery and isolation evidence, and [PHASE_3_STATUS.md](PHASE_3_STATUS.md) for this implementation's exact results and remaining gates.