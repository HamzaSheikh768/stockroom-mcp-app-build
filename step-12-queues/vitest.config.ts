import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  envDir: "test/sso/empty-env",
  test: {
    include: ["test/auth.test.ts", "test/auth-client-allowlist.test.ts", "test/tenant.test.ts", "test/tenancy/tenant-routing.test.ts", "test/tenant-migrations.test.ts", "test/skills.test.ts", "test/order-import.test.ts"],
    testTimeout: 30_000,
    fileParallelism: false,
  },
  plugins: [cloudflareTest({
    config: true,
    remoteBindings: false,
    miniflare: {
      bindings: {
        BETTER_AUTH_SECRET: "synthetic-auth-test-secret-only-123456789",
        ORDER_INTEGRITY_KEYRING: '{"activeKeyVersion":"test-v1","keys":{"test-v1":"3131313131313131313131313131313131313131313131313131313131313131"}}',
        SSO_ENCRYPTION_KEYRING: "",
        HYPERDRIVE: { connectionString: "postgres://test:test@127.0.0.1:5432/test" },
      },
      d1Databases: { AUTH_DB: { id: "auth-regression-local-d1-only" } },
      kvNamespaces: { SETTINGS_KV: "auth-regression-local-kv-only" },
    },
  })],
});

