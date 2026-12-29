import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
let name;
let host;
let database;
let user;
let password;
let dryRun;
if (args[0] === "--from-env") {
  if (args.length > 2 || (args[1] && args[1] !== "--dry-run")) {
    console.error("Usage: node --env-file=.env.hyperdrive scripts/create-hyperdrive.mjs --from-env [--dry-run]");
    process.exit(2);
  }
  const rawUrl = process.env.LOCAL_HYPERDRIVE_URL;
  if (!rawUrl) {
    console.error("LOCAL_HYPERDRIVE_URL is missing from .env.hyperdrive.");
    process.exit(2);
  }
  let url;
  try { url = new URL(rawUrl); }
  catch { console.error("LOCAL_HYPERDRIVE_URL is not a PostgreSQL URL."); process.exit(2); }
  name = "learn-mcp-step-19";
  host = url.hostname;
  database = decodeURIComponent(url.pathname.slice(1));
  user = decodeURIComponent(url.username);
  password = decodeURIComponent(url.password);
  dryRun = args[1] === "--dry-run";
  if (!["postgres:", "postgresql:"].includes(url.protocol) ||
      host !== "ep-empty-snow-bo1fzj9a.c-11.us-east-2.aws.neon.tech" ||
      user !== "stockroom_connector" || !database || !password) {
    console.error("The local URL must point to the step-19 Neon endpoint with the stockroom_connector role and a password.");
    process.exit(2);
  }
} else {
  [name, host, database, user] = args;
  dryRun = args[4] === "--dry-run";
  if (!name || !host || !database || !user || args.length > 5 || (args[4] && !dryRun)) {
    console.error("Usage: node scripts/create-hyperdrive.mjs <name> <host> <database> <user> [--dry-run]");
    process.exit(2);
  }
  if (process.stdin.isTTY) {
    console.error("Pipe the connector password to stdin from a hidden prompt. Do not put it in command arguments.");
    process.exit(2);
  }
  password = "";
  for await (const chunk of process.stdin) password += chunk.toString();
  password = password.replace(/\r?\n$/u, "");
  if (!password) {
    console.error("No connector password was received on stdin.");
    process.exit(2);
  }
}

const request = {
  name,
  origin: { host, port: 5432, database, user, password, scheme: "postgres" },
  caching: { disabled: true },
};
password = "";

const cf = fileURLToPath(new URL("../node_modules/cf/bin/cf", import.meta.url));
const result = spawnSync(process.execPath, [
  cf, "hyperdrive", "create", "--body", JSON.stringify(request), "--mode", "development",
  ...(dryRun ? ["--dry-run"] : []),
], { stdio: "inherit", windowsHide: true });
request.origin.password = "";
if (result.error) {
  console.error("Cloudflare CLI could not start.");
  process.exit(1);
}
process.exit(result.status ?? 1);
