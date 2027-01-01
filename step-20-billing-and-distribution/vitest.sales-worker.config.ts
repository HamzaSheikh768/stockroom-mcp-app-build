import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { testConnections } from "./scripts/test-env.ts";

const { ownerUrl, connectorUrl } = testConnections();
export default defineConfig({
  test: {
    include: ["test/sales-tcp.probe.ts", "test/sales.integration.ts", "test/tenancy/*.test.ts"],
    testTimeout: 30_000,
    fileParallelism: false,
    provide: { postgresConnectorUrl: connectorUrl, postgresTestOwnerUrl: ownerUrl },
  },
  plugins: [cloudflareTest({
    config: true,
    remoteBindings: false,
    miniflare: { bindings: {
      BETTER_AUTH_SECRET: "test-only-synthetic-sales-worker-auth-secret-only-123456789",
      STRIPE_SECRET_KEY: "sk_test_synthetic_only",
      STRIPE_WEBHOOK_SECRET: "whsec_test_only_this_is_a_synthetic_secret",
      // Why: Sales Worker tests also initialize Better Auth while using local, synthetic bindings.
      // Kyun: Sales Worker tests bhi local synthetic bindings ke sath Better Auth initialize karte hain.
      // Does: Keeps Google OAuth configured without exposing a real client credential.
      // Kya karta hai: Asli client credential dikhaye baghair Google OAuth configured rakhta hai.
      // If removed: The test Worker would not match the production auth setup.
      // Agar hata dein: Test Worker production auth setup jaisa nahi rahega.
      GOOGLE_CLIENT_ID: "test-google-client-id",
      GOOGLE_CLIENT_SECRET: "test-google-client-secret",
      ORDER_INTEGRITY_KEYRING: '{"activeKeyVersion":"test-v1","keys":{"test-v1":"3131313131313131313131313131313131313131313131313131313131313131"}}',
      SSO_ENCRYPTION_KEYRING: JSON.stringify({ activeKeyVersion: "test-k1", keys: { "test-k1": "3131313131313131313131313131313131313131313131313131313131313131" } }),
      HYPERDRIVE: { connectionString: connectorUrl },
      ENTERPRISE_HYPERDRIVE: { connectionString: connectorUrl },
    } },
  })],
});

