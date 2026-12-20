import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/auth-client-allowlist.test.ts"],
    testTimeout: 10_000,
  },
});
