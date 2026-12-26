import { defineConfig } from "vitest/config";

export default defineConfig({
  envDir: "test/sso/empty-env",
  test: { include: ["test/retrieval-db.integration.ts"], fileParallelism: false, testTimeout: 30_000,
    env: { STEP17_EMBEDDER: "deterministic", STEP08_EMBEDDER: "deterministic" } },
});

