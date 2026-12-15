import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import { applySsoMigrations } from "../sso/apply-migrations";
import { resolveTenant, tenantDatabaseRoute } from "../../src/tenant";

const sharedOrgId = "tenant-router-shared-org";
const enterpriseOrgId = "tenant-router-enterprise-org";
const userId = "tenant-router-user";
const now = new Date().toISOString();

beforeAll(async () => {
  await applySsoMigrations(env.AUTH_DB);
  await env.AUTH_DB.prepare('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?1, ?2, ?3, 1, ?4, ?4)')
    .bind(userId, "Router test user", "tenant-router@example.test", now).run();
  for (const [orgId, slug] of [[sharedOrgId, "tenant-router-shared"], [enterpriseOrgId, "tenant-router-enterprise"]]) {
    await env.AUTH_DB.prepare('INSERT INTO organization (id, name, slug, createdAt) VALUES (?1, ?2, ?3, ?4)')
      .bind(orgId, slug, slug, now).run();
  }
  await env.AUTH_DB.prepare('INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?1, ?2, ?3, ?4, ?5)')
    .bind(crypto.randomUUID(), sharedOrgId, userId, "member", now).run();
  await env.AUTH_DB.prepare('INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?1, ?2, ?3, ?4, ?5)')
    .bind(crypto.randomUUID(), enterpriseOrgId, userId, "admin", now).run();
  await env.AUTH_DB.prepare('INSERT INTO tenantDatabase (organizationId, tier, bindingName, updatedAt) VALUES (?1, ?2, ?3, ?4)')
    .bind(enterpriseOrgId, "enterprise", "ENTERPRISE_HYPERDRIVE", now).run();
});

it("resolves shared default and registry-backed enterprise to different Hyperdrive bindings", async () => {
  const shared = await resolveTenant({ sub: userId, orgId: sharedOrgId }, env.AUTH_DB, "shared-request");
  const enterprise = await resolveTenant({ sub: userId, orgId: enterpriseOrgId }, env.AUTH_DB, "enterprise-request");
  expect(shared?.tier).toBe("shared");
  expect(enterprise?.tier).toBe("enterprise");
  expect(tenantDatabaseRoute(shared!, {
    shared: { connectionString: "postgres://shared-binding" },
    enterprise: { connectionString: "postgres://enterprise-binding" },
    viaHyperdrive: true,
  })).toEqual({ connectionString: "postgres://shared-binding", viaHyperdrive: true });
  expect(tenantDatabaseRoute(enterprise!, {
    shared: { connectionString: "postgres://shared-binding" },
    enterprise: { connectionString: "postgres://enterprise-binding" },
    viaHyperdrive: true,
  })).toEqual({ connectionString: "postgres://enterprise-binding", viaHyperdrive: true });
});

it("fails closed when either shared or enterprise database binding is missing", async () => {
  const shared = await resolveTenant({ sub: userId, orgId: sharedOrgId }, env.AUTH_DB, "missing-shared-request");
  const enterprise = await resolveTenant({ sub: userId, orgId: enterpriseOrgId }, env.AUTH_DB, "missing-enterprise-request");
  expect(shared?.tier).toBe("shared");
  expect(tenantDatabaseRoute(shared!, { shared: undefined, enterprise: { connectionString: "postgres://wrong" }, viaHyperdrive: true })).toBeNull();
  expect(tenantDatabaseRoute(enterprise!, { shared: { connectionString: "postgres://wrong" }, enterprise: undefined, viaHyperdrive: true })).toBeNull();
  expect(tenantDatabaseRoute({ ...shared!, tier: "unknown" as "shared" }, {
    shared: { connectionString: "postgres://shared" }, enterprise: { connectionString: "postgres://enterprise" }, viaHyperdrive: true,
  })).toBeNull();
});

it("fails closed when enterprise route is unavailable and after membership changes", async () => {
  const claims = { sub: userId, orgId: enterpriseOrgId };
  const enterprise = await resolveTenant(claims, env.AUTH_DB, "enterprise-request");
  expect(tenantDatabaseRoute(enterprise!, { shared: { connectionString: "postgres://shared" }, enterprise: undefined, viaHyperdrive: true })).toBeNull();

  await env.AUTH_DB.prepare('UPDATE member SET role = ?1 WHERE userId = ?2 AND organizationId = ?3')
    .bind("viewer", userId, enterpriseOrgId).run();
  expect(await resolveTenant(claims, env.AUTH_DB, "demoted-request")).toBeNull();
  await env.AUTH_DB.prepare('DELETE FROM member WHERE userId = ?1 AND organizationId = ?2').bind(userId, enterpriseOrgId).run();
  expect(await resolveTenant(claims, env.AUTH_DB, "removed-request")).toBeNull();
});

it("rejects forged company claims and unavailable registry reads", async () => {
  expect(await resolveTenant({ sub: "not-a-member", orgId: enterpriseOrgId }, env.AUTH_DB, "forged-request")).toBeNull();
  const unavailable = new Proxy(env.AUTH_DB, {
    get(target, property) {
      if (property === "prepare") return (sql: string) => {
        if (sql.includes("tenantDatabase")) throw new Error("synthetic registry unavailable");
        return target.prepare(sql);
      };
      const value: unknown = Reflect.get(target, property);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  expect(await resolveTenant({ sub: userId, orgId: sharedOrgId }, unavailable, "registry-down-request")).toBeNull();
});

it("lets D1 constraints reject unknown tiers and mismatched binding names", async () => {
  await expect(env.AUTH_DB.prepare('INSERT INTO tenantDatabase (organizationId, tier, bindingName, updatedAt) VALUES (?1, ?2, ?3, ?4)')
    .bind(sharedOrgId, "unknown", "HYPERDRIVE", now).run()).rejects.toThrow();
  await expect(env.AUTH_DB.prepare('INSERT INTO tenantDatabase (organizationId, tier, bindingName, updatedAt) VALUES (?1, ?2, ?3, ?4)')
    .bind(sharedOrgId, "enterprise", "HYPERDRIVE", now).run()).rejects.toThrow();
});
