import { spawnSync } from "node:child_process";

const required = [
  "STEP09_WORKER_URL",
  "STEP09_CLOUDFLARE_ACCOUNT_ID",
  "STEP09_AUTH_D1_ID",
  "STEP09_SETTINGS_KV_ID",
  "STEP09_HYPERDRIVE_ID",
  "STEP09_ENTERPRISE_HYPERDRIVE_ID",
] as const;
const missing = required.filter((name) => !process.env[name]?.trim());
if (missing.length) throw new Error(`Set the Step 09 deployment settings in .env.cloudflare: ${missing.join(", ")}.`);

if (process.env.STEP09_HYPERDRIVE_ID?.trim() === process.env.STEP09_ENTERPRISE_HYPERDRIVE_ID?.trim()) {
  throw new Error("Step 09 needs distinct Hyperdrive configurations for the shared and dedicated databases.");
}

const workerUrl = new URL(process.env.STEP09_WORKER_URL!);
if (workerUrl.protocol !== "https:" || workerUrl.pathname !== "/" || workerUrl.search || workerUrl.hash) {
  throw new Error("STEP09_WORKER_URL must be the HTTPS origin of the Step 09 Worker.");
}

const result = spawnSync(process.execPath, ["./node_modules/cf/bin/cf", "deploy", ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: process.env.STEP09_CLOUDFLARE_ACCOUNT_ID!.trim() },
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;

