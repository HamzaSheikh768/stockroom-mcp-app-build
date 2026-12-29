import { decryptSsoClientSecret, encryptSsoClientSecret, type SsoSecretKeyring } from "../src/sso-secret-crypto.ts";
import { enterpriseProviderId, googleOidcClientConfig, googleOidcEndpoints, isValidCompanyDomain } from "../src/sso-provider-config.ts";

export interface SsoProvisionStatement {
  bind(...values: unknown[]): SsoProvisionStatement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ success?: boolean; meta?: { changes?: number } }>;
}

export interface SsoProvisionDatabase {
  prepare(query: string): SsoProvisionStatement;
}

export interface SsoProvisionInput {
  readonly database: SsoProvisionDatabase;
  readonly keyring: SsoSecretKeyring;
  readonly organizationId: string;
  readonly ownerUserId: string;
  readonly domain: string;
  readonly clientId: string;
  readonly clientSecret: string;
}

export interface SsoProvisionPreflight {
  readonly schemaColumns: readonly string[];
  readonly organizationExists: boolean;
  readonly organizationName: string | null;
  readonly ownerRole: string | null;
  readonly providerCount: number;
}

type StoredProvider = {
  issuer: string;
  oidcConfig: string | null;
  userId: string;
  organizationId: string | null;
  domain: string;
};

const requiredColumns = ["id", "issuer", "oidcConfig", "samlConfig", "userId", "providerId", "organizationId", "domain"];

export function validateSsoProvisionInput(input: Omit<SsoProvisionInput, "database" | "keyring">): void {
  if (!input.organizationId || !input.ownerUserId || !input.clientId || !input.clientSecret ||
      !isValidCompanyDomain(input.domain)) {
    throw new Error("SSO provisioning input is incomplete or invalid");
  }
}

export async function buildSsoOidcConfig(input: Pick<SsoProvisionInput,
  "keyring" | "organizationId" | "clientId" | "clientSecret">): Promise<string> {
  const encrypted = await encryptSsoClientSecret(input.clientSecret,
    { organizationId: input.organizationId, providerId: enterpriseProviderId }, input.keyring);
  const oidcConfig = JSON.stringify({
    ...googleOidcClientConfig(input.clientId),
    clientSecret: encrypted,
  });
  const parsed = JSON.parse(oidcConfig) as { clientSecret: string; pkce: boolean };
  const decrypted = await decryptSsoClientSecret(parsed.clientSecret,
    { organizationId: input.organizationId, providerId: enterpriseProviderId }, input.keyring);
  if (decrypted !== input.clientSecret || parsed.pkce !== true || oidcConfig.includes(input.clientSecret)) {
    throw new Error("SSO provider configuration could not be safely prepared");
  }
  return oidcConfig;
}

export async function inspectSsoProvisionTarget(
  database: SsoProvisionDatabase,
  organizationId: string,
  ownerUserId: string,
): Promise<SsoProvisionPreflight> {
  let columns: Array<{ name: string; notnull: number }>;
  try {
    const result = await database.prepare('PRAGMA table_info("ssoProvider")').all<{ name: string; notnull: number }>();
    columns = result.results;
  } catch {
    throw new Error("Required SSO D1 schema is missing or incompatible");
  }
  const schemaColumns = columns.map((column) => column.name).sort();
  if (requiredColumns.some((name) => !schemaColumns.includes(name))) {
    throw new Error("Required SSO D1 schema is missing or incompatible");
  }

  try {
    const indexes = await database.prepare('PRAGMA index_list("ssoProvider")').all<{ name: string; unique: number }>();
    let providerIdIsUnique = false;
    for (const index of indexes.results.filter((candidate) => candidate.unique === 1)) {
      const safeIndexName = index.name.replace(/'/gu, "''");
      const indexedColumns = await database.prepare(`PRAGMA index_info('${safeIndexName}')`).all<{ name: string }>();
      if (indexedColumns.results.length === 1 && indexedColumns.results[0]?.name === "providerId") {
        providerIdIsUnique = true;
        break;
      }
    }
    const userIdColumn = columns.find((column) => column.name === "userId");
    const foreignKeys = await database.prepare('PRAGMA foreign_key_list("ssoProvider")')
      .all<{ table: string; from: string; to: string; on_delete: string }>();
    const userReferenceIsValid = foreignKeys.results.some((key) =>
      key.table === "user" && key.from === "userId" && key.to === "id" && key.on_delete.toUpperCase() === "CASCADE");
    if (!providerIdIsUnique || userIdColumn?.notnull !== 1 || !userReferenceIsValid) {
      throw new Error("incompatible constraints");
    }
  } catch {
    throw new Error("Required SSO D1 schema is missing or incompatible");
  }

  try {
    const organization = await database.prepare("SELECT id, name FROM organization WHERE id = ?1 LIMIT 1")
      .bind(organizationId).first<{ id: string; name: string }>();
    const owner = await database.prepare("SELECT role FROM member WHERE userId = ?1 AND organizationId = ?2 LIMIT 1")
      .bind(ownerUserId, organizationId).first<{ role: string }>();
    const count = await database.prepare('SELECT COUNT(*) AS count FROM "ssoProvider" WHERE providerId = ?1')
      .bind(enterpriseProviderId).first<{ count: number }>();
    return {
      schemaColumns,
      organizationExists: Boolean(organization),
      organizationName: organization?.name ?? null,
      ownerRole: owner?.role ?? null,
      providerCount: Number(count?.count ?? 0),
    };
  } catch {
    throw new Error("SSO provisioning preflight could not verify organization and membership state");
  }
}

async function matchesExisting(input: SsoProvisionInput, stored: StoredProvider): Promise<boolean> {
  if (stored.issuer !== googleOidcEndpoints.issuer || stored.organizationId !== input.organizationId ||
      stored.userId !== input.ownerUserId || stored.domain !== input.domain || !stored.oidcConfig) return false;
  try {
    const config: unknown = JSON.parse(stored.oidcConfig);
    if (typeof config !== "object" || config === null || !("clientSecret" in config) || typeof config.clientSecret !== "string") return false;
    const plaintext = await decryptSsoClientSecret(config.clientSecret,
      { organizationId: input.organizationId, providerId: enterpriseProviderId }, input.keyring);
    return plaintext === input.clientSecret && Object.entries(googleOidcEndpoints)
      .every(([field, value]) => field in config && config[field as keyof typeof config] === value) &&
      "clientId" in config && config.clientId === input.clientId &&
      "tokenEndpointAuthentication" in config && config.tokenEndpointAuthentication === "client_secret_basic" &&
      "pkce" in config && config.pkce === true &&
      "scopes" in config && Array.isArray(config.scopes) &&
      JSON.stringify(config.scopes) === JSON.stringify(["openid", "email", "profile"]);
  } catch {
    return false;
  }
}

/** Insert-only provider write. No public provider-management HTTP route calls this function. */
export async function provisionSsoProvider(input: SsoProvisionInput): Promise<"created" | "already-present"> {
  validateSsoProvisionInput(input);
  const preflight = await inspectSsoProvisionTarget(input.database, input.organizationId, input.ownerUserId);
  if (!preflight.organizationExists || (preflight.ownerRole !== "admin" && preflight.ownerRole !== "owner")) {
    throw new Error("SSO provisioning requires an existing organization and admin owner");
  }

  const readExisting = () => input.database.prepare('SELECT issuer, oidcConfig, userId, organizationId, domain FROM "ssoProvider" WHERE providerId = ?1 LIMIT 1')
    .bind(enterpriseProviderId).first<StoredProvider>();
  if (preflight.providerCount > 0) {
    const prior = await readExisting();
    if (prior && await matchesExisting(input, prior)) return "already-present";
    throw new Error("SSO provider already exists with different configuration");
  }

  const oidcConfig = await buildSsoOidcConfig(input);
  try {
    const result = await input.database.prepare(`
      INSERT INTO "ssoProvider" (id, issuer, oidcConfig, samlConfig, userId, providerId, organizationId, domain)
      SELECT ?1, ?2, ?3, NULL, ?4, ?5, ?6, ?7
      WHERE EXISTS (SELECT 1 FROM organization WHERE id = ?6)
        AND EXISTS (SELECT 1 FROM member WHERE userId = ?4 AND organizationId = ?6 AND role IN ('admin', 'owner'))
        AND NOT EXISTS (SELECT 1 FROM "ssoProvider" WHERE providerId = ?5)
    `).bind(crypto.randomUUID(), googleOidcEndpoints.issuer, oidcConfig, input.ownerUserId,
      enterpriseProviderId, input.organizationId, input.domain).run();
    if (result.success === false) throw new Error("insert failed");
    if (result.meta?.changes !== 1) {
      const raced = await readExisting();
      if (raced && await matchesExisting(input, raced)) return "already-present";
      throw new Error("preconditions changed");
    }
  } catch {
    const after = await readExisting();
    if (after && await matchesExisting(input, after)) return "already-present";
    throw new Error("SSO provider insert failed; inspect provider metadata before retrying");
  }

  const inserted = await readExisting();
  if (!inserted || !(await matchesExisting(input, inserted))) {
    throw new Error("SSO provider metadata verification failed after insertion");
  }
  return "created";
}

