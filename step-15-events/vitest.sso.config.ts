import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  envDir: "test/sso/empty-env",
  test: {
    include: ["test/sso/*.test.ts", "test/tenancy/tenant-routing.test.ts"],
    globalSetup: ["test/sso/setup.ts"],
    fileParallelism: false,
    provide: { ssoMockBundlePath: "" },
    testTimeout: 30_000,
  },
  plugins: [cloudflareTest(({ inject }) => {
    const scriptPath = inject("ssoMockBundlePath");
    if (!scriptPath) throw new Error("SSO mock bundle path was not provided by global setup");
    return {
      config: "./cloudflare.sso-test.config.ts",
      remoteBindings: false,
      miniflare: {
        bindings: {
          BETTER_AUTH_SECRET: "test-only-synthetic-sso-test-better-auth-secret-only",
          ORDER_INTEGRITY_KEYRING: '{"activeKeyVersion":"test-v1","keys":{"test-v1":"3131313131313131313131313131313131313131313131313131313131313131"}}',
          SSO_ENCRYPTION_KEY: "3131313131313131313131313131313131313131313131313131313131313131",
          SSO_ENCRYPTION_KEYRING: JSON.stringify({
            activeKeyVersion: "test-k1",
            keys: { "test-k1": "3131313131313131313131313131313131313131313131313131313131313131" },
          }),
          HYPERDRIVE: { connectionString: "postgres://synthetic:password@127.0.0.1:5432/sso_local_only" },
          ENTERPRISE_HYPERDRIVE: { connectionString: "postgres://synthetic:password@127.0.0.1:5432/sso_enterprise_local_only" },
          DATABASE_MODE: "development",
          // Why: Step 15 registers retrieval tools during every authenticated MCP request.
          // Kyun: Step 15 har authenticated MCP request par retrieval tools register karta hai.
          // Does: Supplies empty synthetic search settings for this SSO-only test.
          // Kya karta hai: Is SSO-only test ko khali synthetic search settings deta hai.
          // If removed: Tool registration throws before the SSO authorization assertion.
          // Agar hata dein: SSO authorization check se pehle tool registration error dega.
          RETRIEVAL_DEMO_ORG_IDS: "",
          POLICY_SEARCH_CUTOFF: "",
          PRODUCT_SEARCH_CUTOFF: "",
        },
        serviceBindings: { SSO_MOCK: "synthetic-oidc" },
        outboundService: "synthetic-oidc",
        workers: [{ name: "synthetic-oidc", modules: true, scriptPath }],
        d1Databases: {
          AUTH_DB: { id: "sso-test-local-d1-only" },
          MIGRATION_TEST_DB: { id: "sso-migration-local-d1-only" },
        },
        kvNamespaces: { SETTINGS_KV: "sso-test-local-kv-only" },
        // Why: The imported production Worker resolves UserState while registering MCP tools.
        // Kyun: Imported production Worker MCP tools register karte waqt UserState resolve karta hai.
        // Does: Provides a local Durable Object binding backed by the test class.
        // Kya karta hai: Test class wali local Durable Object binding deta hai.
        // If removed: The MCP request fails before the SSO test can inspect its result.
        // Agar hata dein: SSO test result dekhne se pehle MCP request fail ho jati hai.
        durableObjects: { USER_STATE: "UserState" },
      },
    };
  })],
});
