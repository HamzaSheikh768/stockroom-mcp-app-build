import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/skills.test.ts"],
    testTimeout: 10_000,
  },
});
