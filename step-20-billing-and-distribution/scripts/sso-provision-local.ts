import { mkdir } from "node:fs/promises";
import { fileURLToPath, URL } from "node:url";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { loadSsoSecretKeyring, requireSsoSecretKeyring } from "../src/sso-secret-keyring.ts";
import { provisionSsoProvider } from "./sso-provision.ts";

const localPath = fileURLToPath(new URL("../.sso-local/", import.meta.url));

type InputDocument = {
  organizationId?: unknown;
  ownerUserId?: unknown;
  domain?: unknown;
  clientId?: unknown;
  clientSecret?: unknown;
};

async function stdinDocument(): Promise<InputDocument> {
  let data = "";
  for await (const chunk of process.stdin) {
    data += String(chunk);
    if (data.length > 16_384) throw new Error("Provisioning input is too large");
  }
  const parsed: unknown = JSON.parse(data);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("Invalid input");
  return parsed as InputDocument;
}

async function main(): Promise<void> {
  if (process.argv.length === 3 && process.argv[2] === "--help") {
    process.stdout.write("Local-only D1 provisioner. Set SSO_ENCRYPTION_KEYRING and pipe a JSON object with organizationId, ownerUserId, domain, clientId, and clientSecret on stdin. The organization and admin/owner user must already exist in .sso-local D1. Never put credentials in command arguments.\n");
    return;
  }
  if (process.argv.length !== 2) throw new Error("Pass provisioning input on stdin, never as command arguments");
  const keyring = requireSsoSecretKeyring(loadSsoSecretKeyring(process.env.SSO_ENCRYPTION_KEYRING));
  const input = await stdinDocument();
  if (typeof input.organizationId !== "string" || typeof input.ownerUserId !== "string" ||
      typeof input.domain !== "string" || typeof input.clientId !== "string" ||
      typeof input.clientSecret !== "string") throw new Error("Invalid input");
  await mkdir(localPath, { recursive: true });
  const local = new Miniflare({
    ...convertV4MiniflareOptions({
      name: "local-provision",
      modules: true,
      script: "export default { fetch() { return new Response('local-only') } }",
      d1Databases: { AUTH_DB: "step08-sso-provision-local-only" },
    }),
    resourcePersistencePath: localPath,
  });
  try {
    const database = await local.getD1Database("AUTH_DB");
    const result = await provisionSsoProvider({ database, keyring, organizationId: input.organizationId,
      ownerUserId: input.ownerUserId, domain: input.domain, clientId: input.clientId,
      clientSecret: input.clientSecret });
    process.stdout.write(`Local SSO provider ${result}.\n`);
  } finally {
    await local.dispose();
  }
}

main().catch(() => {
  process.stderr.write("Local SSO provisioning failed; verify the local D1 schema, owner membership, and input.\n");
  process.exitCode = 1;
});

