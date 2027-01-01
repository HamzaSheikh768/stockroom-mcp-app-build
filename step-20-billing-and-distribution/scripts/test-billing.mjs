import { spawnSync } from "node:child_process";

for (const name of ["TEST_DATABASE_URL_DIRECT", "TEST_DATABASE_URL"]) {
  if (!process.env[name]) throw new Error(`Set ${name} in the git-ignored .env.test before running billing acceptance tests.`);
}

const suites = [
  ["role, ownership, concurrency", "vitest.config.ts", "test/billing.test.ts"],
  ["Checkout ownership and Stripe event order", "vitest.database.config.ts", "test/billing-db.integration.ts"],
  ["queued report and import cancellation", "vitest.billing-jobs.config.ts"],
];

for (const [label, config, file] of suites) {
  console.log(`\nBilling acceptance: ${label}`);
  const result = spawnSync(process.execPath, ["--use-system-ca", "node_modules/vitest/vitest.mjs", "run", "--config", config,
    ...(file ? [file] : [])], { stdio: "inherit", env: process.env });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
console.log("\nAll billing acceptance suites passed.");
