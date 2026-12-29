import { defineConfig } from "vitest/config";
import { testConnections } from "./scripts/test-env.ts";

const { connectorUrl } = testConnections();
export default defineConfig({
  test: {
    include: ["test/database.integration.ts", "test/sales.integration.ts", "test/order-import.integration.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    provide: { postgresConnectorUrl: connectorUrl },
  },
});

