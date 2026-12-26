import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import { applySsoMigrations } from "./apply-migrations";

const issuer = "https://accounts.google.com";

beforeAll(async () => {
  await applySsoMigrations(env.AUTH_DB);
});

it("uses synthetic secrets and isolated local D1/KV bindings", async () => {
  expect(env.BETTER_AUTH_SECRET).toBe("test-only-synthetic-sso-test-better-auth-secret-only");
  expect(env.SSO_ENCRYPTION_KEY).toBe("3131313131313131313131313131313131313131313131313131313131313131");
  expect(env.AUTH_DB).toBeDefined();
  expect(env.SETTINGS_KV).toBeDefined();
  const row = await env.AUTH_DB.prepare("SELECT name FROM sqlite_master WHERE name = 'oauthClient'").first<{ name: string }>();
  expect(row?.name).toBe("oauthClient");
  await env.AUTH_DB.prepare("CREATE TABLE IF NOT EXISTS sso_test_probe (value TEXT NOT NULL)").run();
  await env.AUTH_DB.prepare("INSERT INTO sso_test_probe (value) VALUES (?1)").bind("local-only").run();
  expect((await env.AUTH_DB.prepare("SELECT value FROM sso_test_probe").first<{ value: string }>())?.value).toBe("local-only");
});

it("serves synthetic OIDC discovery and all expected endpoints", async () => {
  const get = (path: string) => env.SSO_MOCK.fetch(`${issuer}${path}`);
  const discoveryResponse = await get("/.well-known/openid-configuration");
  expect(discoveryResponse.ok).toBe(true);
  expect(await discoveryResponse.json()).toMatchObject({ issuer, token_endpoint: "https://oauth2.googleapis.com/token", jwks_uri: "https://www.googleapis.com/oauth2/v3/certs" });
  const authorizationURL = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authorizationURL.searchParams.set("redirect_uri", "http://localhost:8787/api/auth/sso/callback/test-provider");
  authorizationURL.searchParams.set("state", "synthetic-state");
  authorizationURL.searchParams.set("login_hint", "user@example.test");
  authorizationURL.searchParams.set("code_challenge", "A".repeat(43));
  authorizationURL.searchParams.set("code_challenge_method", "S256");
  const authorizationResponse = await env.SSO_MOCK.fetch(authorizationURL, { redirect: "manual" });
  expect(authorizationResponse.status, await authorizationResponse.clone().text()).toBe(302);
  expect(await (await env.SSO_MOCK.fetch("https://oauth2.googleapis.com/token", { method: "POST", body: "code=unknown" })).json()).toMatchObject({ error: "invalid_grant" });
  expect(await (await env.SSO_MOCK.fetch("https://www.googleapis.com/oauth2/v3/certs")).json()).toMatchObject({ keys: [{ kid: "synthetic-sso-k1" }] });
  expect((await env.SSO_MOCK.fetch("https://userinfo.googleapis.com/userinfo")).status).toBe(401);
  expect((await env.SSO_MOCK.fetch("https://unexpected.example.test/anything")).status).toBe(404);
});
