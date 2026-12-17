import { spawnSync } from "node:child_process";
import { testConnections } from "./test-env.ts";
import { withPostgres } from "../src/postgres.ts";

function run(config: string, only?: string | string[]) {
  const args = ["./node_modules/vitest/vitest.mjs", "run", "--config", config];
  if (only) args.push(...(Array.isArray(only) ? only : [only]));
  const result = spawnSync(process.execPath, args, { stdio: "inherit" });
  return result.status ?? 1;
}

function runScript(file: string) {
  const result = spawnSync(process.execPath, [file], { stdio: "inherit" });
  return result.status ?? 1;
}

async function main() {
  const { connectorUrl } = testConnections();
  if (runScript("scripts/check-sales-query-guard.ts")) return 1;
  if (run("vitest.config.ts")) return 1;
  if (run("vitest.database.config.ts", "database.integration.ts")) return 1;
  if (run("vitest.database.config.ts", "order-import.integration.ts")) return 1;

  if (run("vitest.sales-worker.config.ts", "test/sales-tcp.probe.ts") === 0) {
    return run("vitest.sales-worker.config.ts", [
      "test/sales.integration.ts",
      "test/tenancy/oauth-business.test.ts",
      "test/tenancy/tenant-boundaries.test.ts",
    ]);
  }
  try {
    await withPostgres(connectorUrl, () => {}, (client) => client.query("SELECT 1"));
  } catch {
    console.error("Neither the Workers test pool nor Node could reach the test database. Check TEST_DATABASE_URL.");
    return 1;
  }
  console.info("The Workers pool could not complete the TCP probe. Running the sales suite against real Postgres in Node.");
  if (run("vitest.database.config.ts", "test/sales.integration.ts") !== 0) return 1;
  return run("vitest.sales-worker.config.ts", [
    "test/tenancy/oauth-business.test.ts",
    "test/tenancy/tenant-boundaries.test.ts",
  ]);
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : "Test setup failed.");
  process.exitCode = 1;
}

