import { spawnSync } from "node:child_process";
import { testConnections } from "./test-env.ts";
import { withPostgres } from "../src/postgres.ts";

// Why: Neon's free-tier compute can suspend between vitest phases, making the first
// connection after a long Worker suite exceed pg's 10-second timeout.
// Does: Warms the compute with retried, harmless SELECT 1 probes before DB suites.
async function warmDatabase(url: string): Promise<void> {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await withPostgres(url, () => {}, (client) => client.query("SELECT 1"));
      return;
    } catch {
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
  console.error("The test database did not wake up after four probes.");
}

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
  await warmDatabase(connectorUrl);
  if (run("vitest.database.config.ts", "database.integration.ts")) return 1;
  await warmDatabase(connectorUrl);
  if (run("vitest.database.config.ts", "order-import.integration.ts")) return 1;

  if (run("vitest.sales-worker.config.ts", "test/sales-tcp.probe.ts") === 0) {
    // Why: Reusing one Cloudflare pool after the long sales suite can make the OAuth Worker exit unexpectedly.
    // Does: Starts each database-backed Worker test file in a fresh Vitest process, in the same order.
    // If removed: A pool crash can fail npm test even after all completed assertions pass.
    // Kyun: Lambi sales suite ke baad aik hi Cloudflare pool reuse karne se OAuth Worker exit ho sakta hai.
    // Kya karta hai: Har database-backed Worker test file ko naye Vitest process mein isi order se chalata hai.
    // Agar hata dein: Saare completed assertions pass honay ke bawajood pool crash npm test fail kar sakta hai.
    if (run("vitest.sales-worker.config.ts", "test/sales.integration.ts")) return 1;
    if (run("vitest.sales-worker.config.ts", "test/tenancy/oauth-business.test.ts")) return 1;
    if (run("vitest.sales-worker.config.ts", "test/tenancy/tenant-boundaries.test.ts")) return 1;
    return run("vitest.sales-worker.config.ts", "test/tenancy/tasks.test.ts");
  }
  try {
    await withPostgres(connectorUrl, () => {}, (client) => client.query("SELECT 1"));
  } catch {
    console.error("Neither the Workers test pool nor Node could reach the test database. Check TEST_DATABASE_URL.");
    return 1;
  }
  console.info("The Workers pool could not complete the TCP probe. Running the sales suite against real Postgres in Node.");
  await warmDatabase(connectorUrl);
  if (run("vitest.database.config.ts", "test/sales.integration.ts") !== 0) return 1;
  // Why: The fallback also needs fresh Workers after its database-backed sales suite.
  // Does: Keeps OAuth and tenant boundary checks isolated when the TCP probe cannot run.
  // If removed: The fallback can hit the same pooled Worker exit as the normal path.
  // Kyun: Fallback mein bhi sales suite ke baad naye Workers chahiye.
  // Kya karta hai: TCP probe fail ho to OAuth aur tenant boundary checks alag chalata hai.
  // Agar hata dein: Fallback mein bhi wahi pooled Worker exit aa sakta hai.
  if (run("vitest.sales-worker.config.ts", "test/tenancy/oauth-business.test.ts")) return 1;
  if (run("vitest.sales-worker.config.ts", "test/tenancy/tenant-boundaries.test.ts")) return 1;
  return run("vitest.sales-worker.config.ts", "test/tenancy/tasks.test.ts");
}

try {
  process.exitCode = await main();
} catch {
  console.error("Test setup failed. Check local test configuration and database availability.");
  process.exitCode = 1;
}

