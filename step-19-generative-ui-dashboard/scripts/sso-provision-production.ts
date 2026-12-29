import { createHmac, hkdfSync } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildSsoOidcConfig,
  inspectSsoProvisionTarget,
  provisionSsoProvider,
  validateSsoProvisionInput,
  type SsoProvisionDatabase,
  type SsoProvisionStatement,
} from "./sso-provision.ts";
import { enterpriseProviderId, googleOidcClientConfig, isValidCompanyDomain, productionAuthDatabaseFor } from "../src/sso-provider-config.ts";
import { loadSsoSecretKeyring, requireSsoSecretKeyring } from "../src/sso-secret-keyring.ts";
import type { SsoSecretKeyring } from "../src/sso-secret-crypto.ts";

export const PRODUCTION_WRITE_CONFIRMATION = "--confirm-production-write";

export type SsoProductionMode = "dry-run" | "confirmed";

export interface SsoProductionArgs {
  readonly environment: "production";
  readonly databaseId: string;
  readonly organizationId: string;
  readonly ownerUserId: string;
  readonly domain: string;
  readonly credentialsFile: string;
  readonly mode: SsoProductionMode;
  readonly expectedFingerprint?: string;
}

export interface GoogleCredentials {
  readonly clientId: string;
  readonly clientSecret: string;
}

export interface SsoProductionTarget {
  readonly accountId: string;
  readonly uuid: string;
  readonly name: string;
}

export interface SsoProductionOperatorInput extends Omit<SsoProductionArgs, "credentialsFile"> {
  readonly target: SsoProductionTarget;
  /** The environment-resolved production D1 identity this operator must match. */
  readonly expectedTarget: SsoProductionTarget;
  readonly credentialsJson: string;
  readonly keyring: SsoSecretKeyring;
  readonly database: SsoProvisionDatabase;
}

export type SsoProductionResult =
  | {
      readonly status: "dry-run-ready";
      readonly databaseId: string;
      readonly databaseName: string;
      readonly organizationId: string;
      readonly organizationName: string;
      readonly adminUserId: string;
      readonly domain: string;
      readonly providerId: string;
      readonly clientId: string;
      readonly fingerprint: string;
    }
  | { readonly status: "created"; readonly providerId: string; readonly organizationId: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseSsoProductionArgs(args: readonly string[]): SsoProductionArgs {
  const values = new Map<string, string>();
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    const value = args[index + 1];
    if (!flag?.startsWith("--") || !value || value.startsWith("--") || values.has(flag)) {
      throw new Error("Invalid SSO provisioning arguments");
    }
    values.set(flag, value);
    index += 1;
  }

  const environment = values.get("--environment");
  const databaseId = values.get("--database-id");
  const organizationId = values.get("--organization-id");
  const ownerUserId = values.get("--owner-user-id");
  const domain = values.get("--domain");
  const credentialsFile = values.get("--credentials-file");
  const dryRun = values.get("--dry-run");
  const confirmation = values.get(PRODUCTION_WRITE_CONFIRMATION);
  const expectedFingerprint = values.get("--expected-preflight-fingerprint");
  const allowed = new Set([
    "--environment", "--database-id", "--organization-id", "--owner-user-id", "--domain",
    "--credentials-file", "--dry-run", PRODUCTION_WRITE_CONFIRMATION, "--expected-preflight-fingerprint",
  ]);
  if ([...values.keys()].some((key) => !allowed.has(key)) || environment !== "production" ||
      !databaseId || !organizationId || !ownerUserId || !domain || !credentialsFile ||
      Boolean(dryRun) === Boolean(confirmation)) {
    throw new Error("Select production, provide exact target IDs, and choose exactly one operation mode");
  }
  if ((dryRun && dryRun !== "true") || (confirmation && confirmation !== "true")) {
    throw new Error("Invalid production confirmation flag");
  }
  if (dryRun && expectedFingerprint) throw new Error("Dry-run does not accept a preflight fingerprint");
  if (confirmation && (!expectedFingerprint || !/^[a-f0-9]{64}$/u.test(expectedFingerprint))) {
    throw new Error("Confirmed mode requires the fingerprint from a successful dry-run");
  }
  return {
    environment,
    databaseId,
    organizationId,
    ownerUserId,
    domain,
    credentialsFile,
    mode: dryRun ? "dry-run" : "confirmed",
    ...(expectedFingerprint ? { expectedFingerprint } : {}),
  };
}

export function parseGoogleCredentials(credentialsJson: string): GoogleCredentials {
  let parsed: unknown;
  try {
    parsed = JSON.parse(credentialsJson);
  } catch {
    throw new Error("Google credentials file is not valid JSON");
  }
  if (!isRecord(parsed) || !isRecord(parsed.web) || "installed" in parsed) {
    throw new Error("Google credentials must contain exactly one web OAuth client");
  }
  const clientId = parsed.web.client_id;
  const clientSecret = parsed.web.client_secret;
  if (typeof clientId !== "string" || clientId.trim().length === 0) {
    throw new Error("Google web OAuth Client ID is missing");
  }
  if (typeof clientSecret !== "string" || clientSecret.length === 0) {
    throw new Error("Google web OAuth Client Secret is missing");
  }
  return { clientId, clientSecret };
}

function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalize(item)}`).join(",")}}`;
}

export function createSsoPreflightFingerprint(input: SsoProductionOperatorInput,
  state: Awaited<ReturnType<typeof inspectSsoProvisionTarget>>,
  effectiveProviderConfig: Record<string, unknown>): string {
  const activeKey = input.keyring.keys[input.keyring.activeKeyVersion];
  if (!activeKey || activeKey.byteLength !== 32) throw new Error("SSO fingerprint key is unavailable");
  const fingerprintKey = new Uint8Array(hkdfSync(
    "sha256",
    activeKey,
    "step08-sso-provision-fingerprint-salt-v1",
    "step08-sso-provision-preflight-hmac-v1",
    32,
  ));
  const stableState = {
    environment: input.environment,
    accountId: input.expectedTarget.accountId,
    databaseId: input.databaseId,
    databaseName: input.target.name,
    organizationId: input.organizationId,
    organizationName: state.organizationName,
    ownerUserId: input.ownerUserId,
    domain: input.domain,
    providerId: enterpriseProviderId,
    keyVersion: input.keyring.activeKeyVersion,
    effectiveProviderConfig,
    schemaColumns: [...state.schemaColumns],
    organizationExists: state.organizationExists,
    ownerRole: state.ownerRole,
    providerCount: state.providerCount,
  };
  return createHmac("sha256", fingerprintKey).update(canonicalize(stableState)).digest("hex");
}

export async function runSsoProductionOperator(input: SsoProductionOperatorInput): Promise<SsoProductionResult> {
  const expected = input.expectedTarget;
  if (input.environment !== "production" || input.databaseId !== expected.uuid ||
      input.target.accountId !== expected.accountId ||
      input.target.uuid !== expected.uuid || input.target.name !== expected.name) {
    throw new Error("Production D1 target does not match the Step 08 auth database");
  }
  if (input.mode === "confirmed" && !input.expectedFingerprint) {
    throw new Error("Confirmed mode requires the fingerprint from a successful dry-run");
  }
  if (!isValidCompanyDomain(input.domain)) throw new Error("Company domain is invalid");

  const credentials = parseGoogleCredentials(input.credentialsJson);
  const provisionInput = {
    organizationId: input.organizationId,
    ownerUserId: input.ownerUserId,
    domain: input.domain,
    clientId: credentials.clientId,
    clientSecret: credentials.clientSecret,
  };
  validateSsoProvisionInput(provisionInput);

  const effectiveProviderConfig: Record<string, unknown> = {
    ...googleOidcClientConfig(credentials.clientId),
    clientSecret: credentials.clientSecret,
  };
  // Validate the encrypt/decrypt path before either displaying a dry-run or writing.
  await buildSsoOidcConfig({ ...provisionInput, keyring: input.keyring });

  const state = await inspectSsoProvisionTarget(input.database, input.organizationId, input.ownerUserId);
  if (!state.organizationExists || !state.organizationName) throw new Error("Expected organization does not exist in the selected D1 database");
  if (state.ownerRole !== "admin" && state.ownerRole !== "owner") {
    throw new Error("Expected owner is not an admin or owner of the target organization");
  }
  if (state.providerCount !== 0) throw new Error("The fixed SSO provider already exists; provisioning is insert-only");

  const fingerprint = createSsoPreflightFingerprint(input, state, effectiveProviderConfig);
  if (input.mode === "dry-run") {
    return {
      status: "dry-run-ready",
      databaseId: input.databaseId,
      databaseName: input.target.name,
      organizationId: input.organizationId,
      organizationName: state.organizationName,
      adminUserId: input.ownerUserId,
      domain: input.domain,
      providerId: enterpriseProviderId,
      clientId: credentials.clientId,
      fingerprint,
    };
  }
  if (!input.expectedFingerprint || input.expectedFingerprint !== fingerprint) {
    throw new Error("Production preflight changed; run a new dry-run and review its fingerprint");
  }

  const result = await provisionSsoProvider({ ...provisionInput, database: input.database, keyring: input.keyring });
  if (result !== "created") throw new Error("A provider appeared during confirmation; no duplicate was accepted");
  return { status: "created", providerId: enterpriseProviderId, organizationId: input.organizationId };
}

export type CloudflareFetch = typeof fetch;

type CloudflareApiEnvelope = { readonly success?: unknown; readonly result?: unknown };
type D1QueryResult = { readonly results: unknown[]; readonly meta?: { readonly changes?: number }; readonly success?: boolean };

async function requestCloudflareApi(url: string, token: string, init: RequestInit, fetcher: CloudflareFetch): Promise<unknown> {
  if (!token.trim()) throw new Error("Cloudflare API token is unavailable");
  let response: Response;
  try {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    headers.set("Content-Type", "application/json");
    response = await fetcher(url, {
      ...init,
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error("Cloudflare D1 request failed; response details were suppressed");
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("Cloudflare D1 returned an invalid response");
  }
  if (!response.ok || !isRecord(payload) || payload.success !== true || !("result" in payload)) {
    throw new Error("Cloudflare D1 request was rejected; response details were suppressed");
  }
  return (payload as CloudflareApiEnvelope).result;
}

function d1ApiUrl(accountId: string, databaseId: string, operation: "query" | "metadata"): string {
  const suffix = operation === "query" ? "/query" : "";
  return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/d1/database/${encodeURIComponent(databaseId)}${suffix}`;
}

export function createCloudflareD1Database(accountId: string, databaseId: string, token: string,
  fetcher: CloudflareFetch = fetch): SsoProvisionDatabase {
  return {
    prepare(sql: string): SsoProvisionStatement {
      let parameters: readonly unknown[] = [];
      const execute = async (): Promise<D1QueryResult> => {
        const result = await requestCloudflareApi(d1ApiUrl(accountId, databaseId, "query"), token, {
          method: "POST",
          body: JSON.stringify({ sql, ...(parameters.length ? { params: parameters.map(String) } : {}) }),
        }, fetcher);
        if (!Array.isArray(result) || result.length !== 1 || !isRecord(result[0]) ||
            result[0].success === false || ("results" in result[0] && !Array.isArray(result[0].results))) {
          throw new Error("Cloudflare D1 query returned an invalid result");
        }
        return {
          results: Array.isArray(result[0].results) ? result[0].results : [],
          ...(isRecord(result[0].meta) && typeof result[0].meta.changes === "number"
            ? { meta: { changes: result[0].meta.changes } } : {}),
          ...(typeof result[0].success === "boolean" ? { success: result[0].success } : {}),
        };
      };
      const statement: SsoProvisionStatement = {
        bind(...values: unknown[]) {
          parameters = values;
          return statement;
        },
        async first<T>() {
          const result = await execute();
          return (result.results[0] as T | undefined) ?? null;
        },
        async all<T>() {
          const result = await execute();
          return { results: result.results as T[] };
        },
        async run() {
          const result = await execute();
          return { success: result.success, meta: result.meta };
        },
      };
      return statement;
    },
  };
}

interface D1TargetMetadata {
  readonly uuid?: string;
  readonly name?: string;
  readonly result?: D1TargetMetadata;
}

export function validateProductionTarget(value: unknown, expected: SsoProductionTarget): SsoProductionTarget {
  const result = isRecord(value) && isRecord(value.result) ? value.result : value;
  if (!isRecord(result) || typeof result.uuid !== "string" || typeof result.name !== "string" ||
      result.uuid !== expected.uuid || result.name !== expected.name) {
    throw new Error("Cloudflare D1 metadata does not match the expected production database");
  }
  return { accountId: expected.accountId, uuid: result.uuid, name: result.name };
}

export async function fetchCloudflareD1Target(databaseId: string, token: string, expected: SsoProductionTarget,
  fetcher: CloudflareFetch = fetch): Promise<SsoProductionTarget> {
  if (databaseId !== expected.uuid) throw new Error("Database ID must exactly match the Step 08 production AUTH_DB binding");
  const result = await requestCloudflareApi(d1ApiUrl(expected.accountId, databaseId, "metadata"), token,
    { method: "GET" }, fetcher);
  return validateProductionTarget(result, expected);
}

function usage(): string {
  return [
    "Production SSO provisioning; never run without reviewing the preflight.",
    "Dry-run requires D1 Metadata Read and D1 Read; confirmed writes also require D1 Write.",
    "Supply the token through CLOUDFLARE_API_TOKEN; never paste token values into arguments.",
    "If using the ignored .env file, load it with Node's --env-file option; never paste token values into arguments.",
    "Dry-run:",
    "  node --experimental-strip-types scripts/sso-provision-production.ts --environment production --database-id <AUTH_DB_ID> --organization-id <ORG_ID> --owner-user-id <OWNER_USER_ID> --domain <COMPANY_DOMAIN> --credentials-file <LOCAL_GOOGLE_JSON> --dry-run true",
    "Confirmed write (requires the fingerprint printed by dry-run):",
    "  node --experimental-strip-types scripts/sso-provision-production.ts --environment production --database-id <AUTH_DB_ID> --organization-id <ORG_ID> --owner-user-id <OWNER_USER_ID> --domain <COMPANY_DOMAIN> --credentials-file <LOCAL_GOOGLE_JSON> --confirm-production-write true --expected-preflight-fingerprint <FINGERPRINT>",
    "Supply SSO_ENCRYPTION_KEYRING from the approved secret store through the process environment. Never put credentials or keys in arguments.",
  ].join("\n") + "\n";
}

async function main(): Promise<void> {
  if (process.argv.length === 3 && process.argv[2] === "--help") {
    process.stdout.write(usage());
    return;
  }
  const expected = productionAuthDatabaseFor(process.env);
  const args = parseSsoProductionArgs(process.argv.slice(2));
  if (args.databaseId !== expected.id) {
    throw new Error("Database ID must exactly match the Step 08 production AUTH_DB binding");
  }
  const keyring = requireSsoSecretKeyring(loadSsoSecretKeyring(process.env.SSO_ENCRYPTION_KEYRING));
  const apiToken = process.env.CLOUDFLARE_API_TOKEN;
  if (!apiToken) throw new Error("Cloudflare API token is unavailable");
  let credentialsJson: string;
  try {
    credentialsJson = await readFile(args.credentialsFile, "utf8");
  } catch {
    throw new Error("Could not read the selected Google credentials file");
  }
  const expectedTarget: SsoProductionTarget = { accountId: expected.accountId, uuid: expected.id, name: expected.name };
  const target = await fetchCloudflareD1Target(args.databaseId, apiToken, expectedTarget);
  const database = createCloudflareD1Database(target.accountId, target.uuid, apiToken);
  const result = await runSsoProductionOperator({ ...args, target, expectedTarget, credentialsJson, keyring, database });
  if (result.status === "dry-run-ready") {
    process.stdout.write([
      "Dry-run ready. No D1 rows were written.",
      `Database ID: ${result.databaseId}`,
      `Database name: ${result.databaseName}`,
      `Organization ID: ${result.organizationId}`,
      `Organization name: ${result.organizationName}`,
      `Admin user ID: ${result.adminUserId}`,
      `Company domain: ${result.domain}`,
      `Provider ID: ${result.providerId}`,
      `Google Client ID: ${result.clientId}`,
      `Preflight fingerprint: ${result.fingerprint}`,
    ].join("\n") + "\n");
    return;
  }
  process.stdout.write(`Provider ${result.providerId} metadata verified for the expected organization.\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => {
    process.stderr.write("Production SSO provisioning stopped; verify preflight and inspect provider metadata before retrying.\n");
    process.exitCode = 1;
  });
}

