import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { provisionSsoProvider } from "../../scripts/sso-provision";
import { enableSsoProviderPkce, parseSsoPkceOperatorArgs, parseSsoPkceOperatorInput, SSO_PKCE_CONFIRMATION_FLAG } from "../../scripts/sso-enable-pkce";
import { loadSsoSecretKeyring, requireSsoSecretKeyring } from "../../src/sso-secret-keyring";
import { enterpriseProviderId, googleOidcEndpoints } from "../../src/sso-provider-config";
import { applySsoMigrations } from "./apply-migrations";

const organizationId = `synthetic-pkce-org-${crypto.randomUUID()}`;
const userId = `synthetic-pkce-owner-${crypto.randomUUID()}`;
const keyring = loadSsoSecretKeyring(env.SSO_ENCRYPTION_KEYRING);
const confirmationFlag = SSO_PKCE_CONFIRMATION_FLAG;

type StoredProvider = {
  id: string;
  issuer: string;
  oidcConfig: string;
  providerId: string;
  organizationId: string;
  userId: string;
  domain: string;
};

type Result<T> = { results: T[]; meta: { changes: number; last_row_id: number } };
type Hooks = {
  all?: <T>(sql: string, run: () => Promise<Result<T>>) => Promise<Result<T>>;
  run?: (sql: string, run: () => Promise<Result<unknown>>) => Promise<Result<unknown>>;
};

let original!: StoredProvider;
let originalConfig!: Record<string, unknown>;

function withHooks(hooks: Hooks): D1Database {
  return new Proxy(env.AUTH_DB, {
    get(target, property) {
      if (property === "prepare") return (query: string) => {
      let statement = env.AUTH_DB.prepare(query);
      const wrap = (): D1PreparedStatement => new Proxy(statement, {
        get(target, property) {
          if (property === "bind") return (...values: unknown[]) => {
            statement = target.bind(...values);
            return wrap();
          };
          if (property === "all") return <T>() => {
            const run = () => target.all<T>() as Promise<Result<T>>;
            return hooks.all ? hooks.all(query, run) : run();
          };
          if (property === "run") return () => {
            const run = () => target.run() as Promise<Result<unknown>>;
            return hooks.run ? hooks.run(query, run) : run();
          };
          const value: unknown = Reflect.get(target, property, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      return wrap();
      };
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

function migrationInput(overrides: Partial<Parameters<typeof enableSsoProviderPkce>[0]> = {}) {
  return {
    database: env.AUTH_DB,
    keyring,
    expectedProviderId: enterpriseProviderId,
    expectedOrganizationId: organizationId,
    confirmationFlag,
    ...overrides,
  };
}

async function readProvider(database: D1Database = env.AUTH_DB): Promise<StoredProvider[]> {
  const result = await database.prepare(
    'SELECT id, issuer, oidcConfig, providerId, organizationId, userId, domain FROM "ssoProvider" WHERE providerId = ?1',
  ).bind(enterpriseProviderId).all<StoredProvider>();
  return result.results;
}

async function setConfig(config: Record<string, unknown>, issuer = original.issuer,
  targetOrganizationId = organizationId): Promise<void> {
  await env.AUTH_DB.prepare('UPDATE "ssoProvider" SET issuer = ?1, organizationId = ?2, oidcConfig = ?3 WHERE id = ?4')
    .bind(issuer, targetOrganizationId, JSON.stringify(config), original.id).run();
}

beforeAll(async () => {
  await applySsoMigrations(env.AUTH_DB);
  const now = new Date().toISOString();
  await env.AUTH_DB.prepare('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?1, ?2, ?3, 1, ?4, ?4)')
    .bind(userId, "Synthetic PKCE owner", `${userId}@example.test`, now).run();
  await env.AUTH_DB.prepare('INSERT INTO organization (id, name, slug, createdAt) VALUES (?1, ?2, ?3, ?4)')
    .bind(organizationId, "Synthetic PKCE enterprise", organizationId, now).run();
  await env.AUTH_DB.prepare('INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?1, ?2, ?3, ?4, ?5)')
    .bind(crypto.randomUUID(), organizationId, userId, "admin", now).run();
  await provisionSsoProvider({ database: env.AUTH_DB, keyring: requireSsoSecretKeyring(keyring),
    organizationId, ownerUserId: userId, domain: "example.test", clientId: "synthetic-pkce-client",
    clientSecret: "synthetic-pkce-client-secret" });
  const [provider] = await readProvider();
  if (!provider) throw new Error("Synthetic provider setup failed");
  original = provider;
  originalConfig = JSON.parse(provider.oidcConfig) as Record<string, unknown>;
});

beforeEach(async () => setConfig({ ...originalConfig, pkce: false }));

afterEach(async () => {
  const rows = await readProvider();
  if (rows.length === 0) {
    await env.AUTH_DB.prepare('INSERT INTO "ssoProvider" (id, issuer, oidcConfig, samlConfig, userId, providerId, organizationId, domain) VALUES (?1, ?2, ?3, NULL, ?4, ?5, ?6, ?7)')
      .bind(original.id, original.issuer, JSON.stringify({ ...originalConfig, pkce: false }), userId,
        enterpriseProviderId, organizationId, "example.test").run();
  } else {
    await setConfig({ ...originalConfig, pkce: false });
  }
});

it("migrates false to true and preserves the ciphertext byte-for-byte", async () => {
  const [before] = await readProvider();
  if (!before) throw new Error("Synthetic provider is missing");
  const beforeConfig = JSON.parse(before.oidcConfig) as Record<string, unknown>;
  const ciphertext = beforeConfig.clientSecret;
  expect(await enableSsoProviderPkce(migrationInput())).toBe("migrated");
  const [after] = await readProvider();
  if (!after) throw new Error("Migrated provider is missing");
  const afterConfig = JSON.parse(after.oidcConfig) as Record<string, unknown>;
  expect(afterConfig.pkce).toBe(true);
  expect(afterConfig.clientSecret).toBe(ciphertext);
  expect(after.id).toBe(before.id);
  expect(after.providerId).toBe(before.providerId);
  expect(after.organizationId).toBe(before.organizationId);
  expect(after.issuer).toBe(before.issuer);
  expect(after.userId).toBe(before.userId);
  expect(after.domain).toBe(before.domain);
});

it("fails when the provider is missing", async () => {
  await env.AUTH_DB.prepare('DELETE FROM "ssoProvider" WHERE providerId = ?1').bind(enterpriseProviderId).run();
  await expect(enableSsoProviderPkce(migrationInput())).rejects.toThrow("exactly one provider record");
});

it("fails closed if duplicate provider rows are returned", async () => {
  const database = withHooks({
    all: async <T>(sql: string, run: () => Promise<Result<T>>) => {
      const result = await run();
      return sql.includes('FROM "ssoProvider"') ? { ...result, results: [...result.results, ...result.results] } : result;
    },
  });
  await expect(enableSsoProviderPkce(migrationInput({ database }))).rejects.toThrow("exactly one provider record");
});

it("rejects wrong organization and provider IDs before mutation", async () => {
  await expect(enableSsoProviderPkce(migrationInput({ expectedOrganizationId: "wrong-company" })))
    .rejects.toThrow("precondition failed");
  await expect(enableSsoProviderPkce(migrationInput({ expectedProviderId: "wrong-provider" })))
    .rejects.toThrow("exact provider, organization");
});

it.each([
  { label: "issuer", issuer: "https://issuer.attacker.invalid", config: null },
  { label: "endpoint", issuer: googleOidcEndpoints.issuer, config: { tokenEndpoint: "https://attacker.invalid/token" } },
])("rejects an unexpected provider $label", async ({ issuer, config }) => {
  await setConfig({ ...originalConfig, ...(config ?? {}), pkce: false }, issuer);
  await expect(enableSsoProviderPkce(migrationInput())).rejects.toThrow("precondition failed");
});

it("rejects an invalid encrypted-secret envelope", async () => {
  await setConfig({ ...originalConfig, clientSecret: "plaintext-rejected", pkce: false });
  await expect(enableSsoProviderPkce(migrationInput())).rejects.toThrow();
});

it("rejects a missing encryption key before writing", async () => {
  await expect(enableSsoProviderPkce(migrationInput({ keyring: loadSsoSecretKeyring(undefined) })))
    .rejects.toThrow("keyring is unavailable");
  expect(JSON.parse((await readProvider())[0]!.oidcConfig).pkce).toBe(false);
});

it("does not rewrite a provider whose PKCE is already enabled", async () => {
  await setConfig({ ...originalConfig, pkce: true });
  const before = (await readProvider())[0]?.oidcConfig;
  expect(await enableSsoProviderPkce(migrationInput())).toBe("already-enabled");
  expect((await readProvider())[0]?.oidcConfig).toBe(before);
});

it("detects a concurrent compare-and-swap conflict", async () => {
  let raced = false;
  const database = withHooks({
    run: async (sql, run) => {
      if (sql.includes("json_set") && !raced) {
        raced = true;
        await env.AUTH_DB.prepare('UPDATE "ssoProvider" SET oidcConfig = json_set(oidcConfig, \'$.pkce\', json(\'true\')) WHERE providerId = ?1')
          .bind(enterpriseProviderId).run();
      }
      return run();
    },
  });
  await expect(enableSsoProviderPkce(migrationInput({ database }))).rejects.toThrow("compare-and-swap failed");
});

it("fails verification if the post-update read does not match", async () => {
  let reads = 0;
  const database = withHooks({
    all: async <T>(sql: string, run: () => Promise<Result<T>>) => {
      const result = await run();
      if (sql.includes('FROM "ssoProvider"') && ++reads === 2) {
        return { ...result, results: result.results.map((row) => Object.assign({}, row, { issuer: "https://verification-failure.invalid" })) };
      }
      return result;
    },
  });
  await expect(enableSsoProviderPkce(migrationInput({ database }))).rejects.toThrow();
});

it("requires the explicit confirmation flag", async () => {
  await expect(enableSsoProviderPkce(migrationInput({ confirmationFlag: undefined })))
    .rejects.toThrow("confirmation flag");
  expect(JSON.parse((await readProvider())[0]!.oidcConfig).pkce).toBe(false);
});

it("dry-run validates the complete provider but performs no D1 row write", async () => {
  const before = (await readProvider())[0];
  expect(before).toBeDefined();
  expect(await enableSsoProviderPkce(migrationInput({ dryRun: true }))).toBe("dry-run");
  expect((await readProvider())[0]).toEqual(before);
});

it("requires local-only mode and exactly one safe operator action", () => {
  expect(parseSsoPkceOperatorArgs(["--local-only", "--dry-run"])).toBe("dry-run");
  expect(parseSsoPkceOperatorArgs(["--local-only", SSO_PKCE_CONFIRMATION_FLAG])).toBe("execute");
  expect(parseSsoPkceOperatorArgs(["--help"])).toBe("help");
  expect(() => parseSsoPkceOperatorArgs(["--dry-run"])).toThrow("--local-only");
  expect(() => parseSsoPkceOperatorArgs(["--local-only"])).toThrow("exactly one");
  expect(() => parseSsoPkceOperatorArgs(["--local-only", "--dry-run", SSO_PKCE_CONFIRMATION_FLAG])).toThrow("Conflicting");
  expect(() => parseSsoPkceOperatorArgs(["--local-only", "--force"])).toThrow("Conflicting");
});

it("accepts only the fixed provider ID and organization ID on stdin", () => {
  expect(parseSsoPkceOperatorInput({ expectedProviderId: enterpriseProviderId, expectedOrganizationId: organizationId }))
    .toEqual({ expectedProviderId: enterpriseProviderId, expectedOrganizationId: organizationId });
  expect(() => parseSsoPkceOperatorInput({ expectedProviderId: "wrong", expectedOrganizationId: organizationId }))
    .toThrow("exact provider ID");
  expect(() => parseSsoPkceOperatorInput({ expectedProviderId: enterpriseProviderId,
    expectedOrganizationId: organizationId, unexpected: "synthetic-extra-field" })).toThrow("only the exact");
});
