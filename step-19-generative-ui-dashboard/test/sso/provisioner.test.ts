import { env } from "cloudflare:workers";
import { requireMcpAuth } from "@better-auth/mcp";
import { beforeAll, expect, it } from "vitest";
import { provisionSsoProvider } from "../../scripts/sso-provision";
import { decryptSsoClientSecret } from "../../src/sso-secret-crypto";
import { loadSsoSecretKeyring, requireSsoSecretKeyring } from "../../src/sso-secret-keyring";
import { enterpriseProviderId, googleOidcEndpoints } from "../../src/sso-provider-config";
import { getAuth } from "../../src/auth";
import { activateSsoCompany } from "../../src/pages/sso-activate";
import { addTestOAuthClient, testRedirectUri } from "../tenancy/oauth-client-fixture";
import { resolveTenant } from "../../src/tenant";
import { fetchWorker } from "../worker-fetch";
import { applySsoMigrations } from "./apply-migrations";

const orgId = "synthetic-provision-enterprise";
const userId = "synthetic-provision-owner";
const secret = "synthetic-local-client-secret";
const keyring = requireSsoSecretKeyring(loadSsoSecretKeyring(env.SSO_ENCRYPTION_KEYRING));

beforeAll(async () => {
  await applySsoMigrations(env.AUTH_DB);
  const now = new Date().toISOString();
  await env.AUTH_DB.prepare('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?1, ?2, ?3, 1, ?4, ?4)')
    .bind(userId, "Synthetic owner", "synthetic-provision-owner@example.test", now).run();
  await env.AUTH_DB.prepare('INSERT INTO organization (id, name, slug, createdAt) VALUES (?1, ?2, ?3, ?4)')
    .bind(orgId, "Synthetic enterprise", orgId, now).run();
  await env.AUTH_DB.prepare('INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?1, ?2, ?3, ?4, ?5)')
    .bind(crypto.randomUUID(), orgId, userId, "admin", now).run();
});

function input() {
  return { database: env.AUTH_DB, keyring, organizationId: orgId, ownerUserId: userId,
    domain: "example.test", clientId: "synthetic-client-id", clientSecret: secret };
}

it("returns no authorization URL and does not contact Google when the fixed provider is absent", async () => {
  const auth = await getAuth();
  const response = await auth.handler(new Request("http://localhost:8787/api/auth/sign-in/sso", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:8787" },
    body: JSON.stringify({ providerId: enterpriseProviderId,
      callbackURL: "http://localhost:8787/sso/enterprise/activate" }),
  }));
  expect(response.status).toBe(404);
  await expect(response.json()).resolves.toMatchObject({ message: "No provider found for the issuer" });
  expect(await env.AUTH_DB.prepare('SELECT COUNT(*) AS count FROM "ssoProvider" WHERE providerId = ?1')
    .bind(enterpriseProviderId).first<{ count: number }>()).toMatchObject({ count: 0 });
  expect(await env.SSO_MOCK.fetch("https://accounts.google.com/__calls").then((result) => result.json()))
    .toMatchObject({ requests: [] });
});

it("inserts the fixed provider once with encrypted secret and complete endpoints", async () => {
  await expect(provisionSsoProvider(input())).resolves.toBe("created");
  await expect(provisionSsoProvider(input())).resolves.toBe("already-present");
  const row = await env.AUTH_DB.prepare('SELECT organizationId, oidcConfig FROM "ssoProvider" WHERE providerId = ?1')
    .bind(enterpriseProviderId).first<{ organizationId: string; oidcConfig: string }>();
  expect(row?.organizationId).toBe(orgId);
  expect(row?.oidcConfig).not.toContain(secret);
  const config = JSON.parse(row?.oidcConfig ?? "null") as { clientSecret: string; tokenEndpoint: string; pkce: boolean };
  expect(config.tokenEndpoint).toBe("https://oauth2.googleapis.com/token");
  expect(config.pkce).toBe(true);
  await expect(decryptSsoClientSecret(config.clientSecret, { organizationId: orgId, providerId: enterpriseProviderId }, keyring))
    .resolves.toBe(secret);
});

it("refuses mismatched retries and unauthorized owners", async () => {
  await expect(provisionSsoProvider({ ...input(), clientId: "different" })).rejects.toThrow("different configuration");
  await expect(provisionSsoProvider({ ...input(), ownerUserId: "missing" })).rejects.toThrow("existing organization and admin owner");
  const count = await env.AUTH_DB.prepare('SELECT COUNT(*) AS count FROM "ssoProvider" WHERE providerId = ?1')
    .bind(enterpriseProviderId).first<{ count: number }>();
  expect(count?.count).toBe(1);
});

function cookieHeader(...responses: Response[]): string {
  const cookies = new Map<string, string>();
  for (const response of responses) {
    const headers = response.headers as Headers & { getSetCookie?: () => string[] };
    for (const item of headers.getSetCookie?.() ?? [headers.get("set-cookie") ?? ""]) {
      const pair = item.split(";", 1)[0];
      const separator = pair.indexOf("=");
      if (separator > 0) cookies.set(pair.slice(0, separator), pair.slice(separator + 1));
    }
  }
  return [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
}

it("runs the production SSO callback and activates only the provider organization", async () => {
  const auth = await getAuth();
  const email = `production-sso-${crypto.randomUUID()}@example.test`;
  const start = await auth.handler(new Request("http://localhost:8787/api/auth/sign-in/sso", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:8787" },
    body: JSON.stringify({ providerId: enterpriseProviderId, loginHint: email,
      callbackURL: "http://localhost:8787/sso/enterprise/activate?organizationId=attacker" }),
  }));
  expect(start.status).toBe(200);
  const startBody = await start.json() as { url: string };
  const authorizationUrl = new URL(startBody.url);
  expect(`${authorizationUrl.origin}${authorizationUrl.pathname}`).toBe(googleOidcEndpoints.authorizationEndpoint);
  const authorization = await env.SSO_MOCK.fetch(startBody.url, { redirect: "manual" });
  expect(authorization.status).toBe(302);
  const callbackLocation = authorization.headers.get("location");
  if (!callbackLocation) throw new Error("Mock OIDC authorization returned no callback");
  const callback = await auth.handler(new Request(callbackLocation, {
    headers: { cookie: cookieHeader(start), origin: "http://localhost:8787" },
  }));
  expect(callback.status).toBe(302);
  const cookie = cookieHeader(start, callback);
  const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
  expect(session?.user.id).toBeTruthy();
  const member = await env.AUTH_DB.prepare('SELECT role FROM member WHERE userId = ?1 AND organizationId = ?2')
    .bind(session?.user.id, orgId).first<{ role: string }>();
  expect(member?.role).toBe("member");
  const memberships = await env.AUTH_DB.prepare('SELECT organizationId, role FROM member WHERE userId = ?1')
    .bind(session?.user.id).all<{ organizationId: string; role: string }>();
  expect(memberships.results).toContainEqual({ organizationId: orgId, role: "member" });
  expect(memberships.results.some((row) => row.organizationId !== orgId && row.role === "admin")).toBe(true);
  const destination = callback.headers.get("location");
  if (!destination) throw new Error("SSO callback returned no landing URL");
  const landing = await activateSsoCompany(new Request(destination, {
    headers: { cookie, "x-organization-id": "attacker" },
  }));
  expect(landing.status).toBe(302);
  expect((await auth.api.getSession({ headers: new Headers({ cookie }) }))?.session.activeOrganizationId).toBe(orgId);
  await env.AUTH_DB.prepare('DELETE FROM member WHERE userId = ?1 AND organizationId = ?2')
    .bind(session?.user.id, orgId).run();
  expect((await activateSsoCompany(new Request(destination, { headers: { cookie } }))).status).toBe(403);
});

it.each([
  { label: "outside domain", email: `outside-${crypto.randomUUID()}@outsider.test`, verified: true },
  { label: "unverified email", email: `unverified-${crypto.randomUUID()}@example.test`, verified: false },
])("denies $label before enterprise membership is assigned", async ({ email, verified }) => {
  const auth = await getAuth();
  const start = await auth.handler(new Request("http://localhost:8787/api/auth/sign-in/sso", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:8787" },
    body: JSON.stringify({ providerId: enterpriseProviderId, loginHint: email,
      additionalParams: { test_email_verified: String(verified) },
      callbackURL: "http://localhost:8787/sso/enterprise/activate" }),
  }));
  expect(start.status).toBe(200);
  const startBody = await start.json() as { url: string };
  const authorization = await env.SSO_MOCK.fetch(startBody.url, { redirect: "manual" });
  const callbackLocation = authorization.headers.get("location");
  if (!callbackLocation) throw new Error("Mock OIDC authorization returned no callback");
  const callback = await auth.handler(new Request(callbackLocation, { headers: {
    cookie: cookieHeader(start), origin: "http://localhost:8787",
  } }));
  expect(callback.status).toBeGreaterThanOrEqual(400);
  const users = await env.AUTH_DB.prepare('SELECT id FROM "user" WHERE email = ?1').bind(email).all<{ id: string }>();
  for (const user of users.results) {
    const member = await env.AUTH_DB.prepare('SELECT id FROM member WHERE userId = ?1 AND organizationId = ?2')
      .bind(user.id, orgId).first<{ id: string }>();
    expect(member).toBeNull();
  }
});

it("starts MCP OAuth before SSO and carries the authorization request into the SSO landing", async () => {
  const auth = await getAuth();
  // Why: Production disables public OAuth client registration.
  // Kyun: Production public OAuth client registration band rakhti hai.
  // Does: Adds a synthetic client only to the local test D1 database.
  // Kya karta hai: Sirf local test D1 mein synthetic client banata hai.
  // If removed: The test calls the disabled registration route and gets 403.
  // Agar hata dein: Test band registration route ko call karega aur 403 milega.
  const clientId = await addTestOAuthClient(env.AUTH_DB, "Synthetic MCP client", "http://localhost:8787/mcp");
  const verifier = "synthetic-pkce-verifier-for-local-mcp-oauth-test-123456789";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/gu, "");
  const query = new URLSearchParams({ response_type: "code", client_id: clientId,
    redirect_uri: testRedirectUri, scope: "openid profile email offline_access",
    state: "synthetic-oauth-state", code_challenge: challenge, code_challenge_method: "S256",
    resource: "http://localhost:8787/mcp" });
  const authorize = await auth.handler(new Request(`http://localhost:8787/api/auth/oauth2/authorize?${query}`));
  expect(authorize.status).toBe(302);
  const destination = authorize.headers.get("location");
  expect(destination).toContain("/sign-in");
  if (!destination) throw new Error("MCP OAuth did not provide a sign-in URL");
  const oauthQuery = new URL(destination, "http://localhost:8787").search.slice(1);
  const landingUrl = new URL("http://localhost:8787/sso/enterprise/activate");
  landingUrl.searchParams.set("oauth_query", oauthQuery);
  const email = `mcp-sso-${crypto.randomUUID()}@example.test`;
  const start = await auth.handler(new Request("http://localhost:8787/api/auth/sign-in/sso", {
    method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:8787" },
    body: JSON.stringify({ providerId: enterpriseProviderId, loginHint: email, callbackURL: landingUrl.href }),
  }));
  expect(start.status).toBe(200);
  const startBody = await start.json() as { url: string };
  const idp = await env.SSO_MOCK.fetch(startBody.url, { redirect: "manual" });
  const idpCallback = idp.headers.get("location");
  if (!idpCallback) throw new Error("Mock IdP did not redirect");
  const callback = await auth.handler(new Request(idpCallback, { headers: {
    cookie: cookieHeader(start), origin: "http://localhost:8787",
  } }));
  expect(callback.status).toBe(302);
  const cookie = cookieHeader(start, callback);
  const ssoLanding = callback.headers.get("location");
  if (!ssoLanding) throw new Error("SSO callback did not reach the company landing");
  const activation = await activateSsoCompany(new Request(ssoLanding, { headers: { cookie } }));
  expect(activation.status).toBe(302);
  const consentUrl = activation.headers.get("location");
  expect(consentUrl).toContain("/consent");
  if (!consentUrl) throw new Error("MCP OAuth did not reach consent");
  const consent = await auth.handler(new Request("http://localhost:8787/api/auth/oauth2/consent", {
    method: "POST",
    headers: { cookie, origin: "http://localhost:8787", "content-type": "application/json" },
    body: JSON.stringify({ accept: true, oauth_query: new URL(consentUrl).search.slice(1) }),
  }));
  expect(consent.status).toBe(200);
  const consentBody = await consent.json() as { url: string };
  const code = new URL(consentBody.url, "http://localhost:8787").searchParams.get("code");
  expect(code).toBeTruthy();
  const token = await auth.handler(new Request("http://localhost:8787/api/auth/oauth2/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code: code ?? "",
      client_id: clientId, redirect_uri: testRedirectUri, code_verifier: verifier }),
  }));
  expect(token.status).toBe(200);
  const tokenBody = await token.json() as { access_token: string };
  expect(tokenBody.access_token).toBeTruthy();
  const resource = "http://localhost:8787/mcp";
  const protectedHandler = requireMcpAuth(auth, async (_request, claims) => {
    const tenant = await resolveTenant(claims, env.AUTH_DB, "synthetic-oauth-request");
    return tenant ? Response.json({ orgId: tenant.orgId, userId: tenant.userId, role: tenant.role })
      : new Response("Membership required", { status: 403 });
  }, { resource });
  const tokenRequest = () => new Request(resource, { headers: { authorization: `Bearer ${tokenBody.access_token}` } });
  const allowed = await protectedHandler(tokenRequest());
  expect(allowed.status).toBe(200);
  const tenant = await allowed.json() as { orgId: string; userId: string; role: string };
  expect(tenant.orgId).toBe(orgId);
  expect(tenant.role).toBe("member");
  const mcpRequest = () => new Request(resource, {
    method: "POST",
    headers: { authorization: `Bearer ${tokenBody.access_token}`, host: "localhost:8787", "content-type": "application/json",
      accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/list" },
    body: JSON.stringify({ jsonrpc: "2.0", id: crypto.randomUUID(), method: "tools/list",
      params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientCapabilities": {} } } }),
  });
  // Why: This test must prove the deployed Worker accepts and then rejects the same MCP token.
  // Kyun: Test ko dikhana hai ke Worker pehle MCP token leta aur membership hatne par reject karta hai.
  // Does: Sends both requests through the Worker test helper with Cloudflare's context.
  // Kya karta hai: Dono requests Cloudflare context wale Worker test helper se bhejta hai.
  // If removed: The test would only check the auth helper, not the Worker endpoint.
  // Agar hata dein: Test sirf auth helper check karega, Worker endpoint nahi.
  const acceptedMcp = await fetchWorker(mcpRequest());
  expect(acceptedMcp.status, await acceptedMcp.text()).toBe(200);
  await env.AUTH_DB.prepare('DELETE FROM member WHERE userId = ?1 AND organizationId = ?2')
    .bind(tenant.userId, orgId).run();
  expect((await protectedHandler(tokenRequest())).status).toBe(403);
  expect((await fetchWorker(mcpRequest())).status).toBe(403);
});
