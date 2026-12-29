import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { createEncryptedD1Adapter, createPrototypeAuth, decorateSsoAdapter } from "./adapter";
import { applySsoMigrations } from "../sso/apply-migrations";
import type { DBAdapter } from "@better-auth/core/db/adapter";
import type { SsoSecretKeyring } from "../../src/sso-secret-crypto";

const plaintextClientSecret = "synthetic-client-secret-marker-never-log";
const syntheticKeyring: SsoSecretKeyring = {
  activeKeyVersion: "probe-k1",
  keys: { "probe-k1": new Uint8Array(32).fill(0x31) },
};

function oidcConfig(): string {
  return JSON.stringify({
    issuer: "https://oidc.example.test",
    discoveryEndpoint: "https://oidc.example.test/.well-known/openid-configuration",
    clientId: "synthetic-client-id",
    clientSecret: plaintextClientSecret,
    scopes: ["openid", "email", "profile"],
    pkce: true,
  });
}

async function registerTestUser(): Promise<{ userId: string; cookie: string }> {
  const response = await prototypeAuth.handler(new Request("http://localhost:8787/api/auth/sign-up/email", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Adapter Prototype", email: `adapter-${crypto.randomUUID()}@example.test`, password: "synthetic-password-For-Tests-123!" }),
  }));
  expect(response.status).toBe(200);
  const body = await response.json() as { user?: { id?: string } };
  const userId = body.user?.id;
  const cookie = response.headers.get("set-cookie")?.split(";")[0];
  expect(userId).toBeTruthy();
  expect(cookie).toBeTruthy();
  return { userId: userId as string, cookie: cookie as string };
}

let prototypeAuth: Awaited<ReturnType<typeof createPrototypeAuth>>["auth"];
let adapter: DBAdapter;
let ownerUserId: string;

beforeAll(async () => {
  await applySsoMigrations(env.AUTH_DB);
  const initialized = await createPrototypeAuth(env.AUTH_DB, env.SSO_ENCRYPTION_KEY, env.BETTER_AUTH_SECRET);
  prototypeAuth = initialized.auth;
  adapter = initialized.adapter;
  ownerUserId = (await registerTestUser()).userId;
});

describe("Better Auth D1 encrypted adapter decorator prototype", () => {
  it("initializes Better Auth inside the Worker and performs user, account, and session writes", async () => {
    const { userId } = await registerTestUser();
    const user = await env.AUTH_DB.prepare('SELECT id FROM "user" WHERE id = ?1').bind(userId).first<{ id: string }>();
    const account = await env.AUTH_DB.prepare('SELECT userId FROM "account" WHERE userId = ?1').bind(userId).first<{ userId: string }>();
    const session = await env.AUTH_DB.prepare('SELECT userId FROM "session" WHERE userId = ?1').bind(userId).first<{ userId: string }>();
    expect(user?.id).toBe(userId);
    expect(account?.userId).toBe(userId);
    expect(session?.userId).toBe(userId);
    expect(adapter.options?.adapterConfig.transaction).toBe(false);
  });

  it("stores the OIDC client secret encrypted and decrypts it only through the trusted adapter", async () => {
    const { userId, cookie } = await registerTestUser();
    const organizationId = `prototype-org-${crypto.randomUUID()}`;
    const providerId = `prototype-provider-${crypto.randomUUID()}`;
    await env.AUTH_DB.prepare('INSERT INTO "organization" (id, name, slug, createdAt) VALUES (?1, ?2, ?3, ?4)')
      .bind(organizationId, "Prototype Company", organizationId, new Date().toISOString()).run();
    await env.AUTH_DB.prepare('INSERT INTO "member" (id, organizationId, userId, role, createdAt) VALUES (?1, ?2, ?3, ?4, ?5)')
      .bind(crypto.randomUUID(), organizationId, userId, "admin", new Date().toISOString()).run();

    const created = await adapter.create({
      model: "ssoProvider",
      data: {
        issuer: "https://oidc.example.test",
        oidcConfig: oidcConfig(),
        samlConfig: null,
        userId,
        providerId,
        organizationId,
        domain: "example.test",
      },
    });
    expect(JSON.stringify(created)).not.toContain(plaintextClientSecret);

    const raw = await env.AUTH_DB.prepare('SELECT id, "oidcConfig" FROM "ssoProvider" WHERE "providerId" = ?1')
      .bind(providerId).first<{ id: string; oidcConfig: string }>();
    expect(raw).toBeTruthy();
    expect(raw?.oidcConfig).not.toContain(plaintextClientSecret);
    expect(raw?.oidcConfig).toContain("ssoenc:v1:prototype-k1:");

    const updatedConfig = JSON.stringify({
      ...JSON.parse(oidcConfig()) as Record<string, unknown>,
      clientId: "synthetic-updated-client-id",
    });
    await adapter.update({ model: "ssoProvider", where: [{ field: "providerId", value: providerId }], update: { oidcConfig: updatedConfig } });
    const updatedRaw = await env.AUTH_DB.prepare('SELECT "oidcConfig" FROM "ssoProvider" WHERE "providerId" = ?1')
      .bind(providerId).first<{ oidcConfig: string }>();
    expect(updatedRaw?.oidcConfig).not.toContain(plaintextClientSecret);
    expect(updatedRaw?.oidcConfig).toContain("ssoenc:v1:prototype-k1:");
    await expect(adapter.updateMany({
      model: "ssoProvider",
      where: [{ field: "providerId", value: providerId }],
      update: { oidcConfig: updatedConfig },
    })).rejects.toThrow(/Bulk SSO provider writes are disabled/u);

    const trusted = await adapter.findOne<Record<string, unknown>>({
      model: "ssoProvider",
      where: [{ field: "providerId", value: providerId }],
    });
    expect(trusted?.oidcConfig).toContain(plaintextClientSecret);

    const logMessages: string[] = [];
    const oldLog = console.log;
    const oldInfo = console.info;
    const oldError = console.error;
    const oldWarn = console.warn;
    console.log = (...values: unknown[]) => { logMessages.push(values.map(String).join(" ")); };
    console.info = (...values: unknown[]) => { logMessages.push(values.map(String).join(" ")); };
    console.error = (...values: unknown[]) => { logMessages.push(values.map(String).join(" ")); };
    console.warn = (...values: unknown[]) => { logMessages.push(values.map(String).join(" ")); };
    let responseText = "";
    try {
      const response = await prototypeAuth.handler(new Request(
        `http://localhost:8787/api/auth/sso/get-provider?providerId=${encodeURIComponent(providerId)}`,
        { headers: { cookie } },
      ));
      expect(response.status).toBe(200);
      responseText = await response.text();
    } finally {
      console.log = oldLog;
      console.info = oldInfo;
      console.error = oldError;
      console.warn = oldWarn;
    }
    expect(responseText).not.toContain(plaintextClientSecret);
    expect(logMessages.join("\n")).not.toContain(plaintextClientSecret);
  });

  it("fails closed when stored organization or provider identifiers no longer match the ciphertext AAD", async () => {
    const organizationId = `aad-org-${crypto.randomUUID()}`;
    const providerId = `aad-provider-${crypto.randomUUID()}`;
    await adapter.create({
      model: "ssoProvider",
      data: {
        issuer: "https://oidc.example.test",
        oidcConfig: oidcConfig(),
        samlConfig: null,
        userId: ownerUserId,
        providerId,
        organizationId,
        domain: "example.test",
      },
    });
    const row = await env.AUTH_DB.prepare('SELECT id FROM "ssoProvider" WHERE "providerId" = ?1')
      .bind(providerId).first<{ id: string }>();
    if (!row) throw new Error("SSO provider test row was not inserted");

    for (const [column, changedValue] of [["organizationId", "tampered-org"], ["providerId", "tampered-provider"]] as const) {
      await env.AUTH_DB.prepare(`UPDATE "ssoProvider" SET "${column}" = ?1 WHERE id = ?2`).bind(changedValue, row.id).run();
      let failure = "";
      try {
        await adapter.findOne({ model: "ssoProvider", where: [{ field: "id", value: row.id }] });
      } catch (error) {
        failure = String(error);
      }
      expect(failure).toMatch(/authentication failed/u);
      expect(failure).not.toContain(plaintextClientSecret);
      await env.AUTH_DB.prepare(`UPDATE "ssoProvider" SET "${column}" = ?1 WHERE id = ?2`).bind(column === "organizationId" ? organizationId : providerId, row.id).run();
    }
  });

  it("wraps D1's sequential transaction callback with the decorator and does not imply rollback", async () => {
    const identifier = `prototype-transaction-${crypto.randomUUID()}`;
    const transactionalProviderId = `transaction-provider-${crypto.randomUUID()}`;
    const transactionalOrgId = `transaction-org-${crypto.randomUUID()}`;
    const transactionOption = adapter.options?.adapterConfig.transaction;
    expect(transactionOption).toBe(false);
    await adapter.transaction(async (transaction) => {
      expect("transaction" in transaction).toBe(false);
      await transaction.create({
        model: "verification",
        data: { identifier, value: "synthetic-value", expiresAt: new Date(Date.now() + 60_000), createdAt: new Date(), updatedAt: new Date() },
      });
      await transaction.create({
        model: "ssoProvider",
        data: {
          issuer: "https://oidc.example.test",
          oidcConfig: oidcConfig(),
          samlConfig: null,
          userId: ownerUserId,
          providerId: transactionalProviderId,
          organizationId: transactionalOrgId,
          domain: "example.test",
        },
      });
      expect(await transaction.findOne({ model: "verification", where: [{ field: "identifier", value: identifier }] })).toBeTruthy();
    });
    const transactionalRaw = await env.AUTH_DB.prepare('SELECT "oidcConfig" FROM "ssoProvider" WHERE "providerId" = ?1')
      .bind(transactionalProviderId).first<{ oidcConfig: string }>();
    expect(transactionalRaw?.oidcConfig).not.toContain(plaintextClientSecret);
    expect(transactionalRaw?.oidcConfig).toContain("ssoenc:v1:prototype-k1:");

    const partialIdentifier = `prototype-partial-${crypto.randomUUID()}`;
    await expect(adapter.transaction(async (transaction) => {
      await transaction.create({
        model: "verification",
        data: { identifier: partialIdentifier, value: "synthetic-value", expiresAt: new Date(Date.now() + 60_000), createdAt: new Date(), updatedAt: new Date() },
      });
      throw new Error("synthetic callback failure");
    })).rejects.toThrow("synthetic callback failure");
    const persisted = await env.AUTH_DB.prepare('SELECT identifier FROM "verification" WHERE identifier = ?1')
      .bind(partialIdentifier).first<{ identifier: string }>();
    expect(persisted?.identifier).toBe(partialIdentifier);
  });

  it("rejects missing or malformed encryption keys before any SSO provider write", async () => {
    const options = {
      appName: "malformed-key-probe",
      baseURL: "http://localhost:8787",
      secret: "synthetic-adapter-prototype-better-auth-secret-only",
      database: env.AUTH_DB,
    } as const;
    const before = await env.AUTH_DB.prepare('SELECT COUNT(*) AS count FROM "ssoProvider"').first<{ count: number }>();
    await expect(createEncryptedD1Adapter(options, undefined)).rejects.toThrow(/encryption key must be configured/u);
    await expect(createEncryptedD1Adapter(options, "short-key")).rejects.toThrow(/encryption key must be configured/u);
    const count = await env.AUTH_DB.prepare('SELECT COUNT(*) AS count FROM "ssoProvider"').first<{ count: number }>();
    expect(count?.count).toBe(before?.count);
  });

  it("preserves adapter identity and delegates non-SSO methods", async () => {
    const calls: string[] = [];
    const adapterOptions = { adapterConfig: { adapterId: "prototype-delegation-probe" } } satisfies NonNullable<DBAdapter["options"]>;
    const base: DBAdapter = {
      id: "prototype-delegation-probe",
      options: adapterOptions,
      createSchema: async () => { calls.push("createSchema"); return { code: "-- probe", path: "probe.sql" }; },
      // The generic bound and assertion match the installed public DBAdapter contract.
      create: async <T extends Record<string, any>, R = T>(request: { model: string; data: Omit<T, "id">; select?: string[]; forceAllowId?: boolean }): Promise<R> => {
        calls.push("create");
        return request.data as R;
      },
      findOne: async () => { calls.push("findOne"); return null; },
      findMany: async () => { calls.push("findMany"); return []; },
      count: async () => { calls.push("count"); return 0; },
      update: async () => { calls.push("update"); return null; },
      updateMany: async () => { calls.push("updateMany"); return 0; },
      delete: async () => { calls.push("delete"); },
      deleteMany: async () => { calls.push("deleteMany"); return 0; },
      consumeOne: async () => { calls.push("consumeOne"); return null; },
      incrementOne: async () => { calls.push("incrementOne"); return null; },
      transaction: async (callback) => callback(base),
    };
    const wrapped = decorateSsoAdapter(base, syntheticKeyring);
    expect(wrapped.id).toBe(base.id);
    expect(wrapped.options).toBe(base.options);
    await wrapped.createSchema?.({} as import("better-auth").BetterAuthOptions);
    const where = [{ field: "id", value: "probe-id" }];
    await wrapped.create({ model: "user", data: { name: "Probe" } });
    await wrapped.findOne({ model: "user", where });
    await wrapped.findMany({ model: "user" });
    await wrapped.count({ model: "user" });
    await wrapped.update({ model: "user", where, update: { name: "Updated" } });
    await wrapped.updateMany({ model: "user", where, update: { name: "Updated" } });
    await wrapped.delete({ model: "user", where });
    await wrapped.deleteMany({ model: "user", where });
    await wrapped.consumeOne({ model: "user", where });
    await wrapped.incrementOne({ model: "user", where, increment: { counter: 1 } });
    await wrapped.transaction(async (transaction) => {
      expect("transaction" in transaction).toBe(false);
      await transaction.count({ model: "user" });
    });
    expect(calls).toEqual(["createSchema", "create", "findOne", "findMany", "count", "update", "updateMany", "delete", "deleteMany", "consumeOne", "incrementOne", "count"]);
  });
});
