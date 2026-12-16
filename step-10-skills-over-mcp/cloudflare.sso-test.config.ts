import { bindings, defineConfig } from "cf/config";

export default defineConfig(() => ({
  worker: {
    name: "step-08-sso-infrastructure-test",
    compatibilityDate: "2026-12-16",
    entrypoint: "test/sso/mock-oidc.ts",
    env: {
      BETTER_AUTH_URL: bindings.text("http://localhost:8787"),
      BETTER_AUTH_SECRET: bindings.secret(),
      ORDER_INTEGRITY_KEYRING: bindings.secret(),
      SSO_ENCRYPTION_KEY: bindings.secret(),
      SSO_ENCRYPTION_KEYRING: bindings.secret(),
      AUTH_DB: bindings.d1(),
      MIGRATION_TEST_DB: bindings.d1(),
      SETTINGS_KV: bindings.kv(),
    },
  },
}));
