import { env } from "cloudflare:workers";
import { sso } from "@better-auth/sso";
import { beforeAll, expect, it } from "vitest";
import { applySsoMigrations } from "./apply-migrations";
import { getAuth } from "../../src/auth";
import { createProtectedD1Adapter } from "../../src/sso-adapter";
import { encryptSsoClientSecret } from "../../src/sso-secret-crypto";
import { loadSsoSecretKeyring, requireSsoSecretKeyring } from "../../src/sso-secret-keyring";
import { enterpriseProviderId, googleOidcEndpoints } from "../../src/sso-provider-config";

const ownerId = "synthetic-production-adapter-owner";
const orgId = "synthetic-production-adapter-org";
const providerId = enterpriseProviderId;
const secret = "synthetic-provider-client-secret";
const adapterOptions = { database: env.AUTH_DB, plugins: [sso()] };

beforeAll(async () => {
  await applySsoMigrations(env.AUTH_DB);
  const now = new Date().toISOString();
  await env.AUTH_DB.prepare('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?1, ?2, ?3, 1, ?4, ?4)')
    .bind(ownerId, "Synthetic owner", "production-adapter-owner@example.test", now).run();
  await env.AUTH_DB.prepare('INSERT INTO "organization" (id, name, slug, createdAt) VALUES (?1, ?2, ?3, ?4)')
    .bind(orgId, "Synthetic enterprise", orgId, now).run();
  const keyring = requireSsoSecretKeyring(loadSsoSecretKeyring(env.SSO_ENCRYPTION_KEYRING));
  const encrypted = await encryptSsoClientSecret(secret, { organizationId: orgId, providerId }, keyring);
  await env.AUTH_DB.prepare('INSERT INTO "ssoProvider" (id, issuer, oidcConfig, userId, providerId, organizationId, domain) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)')
    .bind("synthetic-production-provider-row", googleOidcEndpoints.issuer, JSON.stringify({
      ...googleOidcEndpoints, clientId: "synthetic-client-id", clientSecret: encrypted,
      tokenEndpointAuthentication: "client_secret_basic", pkce: true,
      scopes: ["openid", "email", "profile"],
    }), ownerId, providerId, orgId, "example.test").run();
});

it("rejects a raw D1 endpoint change before disclosing the secret to the plugin", async () => {
  const adapter = await createProtectedD1Adapter(adapterOptions, loadSsoSecretKeyring(env.SSO_ENCRYPTION_KEYRING));
  const row = await env.AUTH_DB.prepare('SELECT oidcConfig FROM "ssoProvider" WHERE providerId = ?1')
    .bind(providerId).first<{ oidcConfig: string }>();
  if (!row) throw new Error("Synthetic provider fixture is absent");
  const changed = JSON.parse(row.oidcConfig) as Record<string, unknown>;
  changed.tokenEndpoint = "https://attacker.example/token";
  try {
    await env.AUTH_DB.prepare('UPDATE "ssoProvider" SET oidcConfig = ?1 WHERE providerId = ?2')
      .bind(JSON.stringify(changed), providerId).run();
    await expect(adapter.findOne({ model: "ssoProvider", where: [{ field: "providerId", value: providerId }] }))
      .rejects.toThrow("SSO provider configuration is invalid");
  } finally {
    await env.AUTH_DB.prepare('UPDATE "ssoProvider" SET oidcConfig = ?1 WHERE providerId = ?2')
      .bind(row.oidcConfig, providerId).run();
  }
});

it("rejects a provider row with PKCE disabled before loading its secret", async () => {
  const adapter = await createProtectedD1Adapter(adapterOptions, loadSsoSecretKeyring(env.SSO_ENCRYPTION_KEYRING));
  const row = await env.AUTH_DB.prepare('SELECT oidcConfig FROM "ssoProvider" WHERE providerId = ?1')
    .bind(providerId).first<{ oidcConfig: string }>();
  if (!row) throw new Error("Synthetic provider fixture is absent");
  const changed = JSON.parse(row.oidcConfig) as Record<string, unknown>;
  changed.pkce = false;
  try {
    await env.AUTH_DB.prepare('UPDATE "ssoProvider" SET oidcConfig = ?1 WHERE providerId = ?2')
      .bind(JSON.stringify(changed), providerId).run();
    await expect(adapter.findOne({ model: "ssoProvider", where: [{ field: "providerId", value: providerId }] }))
      .rejects.toThrow("SSO provider configuration is invalid");
  } finally {
    await env.AUTH_DB.prepare('UPDATE "ssoProvider" SET oidcConfig = ?1 WHERE providerId = ?2')
      .bind(row.oidcConfig, providerId).run();
  }
});

it("decrypts only the trusted adapter result while D1 keeps ciphertext", async () => {
  const adapter = await createProtectedD1Adapter(adapterOptions, loadSsoSecretKeyring(env.SSO_ENCRYPTION_KEYRING));
  const raw = await env.AUTH_DB.prepare('SELECT oidcConfig FROM "ssoProvider" WHERE providerId = ?1').bind(providerId).first<{ oidcConfig: string }>();
  expect(raw?.oidcConfig).not.toContain(secret);
  const trusted = await adapter.findOne<{ oidcConfig: string }>({ model: "ssoProvider", where: [{ field: "providerId", value: providerId }] });
  expect(trusted?.oidcConfig).toContain(secret);
  const missing = await createProtectedD1Adapter(adapterOptions, loadSsoSecretKeyring(undefined));
  await expect(missing.findOne({ model: "ssoProvider", where: [{ field: "providerId", value: providerId }] })).rejects.toThrow("SSO encryption keyring is unavailable");
});

it("rejects all provider mutations, including transaction callback operations", async () => {
  const adapter = await createProtectedD1Adapter(adapterOptions, loadSsoSecretKeyring(env.SSO_ENCRYPTION_KEYRING));
  const where = [{ field: "providerId", value: providerId }];
  await expect(adapter.create({ model: "ssoProvider", data: { providerId: "other" } })).rejects.toThrow("immutable");
  await expect(adapter.update({ model: "ssoProvider", where, update: { domain: "other.test" } })).rejects.toThrow("immutable");
  const lock = await adapter.update<{ oidcConfig: string }>({ model: "ssoProvider", where: [
    { field: "id", value: "synthetic-production-provider-row" }, { field: "providerId", value: providerId },
  ], update: { providerId } });
  expect(lock?.oidcConfig).toContain(secret);
  await expect(adapter.update({ model: "ssoProvider", where, update: { providerId } })).rejects.toThrow("immutable");
  await expect(adapter.updateMany({ model: "ssoProvider", where, update: { domain: "other.test" } })).rejects.toThrow("immutable");
  await expect(adapter.delete({ model: "ssoProvider", where })).rejects.toThrow("immutable");
  await expect(adapter.deleteMany({ model: "ssoProvider", where })).rejects.toThrow("immutable");
  await expect(adapter.consumeOne({ model: "ssoProvider", where })).rejects.toThrow("immutable");
  await expect(adapter.incrementOne({ model: "ssoProvider", where, increment: { counter: 1 } })).rejects.toThrow("immutable");
  await expect(adapter.transaction((transaction) => transaction.delete({ model: "ssoProvider", where }))).rejects.toThrow("immutable");
  const row = await env.AUTH_DB.prepare('SELECT providerId FROM "ssoProvider" WHERE providerId = ?1').bind(providerId).first<{ providerId: string }>();
  expect(row?.providerId).toBe(providerId);
});

it("keeps provider management routes disabled and cached async auth stable", async () => {
  const instances = await Promise.all([getAuth(), getAuth(), getAuth()]);
  expect(instances[0]).toBe(instances[1]);
  expect(instances[1]).toBe(instances[2]);
  for (const path of ["/sso/register", "/sso/update-provider", "/sso/delete-provider", "/sso/providers", "/sso/get-provider", "/sso/request-domain-verification", "/sso/verify-domain"]) {
    for (const method of ["GET", "POST"]) {
      for (const suffix of ["", "/"]) {
        const response = await instances[0].handler(new Request(`http://localhost:8787/api/auth${path}${suffix}`, { method, headers: { origin: "http://localhost:8787" } }));
        expect(response.status).toBe(404);
        expect(await response.text()).not.toContain(secret);
      }
    }
  }
});
