import { spawnSync } from "node:child_process";
import { resolveDeploymentEnvironment, type DeploymentMode } from "../src/deployment-environment.ts";

// Why: Staging and production must deploy only from an explicit, complete
// environment descriptor, never from a shared default or missing IDs.
// Kyun: Staging aur production sirf explicit, mukammal environment descriptor
// se deploy hon chahiye, shared default ya missing IDs se nahi.
// Does: Parses --mode and --prebuilt, validates the selected environment, then
// runs cf deploy with that exact mode and account.
// Kya karta hai: --mode aur --prebuilt parse karta hai, environment validate
// karta hai, phir cf deploy ko wahi mode aur account deta hai.
// If removed: A deploy could build or publish staging resources under another
// environment's bindings.
// Agar hata dein: Deploy kisi doosre environment ke bindings ke sath staging
// resources build ya publish kar sakta hai.
const deployModes = ["staging", "production"] as const;

function parseArgs(argv: readonly string[]): { mode: DeploymentMode; prebuilt: boolean } {
  let mode: string | undefined;
  let prebuilt = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === "--prebuilt") {
      if (prebuilt) throw new Error("Pass --prebuilt only once.");
      prebuilt = true;
      continue;
    }
    let value: string | undefined;
    if (arg === "--mode") {
      value = argv[index + 1];
      index += 1;
      if (!value || value.startsWith("--")) throw new Error("--mode needs a value: staging or production.");
    } else if (arg.startsWith("--mode=")) {
      value = arg.slice("--mode=".length);
    } else {
      throw new Error(`Unsupported deploy argument: ${arg}. Use --mode staging|production and --prebuilt.`);
    }
    if (mode !== undefined) throw new Error("Pass --mode only once.");
    mode = value;
  }
  if (mode !== "staging" && mode !== "production") {
    throw new Error("Pass --mode staging or --mode production.");
  }
  return { mode, prebuilt };
}

function main(): void {
  const { mode, prebuilt } = parseArgs(process.argv.slice(2));
  // Resolves fail-closed: every required ID, hostname and origin must be set
  // for the selected mode, and production must not reuse staging resources.
  const deployment = resolveDeploymentEnvironment(mode, process.env);
  const accountId = process.env.STEP18_CLOUDFLARE_ACCOUNT_ID?.trim();
  if (!accountId || !/^[a-f0-9]{32}$/iu.test(accountId)) {
    throw new Error("Set STEP18_CLOUDFLARE_ACCOUNT_ID to the 32-character Cloudflare account ID.");
  }
  const cfArgs = [
    "./node_modules/cf/bin/cf",
    "deploy",
    "--mode",
    mode,
    ...(prebuilt ? ["--prebuilt"] : []),
  ];
  const result = spawnSync(process.execPath, cfArgs, {
    stdio: "inherit",
    env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: accountId },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`cf deploy --mode ${mode} failed with exit code ${result.status ?? "unknown"} for ${deployment.workerName}.`);
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : "Deployment validation failed.");
  process.exitCode = 1;
}
