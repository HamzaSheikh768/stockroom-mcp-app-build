import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { testConnections } from "./scripts/test-env.ts";

const { connectorUrl } = testConnections();
export default defineConfig({
  test: {
    include: ["test/sales-tcp.probe.ts", "test/sales.integration.ts"],
    testTimeout: 30_000,
    provide: { postgresConnectorUrl: connectorUrl },
  },
  plugins: [cloudflareTest({ config: true, miniflare: { bindings: { DATABASE_URL: connectorUrl } } })],
});
