import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { applySsoMigrations } from "./apply-migrations";
import {
  parseGoogleCredentials,
  parseSsoProductionArgs,
  runSsoProductionOperator,
  validateProductionTarget,
  createCloudflareD1Database,
  createSsoPreflightFingerprint,
  fetchCloudflareD1Target,
  type SsoProductionOperatorInput,
  type CloudflareFetch,
} from "../../scripts/sso-provision-production";
import { loadSsoSecretKeyring, requireSsoSecretKeyring } from "../../src/sso-secret-keyring";
import { decryptSsoClientSecret } from "../../src/sso-secret-crypto";
import { enterpriseProviderId, googleOidcClientConfig, googleOidcEndpoints, productionAuthDatabaseFor } from "../../src/sso-provider-config";
import { inspectSsoProvisionTarget } from "../../scripts/sso-provision";

const productionAuthDatabase = productionAuthDatabaseFor({
  STEP18_PRODUCTION_WORKER_URL: "https://learn-mcp-step-18-production.operator.workers.dev/",
  STEP18_CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
  STEP18_PRODUCTION_AUTH_D1_ID: "11111111-1111-4111-8111-111111111111",
  STEP18_PRODUCTION_SETTINGS_KV_ID: "0123456789abcdef0123456789abcdef",
  STEP18_PRODUCTION_HYPERDRIVE_ID: "fedcba9876543210fedcba9876543210",
});
const organizationId = "operator-test-enterprise";
const ownerUserId = "operator-test-owner";
const clientSecret = "synthetic-operator-client-secret";
const credentialsJson = JSON.stringify({ web: { client_id: "synthetic-operator-client-id", client_secret: clientSecret } });
const keyring = requireSsoSecretKeyring(loadSsoSecretKeyring(
  JSON.stringify({ activeKeyVersion: "operator-k1", keys: { "operator-k1": "3131313131313131313131313131313131313131313131313131313131313131" } }),
));

function operatorInput(overrides: Partial<SsoProductionOperatorInput> = {}): SsoProductionOperatorInput {
  return {
    environment: "production",
    databaseId: productionAuthDatabase.id,
    organizationId,
    ownerUserId,
    domain: "operator.example.test",
    mode: "dry-run",
    target: { accountId: productionAuthDatabase.accountId, uuid: productionAuthDatabase.id, name: productionAuthDatabase.name },
    expectedTarget: { accountId: productionAuthDatabase.accountId, uuid: productionAuthDatabase.id, name: productionAuthDatabase.name },
    credentialsJson,
    keyring,
    database: env.AUTH_DB,
    ...overrides,
  };
}

beforeAll(async () => {
  await applySsoMigrations(env.AUTH_DB);
});

beforeEach(async () => {
  await env.AUTH_DB.prepare('DELETE FROM "ssoProvider" WHERE providerId = ?1').bind(enterpriseProviderId).run();
  await env.AUTH_DB.prepare("DELETE FROM member WHERE organizationId = ?1").bind(organizationId).run();
  await env.AUTH_DB.prepare("DELETE FROM organization WHERE id = ?1").bind(organizationId).run();
  await env.AUTH_DB.prepare('DELETE FROM "user" WHERE id = ?1').bind(ownerUserId).run();
  const now = new Date().toISOString();
  await env.AUTH_DB.prepare('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?1, ?2, ?3, 1, ?4, ?4)')
    .bind(ownerUserId, "Synthetic operator owner", `${ownerUserId}@example.test`, now).run();
  await env.AUTH_DB.prepare('INSERT INTO organization (id, name, slug, createdAt) VALUES (?1, ?2, ?3, ?4)')
    .bind(organizationId, "Synthetic operator company", organizationId, now).run();
  await env.AUTH_DB.prepare('INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?1, ?2, ?3, ?4, ?5)')
    .bind(crypto.randomUUID(), organizationId, ownerUserId, "admin", now).run();
});

afterEach(async () => {
  await env.AUTH_DB.prepare('DELETE FROM "ssoProvider" WHERE providerId = ?1').bind(enterpriseProviderId).run();
  await env.AUTH_DB.prepare("DELETE FROM member WHERE organizationId = ?1").bind(organizationId).run();
  await env.AUTH_DB.prepare("DELETE FROM organization WHERE id = ?1").bind(organizationId).run();
  await env.AUTH_DB.prepare('DELETE FROM "user" WHERE id = ?1').bind(ownerUserId).run();
});

it("validates a web credentials JSON without exposing its values", () => {
  expect(parseGoogleCredentials(credentialsJson)).toEqual({ clientId: "synthetic-operator-client-id", clientSecret });
  expect(() => parseGoogleCredentials("{" )).toThrow("not valid JSON");
  expect(() => parseGoogleCredentials(JSON.stringify({ web: { client_secret: clientSecret } }))).toThrow("Client ID is missing");
  expect(() => parseGoogleCredentials(JSON.stringify({ web: { client_id: "synthetic-id" } }))).toThrow("Client Secret is missing");
  expect(() => parseGoogleCredentials(JSON.stringify({ installed: { client_id: "x", client_secret: "y" } })))
    .toThrow("exactly one web OAuth client");
});

it("requires explicit production target and a mode-specific confirmation", () => {
  const common = ["--database-id", productionAuthDatabase.id, "--organization-id", organizationId,
    "--owner-user-id", ownerUserId, "--domain", "operator.example.test", "--credentials-file", "client_secret.json"];
  expect(() => parseSsoProductionArgs([...common, "--environment", "local", "--dry-run", "true"]))
    .toThrow("Select production");
  expect(() => parseSsoProductionArgs([...common, "--environment", "production"]))
    .toThrow("choose exactly one");
  expect(parseSsoProductionArgs([...common, "--environment", "production", "--dry-run", "true"]).mode).toBe("dry-run");
  expect(() => parseSsoProductionArgs([...common, "--environment", "production", "--confirm-production-write", "true"]))
    .toThrow("fingerprint from a successful dry-run");
});

it("rejects a D1 target whose ID or name differs from the Step 08 auth database", () => {
  const expected = { accountId: productionAuthDatabase.accountId, uuid: productionAuthDatabase.id, name: productionAuthDatabase.name };
  expect(validateProductionTarget({ uuid: productionAuthDatabase.id, name: productionAuthDatabase.name }, expected))
    .toEqual({ accountId: productionAuthDatabase.accountId, uuid: productionAuthDatabase.id, name: productionAuthDatabase.name });
  expect(() => validateProductionTarget({ uuid: "wrong-id", name: productionAuthDatabase.name }, expected)).toThrow("does not match");
  expect(() => validateProductionTarget({ uuid: productionAuthDatabase.id, name: "other-database" }, expected)).toThrow("does not match");
});

it("sends parameterized D1 requests in HTTPS JSON bodies without child processes or local fallback", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fakeFetch: CloudflareFetch = async (input, init) => {
    calls.push({ url: String(input), init });
    return new Response(JSON.stringify({ success: true, result: [{
    results: [{ value: "synthetic" }], meta: { changes: 1 },
    }] }), { status: 200 });
  };
  const database = createCloudflareD1Database(productionAuthDatabase.accountId, productionAuthDatabase.id,
    "synthetic-api-token", fakeFetch);
  const result = await database.prepare("SELECT ?1 AS value").bind("synthetic-parameter").first<{ value: string }>();
  expect(result).toEqual({ value: "synthetic" });
  expect(calls).toHaveLength(1);
  expect(calls[0]?.url).toBe(`https://api.cloudflare.com/client/v4/accounts/${productionAuthDatabase.accountId}/d1/database/${productionAuthDatabase.id}/query`);
  expect(calls[0]?.url).not.toContain("synthetic-parameter");
  expect(calls[0]?.init?.method).toBe("POST");
  expect(calls[0]?.init?.redirect).toBe("error");
  expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal);
  expect(new Headers(calls[0]?.init?.headers).get("Authorization")).toBe("Bearer synthetic-api-token");
  expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ sql: "SELECT ?1 AS value", params: ["synthetic-parameter"] });
  expect(calls[0]?.url).toContain("api.cloudflare.com");
  expect(calls[0]?.url).not.toContain("localhost");
});

it("rejects malformed company domains before preparing an SSO provider", async () => {
  for (const domain of ["example..com", "-example.com", "example-.com", "https://example.com", "localhost", "example.com.", "127.0.0.1"]) {
    await expect(runSsoProductionOperator(operatorInput({ domain }))).rejects.toThrow("Company domain is invalid");
  }
});

it("bounds Cloudflare API requests and does not retry rate-limit or network failures", async () => {
  let calls = 0;
  const rateLimitedFetch: CloudflareFetch = async (_input, init) => {
    calls += 1;
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    return new Response(JSON.stringify({ success: false, errors: [{ message: "synthetic rate limit" }] }), { status: 429 });
  };
  const database = createCloudflareD1Database(productionAuthDatabase.accountId, productionAuthDatabase.id,
    "synthetic-api-token", rateLimitedFetch);
  await expect(database.prepare("SELECT 1").first()).rejects.toThrow("response details were suppressed");
  expect(calls).toBe(1);

  const networkFailure: CloudflareFetch = async () => { calls += 1; throw new Error("synthetic network failure"); };
  const unavailable = createCloudflareD1Database(productionAuthDatabase.accountId, productionAuthDatabase.id,
    "synthetic-api-token", networkFailure);
  await expect(unavailable.prepare("SELECT 1").first()).rejects.toThrow("response details were suppressed");
  expect(calls).toBe(2);
});

it("keeps ciphertext out of URLs and errors while transporting it only in the HTTPS request body", async () => {
  const ciphertext = "ssoenc:v1:operator-k1:AAAAAAAAAAAAAAAA:synthetic-ciphertext";
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fakeFetch: CloudflareFetch = async (input, init) => {
    calls.push({ url: String(input), init });
    return new Response(JSON.stringify({ success: true, result: [{ results: [], success: true, meta: { changes: 1 } }] }), { status: 200 });
  };
  const database = createCloudflareD1Database(productionAuthDatabase.accountId, productionAuthDatabase.id,
    "synthetic-api-token", fakeFetch);
  await database.prepare("INSERT INTO sample(value) VALUES (?1)").bind(ciphertext).run();
  expect(calls[0]?.url).not.toContain(ciphertext);
  expect(new Headers(calls[0]?.init?.headers).get("Authorization")).not.toContain(ciphertext);
  expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
    sql: "INSERT INTO sample(value) VALUES (?1)", params: [ciphertext],
  });

  const failingFetch: CloudflareFetch = async () => new Response(JSON.stringify({
    success: false, errors: [{ message: `provider failure ${ciphertext}` }],
  }), { status: 400 });
  const failingDatabase = createCloudflareD1Database(productionAuthDatabase.accountId, productionAuthDatabase.id,
    "synthetic-api-token", failingFetch);
  await expect(failingDatabase.prepare("SELECT 1").first()).rejects.toThrow(/response details were suppressed/u);
  await expect(failingDatabase.prepare("SELECT 1").first()).rejects.not.toThrow(ciphertext);
});

it("validates D1 identity using the documented metadata request before querying", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fakeFetch: CloudflareFetch = async (input, init) => {
    calls.push({ url: String(input), init });
    return new Response(JSON.stringify({ success: true, result: {
      uuid: productionAuthDatabase.id, name: productionAuthDatabase.name,
    } }), { status: 200 });
  };
  const expectedTarget = { accountId: productionAuthDatabase.accountId, uuid: productionAuthDatabase.id, name: productionAuthDatabase.name };
  await expect(fetchCloudflareD1Target(productionAuthDatabase.id, "synthetic-api-token", expectedTarget, fakeFetch))
    .resolves.toEqual({ accountId: productionAuthDatabase.accountId, uuid: productionAuthDatabase.id, name: productionAuthDatabase.name });
  expect(calls[0]?.url).toBe(`https://api.cloudflare.com/client/v4/accounts/${productionAuthDatabase.accountId}/d1/database/${productionAuthDatabase.id}`);
  expect(calls[0]?.init?.method).toBe("GET");
  await expect(fetchCloudflareD1Target("wrong-database-id", "synthetic-api-token", expectedTarget, fakeFetch)).rejects.toThrow("must exactly match");
  const wrongIdentityFetch: CloudflareFetch = async () => new Response(JSON.stringify({
    success: true, result: { uuid: "other", name: productionAuthDatabase.name },
  }), { status: 200 });
  await expect(fetchCloudflareD1Target(productionAuthDatabase.id, "synthetic-api-token", expectedTarget, wrongIdentityFetch))
    .rejects.toThrow("does not match");
});

it("dry-runs against local D1 without writing a provider row and returns only safe metadata", async () => {
  const result = await runSsoProductionOperator(operatorInput());
  expect(result.status).toBe("dry-run-ready");
  if (result.status !== "dry-run-ready") throw new Error("Expected a dry-run result");
  expect(result.providerId).toBe(enterpriseProviderId);
  expect(result).toMatchObject({
    databaseId: productionAuthDatabase.id,
    databaseName: productionAuthDatabase.name,
    organizationId,
    organizationName: "Synthetic operator company",
    adminUserId: ownerUserId,
    domain: "operator.example.test",
    clientId: "synthetic-operator-client-id",
  });
  expect(result.fingerprint).toMatch(/^[a-f0-9]{64}$/u);
  expect(JSON.stringify(result)).not.toContain(clientSecret);
  const count = await env.AUTH_DB.prepare('SELECT COUNT(*) AS count FROM "ssoProvider" WHERE providerId = ?1')
    .bind(enterpriseProviderId).first<{ count: number }>();
  expect(count?.count).toBe(0);
});

it("requires matching dry-run confirmation, then writes encrypted Google config with PKCE and verifies metadata", async () => {
  const dryRun = await runSsoProductionOperator(operatorInput());
  if (dryRun.status !== "dry-run-ready") throw new Error("Expected a dry-run result");
  await expect(runSsoProductionOperator(operatorInput({ mode: "confirmed" }))).rejects.toThrow("fingerprint from a successful dry-run");

  const result = await runSsoProductionOperator(operatorInput({ mode: "confirmed", expectedFingerprint: dryRun.fingerprint }));
  expect(result).toEqual({ status: "created", providerId: enterpriseProviderId, organizationId });
  expect(JSON.stringify(result)).not.toContain(clientSecret);
  const row = await env.AUTH_DB.prepare('SELECT issuer, oidcConfig, userId, providerId, organizationId, domain FROM "ssoProvider" WHERE providerId = ?1')
    .bind(enterpriseProviderId).first<{ issuer: string; oidcConfig: string; userId: string; providerId: string; organizationId: string; domain: string }>();
  expect(row).toMatchObject({ issuer: googleOidcEndpoints.issuer, userId: ownerUserId,
    providerId: enterpriseProviderId, organizationId, domain: "operator.example.test" });
  expect(row?.oidcConfig).not.toContain(clientSecret);
  const config = JSON.parse(row?.oidcConfig ?? "null") as Record<string, unknown>;
  expect(config).toMatchObject({ ...googleOidcEndpoints, clientId: "synthetic-operator-client-id", pkce: true,
    tokenEndpointAuthentication: "client_secret_basic", scopes: ["openid", "email", "profile"] });
  expect(await decryptSsoClientSecret(String(config.clientSecret), { organizationId, providerId: enterpriseProviderId }, keyring))
    .toBe(clientSecret);
});

it("rejects a wrong database ID before reading local D1", async () => {
  await expect(runSsoProductionOperator(operatorInput({ databaseId: "wrong-database-id" })))
    .rejects.toThrow("does not match the Step 08 auth database");
});

it("rejects a target account mismatch before inspecting its database", async () => {
  await expect(runSsoProductionOperator(operatorInput({
    target: { ...operatorInput().target, accountId: "wrong-account" },
  }))).rejects.toThrow("does not match the Step 08 auth database");
});

it("rejects a missing organization and a non-admin owner", async () => {
  await expect(runSsoProductionOperator(operatorInput({ organizationId: "missing-organization" })))
    .rejects.toThrow("organization does not exist");
  await env.AUTH_DB.prepare("UPDATE member SET role = 'member' WHERE organizationId = ?1 AND userId = ?2")
    .bind(organizationId, ownerUserId).run();
  await expect(runSsoProductionOperator(operatorInput())).rejects.toThrow("not an admin or owner");
});

it("rejects missing schema and an existing fixed provider", async () => {
  await expect(runSsoProductionOperator(operatorInput({ database: env.MIGRATION_TEST_DB })))
    .rejects.toThrow("schema is missing or incompatible");
  await env.AUTH_DB.prepare('INSERT INTO "ssoProvider" (id, issuer, oidcConfig, samlConfig, userId, providerId, organizationId, domain) VALUES (?1, ?2, NULL, NULL, ?3, ?4, ?5, ?6)')
    .bind(crypto.randomUUID(), googleOidcEndpoints.issuer, ownerUserId, enterpriseProviderId, organizationId, "operator.example.test").run();
  await expect(runSsoProductionOperator(operatorInput())).rejects.toThrow("already exists");
});

it("aborts confirmation when organization or membership state changes after dry-run", async () => {
  const dryRun = await runSsoProductionOperator(operatorInput());
  if (dryRun.status !== "dry-run-ready") throw new Error("Expected a dry-run result");
  await env.AUTH_DB.prepare("UPDATE member SET role = 'member' WHERE organizationId = ?1 AND userId = ?2")
    .bind(organizationId, ownerUserId).run();
  await expect(runSsoProductionOperator(operatorInput({ mode: "confirmed", expectedFingerprint: dryRun.fingerprint })))
    .rejects.toThrow("not an admin or owner");
  const count = await env.AUTH_DB.prepare('SELECT COUNT(*) AS count FROM "ssoProvider" WHERE providerId = ?1')
    .bind(enterpriseProviderId).first<{ count: number }>();
  expect(count?.count).toBe(0);
});

it("invalidates a fingerprint when the Client ID or Client Secret changes after dry-run", async () => {
  const dryRun = await runSsoProductionOperator(operatorInput());
  if (dryRun.status !== "dry-run-ready") throw new Error("Expected a dry-run result");

  const changedClientId = JSON.stringify({ web: { client_id: "different-client-id", client_secret: clientSecret } });
  await expect(runSsoProductionOperator(operatorInput({
    mode: "confirmed", expectedFingerprint: dryRun.fingerprint, credentialsJson: changedClientId,
  }))).rejects.toThrow("preflight changed");

  const changedClientSecret = JSON.stringify({ web: { client_id: "synthetic-operator-client-id", client_secret: "different-synthetic-secret" } });
  await expect(runSsoProductionOperator(operatorInput({
    mode: "confirmed", expectedFingerprint: dryRun.fingerprint, credentialsJson: changedClientSecret,
  }))).rejects.toThrow("preflight changed");
  expect(dryRun.fingerprint).not.toContain(clientSecret);
  expect(dryRun.fingerprint).not.toContain("different-synthetic-secret");
});

it("fingerprints canonical effective OIDC configuration, including issuer and all security settings", async () => {
  const state = await inspectSsoProvisionTarget(env.AUTH_DB, organizationId, ownerUserId);
  const input = operatorInput();
  const effective = { ...googleOidcClientConfig("synthetic-operator-client-id"), clientSecret };
  const fingerprint = createSsoPreflightFingerprint(input, state, effective);
  expect(createSsoPreflightFingerprint(input, state, { ...effective })).toBe(fingerprint);
  expect(createSsoPreflightFingerprint(input, state, { ...effective, issuer: "https://changed-issuer.example" })).not.toBe(fingerprint);
  expect(createSsoPreflightFingerprint(input, state, { ...effective, pkce: false })).not.toBe(fingerprint);
  expect(createSsoPreflightFingerprint(input, state, {
    ...effective, scopes: ["openid", "email"],
  })).not.toBe(fingerprint);
  expect(createSsoPreflightFingerprint(input, state, {
    ...effective, authorizationEndpoint: "https://changed-auth.example/authorize",
  })).not.toBe(fingerprint);
  const rotatedKeyring = requireSsoSecretKeyring(loadSsoSecretKeyring(JSON.stringify({
    activeKeyVersion: "operator-k2",
    keys: {
      "operator-k1": "3131313131313131313131313131313131313131313131313131313131313131",
      "operator-k2": "3232323232323232323232323232323232323232323232323232323232323232",
    },
  })));
  expect(createSsoPreflightFingerprint(operatorInput({ keyring: rotatedKeyring }), state, effective)).not.toBe(fingerprint);
  expect(fingerprint).not.toContain(clientSecret);
});

it("rejects absent or invalid keyring versions without exposing key material", () => {
  expect(() => requireSsoSecretKeyring(loadSsoSecretKeyring(undefined))).toThrow("keyring is unavailable");
  const invalid = loadSsoSecretKeyring(JSON.stringify({ activeKeyVersion: "missing", keys: { old: "3131313131313131313131313131313131313131313131313131313131313131" } }));
  expect(invalid).toEqual({ status: "unavailable", reason: "invalid" });
});
