import { spawnSync } from "node:child_process";

const required = [
  "STEP10_WORKER_URL",
  "STEP10_CLOUDFLARE_ACCOUNT_ID",
  "STEP10_AUTH_D1_ID",
  "STEP10_SETTINGS_KV_ID",
  "STEP10_HYPERDRIVE_ID",
  "STEP10_ENTERPRISE_HYPERDRIVE_ID",
] as const;
const missing = required.filter((name) => !process.env[name]?.trim());
if (missing.length) throw new Error(`Set the Step 10 deployment settings in .env.cloudflare: ${missing.join(", ")}.`);

if (process.env.STEP10_HYPERDRIVE_ID?.trim() === process.env.STEP10_ENTERPRISE_HYPERDRIVE_ID?.trim()) {
  throw new Error("Step 10 needs distinct Hyperdrive configurations for the shared and dedicated databases.");
}

const workerUrl = new URL(process.env.STEP10_WORKER_URL!);
if (workerUrl.protocol !== "https:" || workerUrl.pathname !== "/" || workerUrl.search || workerUrl.hash) {
  throw new Error("STEP10_WORKER_URL must be the HTTPS origin of the Step 10 Worker.");
}

const result = spawnSync(process.execPath, ["./node_modules/cf/bin/cf", "deploy", ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: process.env.STEP10_CLOUDFLARE_ACCOUNT_ID!.trim() },
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;

