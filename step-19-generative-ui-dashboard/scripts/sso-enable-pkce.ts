import { decryptSsoClientSecret } from "../src/sso-secret-crypto.ts";
import { requireSsoSecretKeyring, type SsoKeyringLoadResult } from "../src/sso-secret-keyring.ts";
import { enterpriseProviderId, googleOidcEndpoints } from "../src/sso-provider-config.ts";

export const SSO_PKCE_CONFIRMATION_FLAG = "--confirm-enable-sso-pkce";

export interface EnableSsoPkceInput {
  readonly database: D1Database;
  readonly keyring: SsoKeyringLoadResult;
  readonly expectedProviderId: string;
  readonly expectedOrganizationId: string;
  readonly confirmationFlag?: string;
  readonly dryRun?: boolean;
}

export type SsoPkceOperatorMode = "help" | "dry-run" | "execute";
export type SsoPkceOperatorInput = {
  readonly expectedProviderId: string;
  readonly expectedOrganizationId: string;
};

export function parseSsoPkceOperatorArgs(args: readonly string[]): SsoPkceOperatorMode {
  if (args.length === 1 && args[0] === "--help") return "help";
  if (args.includes("--dry-run") && args.includes(SSO_PKCE_CONFIRMATION_FLAG)) {
    throw new Error("Conflicting or unsupported SSO PKCE operator flags");
  }
  if (args.length !== 2 || !args.includes("--local-only")) {
    throw new Error("Use --local-only with exactly one of --dry-run or --confirm-enable-sso-pkce");
  }
  if (args.includes("--dry-run") && !args.includes(SSO_PKCE_CONFIRMATION_FLAG)) return "dry-run";
  if (args.includes(SSO_PKCE_CONFIRMATION_FLAG) && !args.includes("--dry-run")) return "execute";
  throw new Error("Conflicting or unsupported SSO PKCE operator flags");
}

export function parseSsoPkceOperatorInput(value: unknown): SsoPkceOperatorInput {
  if (!isRecord(value) || Object.keys(value).length !== 2 ||
      typeof value.expectedProviderId !== "string" || value.expectedProviderId !== enterpriseProviderId ||
      typeof value.expectedOrganizationId !== "string" || value.expectedOrganizationId.length === 0) {
    throw new Error("Operator input must contain only the exact provider ID and expected organization ID");
  }
  return { expectedProviderId: value.expectedProviderId, expectedOrganizationId: value.expectedOrganizationId };
}

type ProviderRow = {
  id: string;
  issuer: string;
  oidcConfig: string | null;
  providerId: string;
  organizationId: string | null;
  userId: string;
  domain: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function readConfig(row: ProviderRow, expectedOrganizationId: string): Record<string, unknown> {
  if (!row.id || row.providerId !== enterpriseProviderId || row.organizationId !== expectedOrganizationId ||
      row.issuer !== googleOidcEndpoints.issuer || !row.userId || !row.domain || typeof row.oidcConfig !== "string") {
    throw new Error("SSO PKCE migration precondition failed");
  }
  let value: unknown;
  try {
    value = JSON.parse(row.oidcConfig);
  } catch {
    throw new Error("SSO PKCE migration precondition failed");
  }
  if (!isRecord(value) || value.issuer !== googleOidcEndpoints.issuer ||
      Object.entries(googleOidcEndpoints).some(([field, expected]) => value[field] !== expected) ||
      value.tokenEndpointAuthentication !== "client_secret_basic" ||
      !Array.isArray(value.scopes) || stableJson(value.scopes) !== stableJson(["openid", "email", "profile"]) ||
      typeof value.clientId !== "string" || value.clientId.length === 0 ||
      typeof value.clientSecret !== "string" || value.clientSecret.length === 0) {
    throw new Error("SSO PKCE migration precondition failed");
  }
  return value;
}

function assertPreserved(before: ProviderRow, after: ProviderRow, expectedOrganizationId: string,
  beforeConfig: Record<string, unknown>, afterConfig: Record<string, unknown>): void {
  if (after.id !== before.id || after.providerId !== before.providerId ||
      after.organizationId !== before.organizationId || after.issuer !== before.issuer ||
      after.organizationId !== expectedOrganizationId || after.userId !== before.userId ||
      after.domain !== before.domain || afterConfig.pkce !== true) {
    throw new Error("SSO PKCE migration verification failed");
  }
  const previous = { ...beforeConfig };
  const updated = { ...afterConfig };
  delete previous.pkce;
  delete updated.pkce;
  if (stableJson(previous) !== stableJson(updated)) throw new Error("SSO PKCE migration verification failed");
}

/**
 * One-time, compare-and-swap migration for the fixed enterprise SSO provider.
 * It changes only oidcConfig.pkce and never returns or logs provider credentials.
 */
export async function enableSsoProviderPkce(input: EnableSsoPkceInput): Promise<"migrated" | "already-enabled" | "dry-run"> {
  if ((!input.dryRun && input.confirmationFlag !== SSO_PKCE_CONFIRMATION_FLAG) ||
      input.expectedProviderId !== enterpriseProviderId || !input.expectedOrganizationId) {
    throw new Error("SSO PKCE migration requires the exact provider, organization, and execution confirmation flag");
  }

  const matches = await input.database.prepare(
    'SELECT id, issuer, oidcConfig, providerId, organizationId, userId, domain FROM "ssoProvider" WHERE providerId = ?1',
  ).bind(input.expectedProviderId).all<ProviderRow>();
  if (matches.results.length !== 1) throw new Error("SSO PKCE migration requires exactly one provider record");
  const before = matches.results[0];
  if (!before) throw new Error("SSO PKCE migration requires exactly one provider record");
  const beforeConfig = readConfig(before, input.expectedOrganizationId);
  const keyring = requireSsoSecretKeyring(input.keyring);
  await decryptSsoClientSecret(beforeConfig.clientSecret as string,
    { organizationId: input.expectedOrganizationId, providerId: input.expectedProviderId }, keyring);

  if (beforeConfig.pkce === true) return "already-enabled";
  if (beforeConfig.pkce !== false) throw new Error("SSO PKCE migration requires an explicit false value");
  if (input.dryRun) return "dry-run";

  const update = await input.database.prepare(
    `UPDATE "ssoProvider"
     SET oidcConfig = json_set(oidcConfig, '$.pkce', json('true'))
     WHERE id = ?1 AND providerId = ?2 AND organizationId = ?3 AND issuer = ?4
       AND oidcConfig = ?5 AND userId = ?6 AND domain = ?7
       AND json_type(oidcConfig, '$.pkce') = 'false'`,
  ).bind(before.id, before.providerId, before.organizationId, before.issuer, before.oidcConfig, before.userId, before.domain).run();
  if (update.meta.changes !== 1) throw new Error("SSO PKCE compare-and-swap failed; no migration was confirmed");

  const verified = await input.database.prepare(
    'SELECT id, issuer, oidcConfig, providerId, organizationId, userId, domain FROM "ssoProvider" WHERE providerId = ?1',
  ).bind(input.expectedProviderId).all<ProviderRow>();
  if (verified.results.length !== 1 || !verified.results[0]) throw new Error("SSO PKCE migration verification failed");
  const after = verified.results[0];
  const afterConfig = readConfig(after, input.expectedOrganizationId);
  assertPreserved(before, after, input.expectedOrganizationId, beforeConfig, afterConfig);
  return "migrated";
}

