import { defineConfig } from "vitest/config";
import { testConnections } from "./scripts/test-env.ts";

const { readerUrl } = testConnections();
export default defineConfig({
  test: {
    include: ["test/database.integration.ts", "test/sales.integration.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    provide: { postgresReaderUrl: readerUrl },
  },
});
