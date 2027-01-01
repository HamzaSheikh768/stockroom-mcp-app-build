import { defineConfig } from "vitest/config";
import { testConnections } from "./scripts/test-env.ts";

const { connectorUrl } = testConnections();
export default defineConfig({
  test: {
    include: ["test/database.integration.ts", "test/sales.integration.ts", "test/order-import.integration.ts", "test/billing-db.integration.ts"],
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 30_000,
    provide: { postgresConnectorUrl: connectorUrl },
  },
});

