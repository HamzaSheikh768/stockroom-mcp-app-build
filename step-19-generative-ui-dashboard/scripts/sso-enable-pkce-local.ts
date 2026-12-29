import { mkdtemp, rm, stat } from "node:fs/promises";
import { fileURLToPath, URL } from "node:url";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { build } from "esbuild";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { loadSsoSecretKeyring } from "../src/sso-secret-keyring.ts";
import { enableSsoProviderPkce, parseSsoPkceOperatorArgs, parseSsoPkceOperatorInput, SSO_PKCE_CONFIRMATION_FLAG } from "./sso-enable-pkce.ts";

const localPath = fileURLToPath(new URL("../.sso-local/", import.meta.url));

async function readOperatorInput(): Promise<ReturnType<typeof parseSsoPkceOperatorInput>> {
  let source = "";
  for await (const chunk of process.stdin) {
    source += String(chunk);
    if (source.length > 4_096) throw new Error("Operator input is too large");
  }
  return parseSsoPkceOperatorInput(JSON.parse(source) as unknown);
}

function help(): void {
  process.stdout.write(
    "Local-only SSO PKCE utility; it uses persistent Miniflare D1 at .sso-local and never connects to remote Cloudflare resources or loads env files.\n" +
    "Requires the existing local ssoProvider schema and row, plus SSO_ENCRYPTION_KEYRING set to a synthetic local keyring. Never use a production keyring.\n" +
    "Input on stdin must be JSON containing only expectedProviderId and expectedOrganizationId; do not include credentials or keys.\n" +
    "PowerShell dry run (replace the placeholder with the local organization ID):\n" +
    "'{\"expectedProviderId\":\"enterprise-google\",\"expectedOrganizationId\":\"<LOCAL_ORG_ID>\"}' | node --experimental-strip-types scripts/sso-enable-pkce-local.ts --local-only --dry-run\n" +
    `PowerShell local execution after reviewing dry-run output:\n'{\"expectedProviderId\":\"enterprise-google\",\"expectedOrganizationId\":\"<LOCAL_ORG_ID>\"}' | node --experimental-strip-types scripts/sso-enable-pkce-local.ts --local-only ${SSO_PKCE_CONFIRMATION_FLAG}\n`,
  );
}

async function main(): Promise<void> {
  const mode = parseSsoPkceOperatorArgs(process.argv.slice(2));
  if (mode === "help") {
    help();
    return;
  }
  const input = await readOperatorInput();
  const keyring = loadSsoSecretKeyring(process.env.SSO_ENCRYPTION_KEYRING);
  const storage = await stat(localPath).catch(() => null);
  if (!storage?.isDirectory()) throw new Error("The persistent local D1 directory must already exist");
  const bundleDirectory = await mkdtemp(join(tmpdir(), "step08-sso-pkce-worker-"));
  const bundlePath = join(bundleDirectory, "local-worker.mjs");
  try {
    await build({
      entryPoints: [fileURLToPath(new URL("./sso-enable-pkce-local-worker.ts", import.meta.url))],
      outfile: bundlePath,
      bundle: true,
      format: "esm",
      platform: "browser",
      target: "es2022",
    });
    const local = new Miniflare({
      ...convertV4MiniflareOptions({
        name: "step08-local-sso-pkce-maintenance",
        modules: true,
        scriptPath: bundlePath,
        d1Databases: { AUTH_DB: "step08-sso-provision-local-only" },
      }),
      resourcePersistencePath: localPath,
    });
    try {
      const database = await local.getD1Database("AUTH_DB");
      const result = await enableSsoProviderPkce({
        database,
        keyring,
        expectedProviderId: input.expectedProviderId,
        expectedOrganizationId: input.expectedOrganizationId,
        ...(mode === "dry-run" ? { dryRun: true } : { confirmationFlag: SSO_PKCE_CONFIRMATION_FLAG }),
      });
      if (result === "dry-run") process.stdout.write("Local dry run passed; no database rows were written.\n");
      else if (result === "already-enabled") process.stdout.write("Local provider already has PKCE enabled; no database rows were written.\n");
      else process.stdout.write("Local PKCE update completed and verified.\n");
    } finally {
      await local.dispose();
    }
  } finally {
    await rm(bundleDirectory, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => {
    process.stderr.write("Local SSO PKCE operation failed or could not be verified; inspect local D1 before retrying.\n");
    process.exitCode = 1;
  });
}

