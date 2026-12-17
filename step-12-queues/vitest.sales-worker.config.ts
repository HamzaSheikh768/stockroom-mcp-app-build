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
      BETTER_AUTH_SECRET: "synthetic-sales-worker-auth-secret-only-123456789",
      ORDER_INTEGRITY_KEYRING: '{"activeKeyVersion":"test-v1","keys":{"test-v1":"3131313131313131313131313131313131313131313131313131313131313131"}}',
      SSO_ENCRYPTION_KEYRING: JSON.stringify({ activeKeyVersion: "test-k1", keys: { "test-k1": "3131313131313131313131313131313131313131313131313131313131313131" } }),
      HYPERDRIVE: { connectionString: connectorUrl },
      ENTERPRISE_HYPERDRIVE: { connectionString: connectorUrl },
    } },
  })],
});

