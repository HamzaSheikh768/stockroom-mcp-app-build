import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  envDir: "test/sso/empty-env",
  test: {
    include: ["test/sso-adapter-prototype/*.test.ts"],
    globalSetup: ["test/sso-adapter-prototype/setup.ts"],
    provide: { ssoAdapterMockBundlePath: "" },
    testTimeout: 30_000,
  },
  plugins: [cloudflareTest(({ inject }) => {
    const scriptPath = inject("ssoAdapterMockBundlePath");
    if (!scriptPath) throw new Error("SSO adapter prototype bundle path was not provided by global setup");
    return {
      config: "./cloudflare.sso-adapter-prototype.config.ts",
      remoteBindings: false,
      miniflare: {
        bindings: {
          BETTER_AUTH_SECRET: "synthetic-adapter-prototype-better-auth-secret-only",
          SSO_ENCRYPTION_KEY: "3131313131313131313131313131313131313131313131313131313131313131",
          SSO_ENCRYPTION_KEYRING: JSON.stringify({
            activeKeyVersion: "test-k1",
            keys: { "test-k1": "3131313131313131313131313131313131313131313131313131313131313131" },
          }),
        },
        serviceBindings: { SSO_MOCK: "synthetic-oidc" },
        workers: [{ name: "synthetic-oidc", modules: true, scriptPath }],
        d1Databases: { AUTH_DB: { id: "sso-adapter-prototype-local-d1" } },
        kvNamespaces: { SETTINGS_KV: "sso-adapter-prototype-local-kv" },
      },
    };
  })],
});
