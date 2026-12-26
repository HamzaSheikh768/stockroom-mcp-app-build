import { defineConfig } from "vitest/config";

export default defineConfig({
  envDir: "test/sso/empty-env",
  test: { include: ["test/retrieval.test.ts", "test/policy-tool.test.ts"], fileParallelism: false,
    env: { STEP17_EMBEDDER: "deterministic" } },
});

