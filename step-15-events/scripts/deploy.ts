import { spawnSync } from "node:child_process";

// Why: A shared Step 15 deployment needs its own URL, account, D1, KV, and Hyperdrive IDs.
// Kyun: Shared Step 15 deploy ko apna URL, account, D1, KV, aur Hyperdrive IDs chahiye.
// Does: Stops deployment when one of these required values is missing.
// Kya karta hai: In mein se koi value na ho to deploy rok deta hai.
// If removed: The Worker could deploy with invalid resource bindings.
// Agar hata dein: Worker ghalat resource bindings ke sath deploy ho sakta hai.
const required = [
  "STEP15_WORKER_URL",
  "STEP15_CLOUDFLARE_ACCOUNT_ID",
  "STEP15_AUTH_D1_ID",
  "STEP15_SETTINGS_KV_ID",
  "STEP15_HYPERDRIVE_ID",
] as const;
const missing = required.filter((name) => !process.env[name]?.trim());
if (missing.length) throw new Error(`Set the Step 15 deployment settings in .env.cloudflare: ${missing.join(", ")}.`);

// Why: Enterprise routing is optional but cannot point to the shared database.
// Kyun: Enterprise routing optional hai magar shared database ko point nahi kar sakti.
// Does: Allows shared-only deploys and rejects duplicate Hyperdrive IDs.
// Kya karta hai: Sirf shared deploy chalata hai aur same Hyperdrive IDs reject karta hai.
// If removed: Matching IDs could route an enterprise tenant to the shared database.
// Agar hata dein: Same IDs enterprise tenant ko shared database tak le ja sakti hain.
if (process.env.STEP15_ENTERPRISE_HYPERDRIVE_ID?.trim() &&
    process.env.STEP15_HYPERDRIVE_ID?.trim() === process.env.STEP15_ENTERPRISE_HYPERDRIVE_ID.trim()) {
  throw new Error("Step 15 needs distinct Hyperdrive configurations for the shared and dedicated databases.");
}

// Why: Better Auth must use the exact public Step 15 Worker origin.
// Kyun: Better Auth ko Step 15 Worker ka sahi public origin chahiye.
// Does: Rejects a URL with an unsafe scheme, path, query, or fragment.
// Kya karta hai: Ghalat scheme, path, query, ya fragment wala URL reject karta hai.
// If removed: OAuth redirects could use the wrong Worker address.
// Agar hata dein: OAuth redirects ghalat Worker address par ja sakte hain.
const workerUrl = new URL(process.env.STEP15_WORKER_URL!);
if (workerUrl.protocol !== "https:" || workerUrl.pathname !== "/" || workerUrl.search || workerUrl.hash) {
  throw new Error("STEP15_WORKER_URL must be the HTTPS origin of the Step 15 Worker.");
}

const result = spawnSync(process.execPath, ["./node_modules/cf/bin/cf", "deploy", ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: process.env.STEP15_CLOUDFLARE_ACCOUNT_ID!.trim() },
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;

