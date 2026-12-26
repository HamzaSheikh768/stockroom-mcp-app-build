import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import authMigration from "../../migrations/0001_auth.sql?raw";
import ssoProviderMigration from "../../migrations/0002_sso_provider.sql?raw";
import tenantDatabaseMigration from "../../migrations/0003_tenant_database_registry.sql?raw";

const database = env.MIGRATION_TEST_DB;
const existingUserId = "sso-migration-existing-auth-user";
const providerId = "sso-migration-provider";

async function insertUser(id: string, email: string): Promise<void> {
  const now = new Date().toISOString();
  await database.prepare(
    'INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?1, ?2, ?3, 0, ?4, ?4)',
  ).bind(id, "Migration fixture", email, now).run();
}

async function insertProvider(id: string, provider: string, userId: string | null): Promise<void> {
  await database.prepare(
    'INSERT INTO "ssoProvider" (id, issuer, oidcConfig, samlConfig, userId, providerId, organizationId, domain) VALUES (?1, ?2, NULL, NULL, ?3, ?4, NULL, ?5)',
  ).bind(id, "https://issuer.example.test", userId, provider, "example.test").run();
}

beforeAll(async () => {
  await database.exec(authMigration);
  await insertUser(existingUserId, "existing-auth-record@example.test");
  await database.exec(ssoProviderMigration);
  await database.exec(tenantDatabaseMigration);
});

describe("additive Better Auth SSO provider migration", () => {
  it("creates exactly the generated columns, SQLite types, nullability, and primary key", async () => {
    const result = await database.prepare('PRAGMA table_info("ssoProvider")').all<{
      name: string;
      type: string;
      notnull: number;
      dflt_value: string | null;
      pk: number;
    }>();

    expect(result.results.map((column) => column.name)).toEqual([
      "id", "issuer", "oidcConfig", "samlConfig", "userId", "providerId", "organizationId", "domain",
    ]);
    expect(result.results.map((column) => column.type.toLowerCase())).toEqual(Array(8).fill("text"));
    expect(result.results.map((column) => column.notnull)).toEqual([1, 1, 0, 0, 1, 1, 0, 1]);
    expect(result.results.map((column) => column.dflt_value)).toEqual(Array(8).fill(null));
    expect(result.results.map((column) => column.pk)).toEqual([1, 0, 0, 0, 0, 0, 0, 0]);
  });

  it("enforces providerId uniqueness and rejects a null userId", async () => {
    await insertUser("sso-migration-provider-owner", "provider-owner@example.test");
    await insertProvider("sso-migration-row-1", providerId, "sso-migration-provider-owner");

    await expect(insertProvider("sso-migration-row-2", providerId, "sso-migration-provider-owner")).rejects.toThrow();
    await expect(insertProvider("sso-migration-null-owner", "sso-migration-null-owner", null)).rejects.toThrow();
  });

  it("references user(id) and cascades provider deletion with its user", async () => {
    const foreignKeys = await database.prepare('PRAGMA foreign_key_list("ssoProvider")').all<{
      table: string;
      from: string;
      to: string;
      on_delete: string;
    }>();
    expect(foreignKeys.results).toContainEqual(expect.objectContaining({
      table: "user", from: "userId", to: "id", on_delete: "CASCADE",
    }));

    await insertUser("sso-migration-cascade-user", "cascade-user@example.test");
    await insertProvider("sso-migration-cascade-row", "sso-migration-cascade-provider", "sso-migration-cascade-user");
    await database.prepare('DELETE FROM "user" WHERE id = ?1').bind("sso-migration-cascade-user").run();
    const remaining = await database.prepare('SELECT id FROM "ssoProvider" WHERE id = ?1')
      .bind("sso-migration-cascade-row").first<{ id: string }>();
    expect(remaining).toBeNull();
  });

  it("preserves existing auth tables and records", async () => {
    const user = await database.prepare('SELECT id, email FROM "user" WHERE id = ?1')
      .bind(existingUserId).first<{ id: string; email: string }>();
    const oauthClient = await database.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'oauthClient'",
    ).first<{ name: string }>();

    expect(user).toEqual({ id: existingUserId, email: "existing-auth-record@example.test" });
    expect(oauthClient?.name).toBe("oauthClient");
  });
});

describe("tenant database routing registry migration", () => {
  it("creates the constrained organization tier and binding registry", async () => {
    const columns = await database.prepare("PRAGMA table_info(tenantDatabase)").all<{ name: string; notnull: number }>();
    expect(columns.results.map((column) => column.name)).toEqual(["organizationId", "tier", "bindingName", "updatedAt"]);
    expect(columns.results.map((column) => column.notnull)).toEqual([1, 1, 1, 1]);
    const indexes = await database.prepare("PRAGMA index_list(tenantDatabase)").all<{ name: string; unique: number }>();
    expect(indexes.results.some((index) => index.name === "tenantDatabase_one_enterprise_binding" && index.unique === 1)).toBe(true);
  });

  it("rejects mismatched tier bindings, unknown bindings, and duplicate enterprise assignment", async () => {
    await insertUser("tenant-registry-owner", "tenant-registry-owner@example.test");
    await database.prepare('INSERT INTO organization (id, name, slug, createdAt) VALUES (?1, ?2, ?3, ?4)')
      .bind("tenant-registry-org-a", "Registry A", "tenant-registry-a", new Date().toISOString()).run();
    await database.prepare('INSERT INTO organization (id, name, slug, createdAt) VALUES (?1, ?2, ?3, ?4)')
      .bind("tenant-registry-org-b", "Registry B", "tenant-registry-b", new Date().toISOString()).run();
    await database.prepare('INSERT INTO tenantDatabase (organizationId, tier, bindingName, updatedAt) VALUES (?1, ?2, ?3, ?4)')
      .bind("tenant-registry-org-a", "enterprise", "ENTERPRISE_HYPERDRIVE", new Date().toISOString()).run();
    await expect(database.prepare('INSERT INTO tenantDatabase (organizationId, tier, bindingName, updatedAt) VALUES (?1, ?2, ?3, ?4)')
      .bind("tenant-registry-org-b", "shared", "ENTERPRISE_HYPERDRIVE", new Date().toISOString()).run()).rejects.toThrow();
    await expect(database.prepare('INSERT INTO tenantDatabase (organizationId, tier, bindingName, updatedAt) VALUES (?1, ?2, ?3, ?4)')
      .bind("tenant-registry-org-b", "other", "HYPERDRIVE", new Date().toISOString()).run()).rejects.toThrow();
    await expect(database.prepare('INSERT INTO tenantDatabase (organizationId, tier, bindingName, updatedAt) VALUES (?1, ?2, ?3, ?4)')
      .bind("tenant-registry-org-b", "enterprise", "ENTERPRISE_HYPERDRIVE", new Date().toISOString()).run()).rejects.toThrow();
  });
});
