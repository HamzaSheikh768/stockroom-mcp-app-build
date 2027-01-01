import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { resolveDeploymentEnvironment } from "../src/deployment-environment.ts";

const secretNames = [
  "BETTER_AUTH_SECRET",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "SSO_ENCRYPTION_KEYRING",
  "ORDER_INTEGRITY_KEYRING",
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
] as const;

function deploymentSecrets(listing: boolean): Record<string, string> {
  const values = new Map<string, string>();
  for (const line of readFileSync(".dev.vars", "utf8").split(/\r?\n/u)) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/u.exec(line);
    if (match) values.set(match[1]!, match[2]!);
  }
  const result: Record<string, string> = {};
  for (const name of secretNames) {
    if (listing && (name === "STRIPE_SECRET_KEY" || name === "STRIPE_WEBHOOK_SECRET")) continue;
    const value = values.get(name);
    if (!value?.trim() || value.includes("replace-with")) {
      throw new Error(`Set ${name} in the git-ignored .dev.vars before deploying.`);
    }
    result[name] = value;
  }
  return result;
}

function main(): void {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--prebuilt" && arg !== "--listing") || new Set(args).size !== args.length) {
    throw new Error("Use npm run deploy, deploy:listing, or deploy:prebuilt.");
  }
  const listing = args.includes("--listing");
  const deployment = resolveDeploymentEnvironment(listing ? "chatgpt-listing" : "", process.env);
  const accountId = process.env.STEP20_CLOUDFLARE_ACCOUNT_ID?.trim();
  if (!accountId || !/^[a-f0-9]{32}$/iu.test(accountId)) {
    throw new Error("Set STEP20_CLOUDFLARE_ACCOUNT_ID to the 32-character Cloudflare account ID.");
  }
  const output = resolve(".cloudflare");
  mkdirSync(output, { recursive: true });
  const secretsFile = resolve(output, `step20-deploy-secrets-${randomUUID()}.json`);
  writeFileSync(secretsFile, JSON.stringify(deploymentSecrets(listing)), { encoding: "utf8", mode: 0o600, flag: "wx" });
  try {
    const result = spawnSync(process.execPath, [
      "--use-system-ca", "./node_modules/cf/bin/cf", "deploy", ...(args.includes("--prebuilt") ? ["--prebuilt"] : []),
      ...(listing ? ["--mode", "chatgpt-listing"] : []),
      "--secrets-file", secretsFile,
    ], {
      stdio: "inherit",
      env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: accountId },
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      throw new Error(`cf deploy failed with exit code ${result.status ?? "unknown"} for ${deployment.workerName}.`);
    }
  } finally {
    unlinkSync(secretsFile);
  }
}

try { main(); }
catch (error) {
  console.error(error instanceof Error ? error.message : "Deployment validation failed.");
  process.exitCode = 1;
}
