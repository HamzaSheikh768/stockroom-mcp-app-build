import { defineConfig, mergeConfig } from "vitest/config";
import salesWorkerConfig from "./vitest.sales-worker.config.ts";

const config = mergeConfig(salesWorkerConfig, defineConfig({ test: {
  globalSetup: ["test/billing-jobs.setup.ts"],
  testTimeout: 120_000,
} }));
// Vite merges include arrays, so replace the inherited sales suite explicitly.
config.test ??= {};
config.test.include = ["test/billing-jobs.worker.test.ts"];
export default config;
