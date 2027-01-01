import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { testConnections } from "./scripts/test-env.ts";

// npm test loads .env.test. Validate that it targets only the disposable test
// database before wiring its connector into the Worker integration tests.
const testDatabase = process.env.TEST_DATABASE_URL || process.env.TEST_DATABASE_URL_DIRECT
  ? testConnections().connectorUrl : "postgres://test:test@127.0.0.1:5432/test";
const listingTest = process.env.STEP20_TEST_LISTING_MODE === "chatgpt";

export default defineConfig({
  envDir: "test/sso/empty-env",
  test: {
    include: listingTest ? ["test/listing.worker.test.ts"] : [
      "test/audit.test.ts",
      "test/auth.test.ts",
      "test/auth-client-allowlist.test.ts",
      "test/billing.test.ts",
      "test/create-order.test.ts",
      "test/dashboard.test.ts",
      "test/destructive-confirmation.test.ts",
      "test/deployment-environment.test.ts",
      "test/events.test.ts",
      "test/input-validation.test.ts",
      "test/observability.test.ts",
      "test/order-import.test.ts",
      "test/skills.test.ts",
      "test/tenant.test.ts",
      "test/tenant-migrations.test.ts",
      "test/tenancy/tenant-routing.test.ts",
      "test/tenancy/user-draft.integration.ts",
      "test/widget-escaping.test.tsx",
      "test/widget-surface.test.ts",
    ],
    testTimeout: 30_000,
    fileParallelism: false,
    // Why: Each Cloudflare test worker starts every declared queue consumer. With
    //      the new event queues, eight isolated workers exhaust the local runner;
    //      one reused worker keeps the suite deterministic.
    isolate: false,
  },
  plugins: [cloudflareTest({
    config: true,
    remoteBindings: false,
    miniflare: {
      bindings: {
        BETTER_AUTH_SECRET: "test-only-synthetic-auth-test-secret-only-123456789",
        STRIPE_SECRET_KEY: "sk_test_synthetic_only",
        STRIPE_WEBHOOK_SECRET: "whsec_test_only_this_is_a_synthetic_secret",
        // Why: Local auth tests need fake Google config without contacting Google or using production secrets.
        // Kyun: Local auth tests ko Google se contact ya production secrets use kiye baghair fake config chahiye.
        // Does: Makes the Google sign-in route available to Worker tests with synthetic values.
        // Kya karta hai: Worker tests mein synthetic values se Google sign-in route available karta hai.
        // If removed: Tests may exercise a different auth configuration from the deployed Worker.
        // Agar hata dein: Tests deployed Worker se mukhtalif auth configuration check kar sakte hain.
        GOOGLE_CLIENT_ID: "test-google-client-id",
        GOOGLE_CLIENT_SECRET: "test-google-client-secret",
        ORDER_INTEGRITY_KEYRING: '{"activeKeyVersion":"test-v1","keys":{"test-v1":"3131313131313131313131313131313131313131313131313131313131313131"}}',
        SSO_ENCRYPTION_KEYRING: "",
        HYPERDRIVE: { connectionString: testDatabase },
        PUBLIC_LISTING_MODE: listingTest ? "chatgpt" : "",
      },
      d1Databases: { AUTH_DB: { id: "auth-regression-local-d1-only" } },
      kvNamespaces: { SETTINGS_KV: "auth-regression-local-kv-only" },
    },
  })],
});

