import authMigration from "../../migrations/0001_auth.sql?raw";
import ssoProviderMigration from "../../migrations/0002_sso_provider.sql?raw";
import tenantDatabaseMigration from "../../migrations/0003_tenant_database_registry.sql?raw";

export async function applySsoMigrations(database: D1Database): Promise<void> {
  const userTable = await database.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'user'",
  ).first<{ name: string }>();
  if (!userTable) await database.exec(authMigration);

  const providerTable = await database.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ssoProvider'",
  ).first<{ name: string }>();
  if (!providerTable) {
    await database.exec(ssoProviderMigration);
  }

  const columns = await database.prepare('PRAGMA table_info("ssoProvider")').all<{ name: string; notnull: number }>();
  const actual = new Map(columns.results.map((column) => [column.name, column.notnull]));
  const expected = ["id", "issuer", "oidcConfig", "samlConfig", "userId", "providerId", "organizationId", "domain"];
  if (expected.some((column) => !actual.has(column)) || actual.get("userId") !== 1 || actual.has("createdAt") || actual.has("updatedAt")) {
    throw new Error("The isolated SSO D1 contains a stale ssoProvider schema; use a fresh local test database.");
  }

  const registryTable = await database.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tenantDatabase'",
  ).first<{ name: string }>();
  if (!registryTable) await database.exec(tenantDatabaseMigration);
}
