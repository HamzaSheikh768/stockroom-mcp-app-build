import { spawnSync } from "node:child_process";

const result = spawnSync(process.execPath,
  ["./node_modules/vitest/vitest.mjs", "run", "--config", "vitest.config.ts"],
  { stdio: "inherit", env: { ...process.env, STEP20_TEST_LISTING_MODE: "chatgpt" } });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
