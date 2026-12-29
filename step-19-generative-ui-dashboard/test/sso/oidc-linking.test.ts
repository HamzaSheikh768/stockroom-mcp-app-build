import { env } from "cloudflare:workers";
import { sso } from "@better-auth/sso";
import { betterAuth, getAuthStateVerificationIdentifier, type BetterAuthOptions } from "better-auth";
import { organization } from "better-auth/plugins";
import type { DBAdapter } from "@better-auth/core/db/adapter";
import { beforeAll, describe, expect, it } from "vitest";
import { applySsoMigrations } from "./apply-migrations";
import { createEncryptedD1Adapter } from "../sso-adapter-prototype/adapter";

const baseURL = "http://localhost:8787";
const issuer = "https://accounts.google.com";
const enterpriseOrgId = "enterprise-sso-test-org";
const providerId = "enterprise-google-test";
const landingPath = "/sso/enterprise/activate";
let providerOwnerId = "";

interface TestAuth {
  readonly handler: (request: Request) => Promise<Response>;
  readonly api: {
    getSession: (input: { headers: Headers }) => Promise<{ user: { id: string }; session: { activeOrganizationId?: string | null } } | null>;
  };
  readonly adapter: DBAdapter;
  readonly context: Promise<{ trustedOrigins: string[] }>;
}

function oidcConfig(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    issuer,
    clientId: "synthetic-client-id",
    clientSecret: "synthetic-client-secret-only",
    authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenEndpoint: "https://oauth2.googleapis.com/token",
    userInfoEndpoint: "https://userinfo.googleapis.com/userinfo",
    jwksEndpoint: "https://www.googleapis.com/oauth2/v3/certs",
    tokenEndpointAuthentication: "client_secret_basic",
    pkce: true,
    scopes: ["openid", "email", "profile"],
    ...overrides,
  });
}

async function createAuth(trustEmailVerified = false): Promise<TestAuth> {
  const options: BetterAuthOptions = {
    appName: "Step 08 isolated OIDC integration test",
    baseURL,
    secret: env.BETTER_AUTH_SECRET,
    database: env.AUTH_DB,
    trustedOrigins: [new URL(baseURL).origin],
    emailAndPassword: { enabled: true, requireEmailVerification: false },
    account: {
      storeStateStrategy: "database",
      accountLinking: {
        enabled: true,
        disableImplicitLinking: true,
        requireLocalEmailVerified: true,
      },
    },
    plugins: [
      organization({ allowUserToCreateOrganization: true, creatorRole: "admin" }),
      sso({ trustEmailVerified, organizationProvisioning: { defaultRole: "member" } }),
    ],
  };
  const adapter = await createEncryptedD1Adapter(options, env.SSO_ENCRYPTION_KEY);
  const auth = betterAuth({ ...options, database: () => adapter });
  return { handler: auth.handler, api: auth.api, adapter, context: auth.$context } as TestAuth;
}

async function createOrg(orgId: string, slug = orgId): Promise<void> {
  await env.AUTH_DB.prepare('INSERT INTO "organization" (id, name, slug, createdAt) VALUES (?1, ?2, ?3, ?4)')
    .bind(orgId, `Test ${slug}`, slug, new Date().toISOString()).run();
}

async function createPasswordUser(auth: TestAuth, email: string, verified: boolean): Promise<{ id: string; cookie: string }> {
  const response = await auth.handler(new Request(`${baseURL}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: baseURL },
    body: JSON.stringify({ name: "Password User", email, password: "Synthetic-password-123!" }),
  }));
  expect(response.status).toBe(200);
  const body = await response.json() as { user?: { id?: string } };
  const id = body.user?.id;
  if (!id) throw new Error("Synthetic password user was not created");
  if (verified) await env.AUTH_DB.prepare('UPDATE "user" SET "emailVerified" = 1 WHERE id = ?1').bind(id).run();
  return { id, cookie: cookieHeader(response) };
}

function responseCookies(response: Response): string[] {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  return headers.getSetCookie?.() ?? [response.headers.get("set-cookie") ?? ""];
}

function cookieHeader(...responses: Response[]): string {
  const cookies = new Map<string, string>();
  for (const response of responses) {
    for (const item of responseCookies(response)) {
      const pair = item.split(";", 1)[0];
      const separator = pair.indexOf("=");
      if (separator > 0) cookies.set(pair.slice(0, separator), pair.slice(separator + 1));
    }
  }
  return [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
}

async function createMember(auth: TestAuth, orgId: string, userId: string, role: string): Promise<void> {
  await env.AUTH_DB.prepare('INSERT INTO "member" (id, "organizationId", "userId", role, "createdAt") VALUES (?1, ?2, ?3, ?4, ?5)')
    .bind(crypto.randomUUID(), orgId, userId, role, new Date().toISOString()).run();
}

async function provisionProvider(auth: TestAuth, targetOrgId = enterpriseOrgId, id = providerId, config = oidcConfig()): Promise<void> {
  await auth.adapter.create({
    model: "ssoProvider",
    data: {
      issuer,
      oidcConfig: config,
      samlConfig: null,
      userId: providerOwnerId,
      providerId: id,
      organizationId: targetOrgId,
      domain: "example.test",
    },
  });
}

async function resetMock(): Promise<void> {
  await env.SSO_MOCK.fetch("https://accounts.google.com/__reset");
}

async function mockCalls(): Promise<string[]> {
  const response = await env.SSO_MOCK.fetch("https://accounts.google.com/__calls");
  const body = await response.json() as { requests: string[] };
  return body.requests;
}

async function ssoSignIn(auth: TestAuth, email: string, selectedProviderId = providerId, emailVerified = true, browserOrganizationId?: string,
  verifierMutation?: "missing" | "invalid" | "mismatched"): Promise<{ start: Response; callback: Response; cookies: string; authorizationUrl: string }> {
  const start = await auth.handler(new Request(`${baseURL}/api/auth/sign-in/sso`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: baseURL },
    body: JSON.stringify({
      providerId: selectedProviderId,
      callbackURL: `${baseURL}${landingPath}`,
      loginHint: email,
      additionalParams: { test_email_verified: String(emailVerified) },
      ...(browserOrganizationId ? { organizationId: browserOrganizationId } : {}),
    }),
  }));
  if (!start.ok) return { start, callback: start, cookies: "", authorizationUrl: "" };
  const body = await start.json() as { url?: string };
  if (!body.url) throw new Error("SSO sign-in did not return an authorization URL");
  const authorization = await env.SSO_MOCK.fetch(body.url, { redirect: "manual" });
  if (authorization.status !== 302) throw new Error(`Synthetic authorization failed with ${authorization.status}: ${await authorization.text()}`);
  const callbackLocation = authorization.headers.get("location");
  if (!callbackLocation) throw new Error("Synthetic authorization did not redirect to the callback");
  if (verifierMutation) {
    const state = new URL(callbackLocation).searchParams.get("state");
    if (!state) throw new Error("Synthetic callback state is missing");
    const identifier = getAuthStateVerificationIdentifier(state);
    const stored = await env.AUTH_DB.prepare("SELECT value FROM verification WHERE identifier = ?1 LIMIT 1")
      .bind(identifier).first<{ value: string }>();
    if (!stored) throw new Error("Synthetic OAuth state was not stored");
    const stateData = JSON.parse(stored.value) as Record<string, unknown>;
    if (verifierMutation === "missing") delete stateData.codeVerifier;
    else if (verifierMutation === "invalid") stateData.codeVerifier = "!";
    else stateData.codeVerifier = "A".repeat(43);
    await env.AUTH_DB.prepare("UPDATE verification SET value = ?1 WHERE identifier = ?2")
      .bind(JSON.stringify(stateData), identifier).run();
  }
  const callback = await auth.handler(new Request(callbackLocation, {
    headers: { cookie: cookieHeader(start), origin: baseURL },
  }));
  return { start, callback, cookies: cookieHeader(start, callback), authorizationUrl: body.url };
}

async function currentSession(auth: TestAuth, cookie: string) {
  return auth.api.getSession({ headers: new Headers({ cookie }) });
}

/** Test-only model of the server landing route. It never reads a company ID from the request. */
async function activateFixedProviderOrganization(request: Request, auth: TestAuth): Promise<Response> {
  if (new URL(request.url).pathname !== landingPath) return new Response("Not found.", { status: 404 });
  if (request.method !== "GET") return new Response("Method not allowed.", { status: 405, headers: { Allow: "GET" } });
  const cookie = request.headers.get("cookie");
  if (!cookie) return new Response("Sign-in required.", { status: 401 });
  const session = await currentSession(auth, cookie);
  if (!session) return new Response("Sign-in required.", { status: 401 });

  const provider = await auth.adapter.findOne<Record<string, unknown>>({
    model: "ssoProvider",
    where: [{ field: "providerId", value: providerId }],
  });
  const organizationId = provider?.organizationId;
  if (typeof organizationId !== "string" || organizationId.length === 0) {
    return new Response("Enterprise SSO provider is unavailable.", { status: 503 });
  }
  const membership = await env.AUTH_DB.prepare('SELECT 1 AS active FROM "member" WHERE "userId" = ?1 AND "organizationId" = ?2 LIMIT 1')
    .bind(session.user.id, organizationId).first<{ active: number }>();
  if (!membership) return new Response("Enterprise company membership is required.", { status: 403 });

  // The server passes the provider-bound ID to Better Auth; browser fields are ignored.
  const activation = await auth.handler(new Request(`${baseURL}/api/auth/organization/set-active`, {
    method: "POST",
    headers: { cookie, origin: baseURL, "content-type": "application/json" },
    body: JSON.stringify({ organizationId }),
  }));
  if (!activation.ok) return new Response("Could not activate enterprise company.", { status: 403 });
  const refreshed = await currentSession(auth, cookie);
  if (refreshed?.session.activeOrganizationId !== organizationId) {
    return new Response("Enterprise company activation could not be verified.", { status: 409 });
  }
  return new Response(null, { status: 204 });
}

/** Test-only equivalent of the active-company check before MCP OAuth continues. */
async function mcpOAuthReference(auth: TestAuth, cookie: string): Promise<string | null> {
  const session = await currentSession(auth, cookie);
  const referenceId = session?.session.activeOrganizationId;
  if (!session || !referenceId) return null;
  const membership = await env.AUTH_DB.prepare('SELECT 1 AS active FROM "member" WHERE "userId" = ?1 AND "organizationId" = ?2 LIMIT 1')
    .bind(session.user.id, referenceId).first<{ active: number }>();
  return membership ? referenceId : null;
}

function landingRequest(location: string, cookie: string, options: { organizationId?: string; headerOrganizationId?: string; method?: string; body?: string } = {}): Request {
  const url = new URL(location);
  if (options.organizationId) url.searchParams.set("organizationId", options.organizationId);
  return new Request(url, {
    method: options.method ?? "GET",
    headers: {
      cookie,
      ...(options.headerOrganizationId ? { "x-organization-id": options.headerOrganizationId } : {}),
      ...(options.body ? { "content-type": "application/json" } : {}),
    },
    ...(options.body ? { body: options.body } : {}),
  });
}

async function memberRows(userId: string): Promise<Array<{ organizationId: string; role: string }>> {
  const rows = await env.AUTH_DB.prepare('SELECT "organizationId", role FROM "member" WHERE "userId" = ?1 ORDER BY "organizationId"')
    .bind(userId).all<{ organizationId: string; role: string }>();
  return rows.results;
}

beforeAll(async () => {
  await applySsoMigrations(env.AUTH_DB);
  const auth = await createAuth();
  await createOrg(enterpriseOrgId);
  providerOwnerId = (await createPasswordUser(auth, "sso-provider-owner@example.test", true)).id;
  await createMember(auth, enterpriseOrgId, providerOwnerId, "admin");
  await provisionProvider(auth);
});

describe("isolated Better Auth 1.7.30 OIDC and D1 linking behavior", () => {
  it("uses complete preconfigured endpoints without discovery and without trusting Google as a browser origin", async () => {
    const auth = await createAuth();
    await resetMock();
    const context = await auth.context;
    expect(context.trustedOrigins).toContain(new URL(baseURL).origin);
    expect(context.trustedOrigins).not.toContain("https://accounts.google.com");
    expect(context.trustedOrigins).not.toContain("https://oauth2.googleapis.com");

    const flow = await ssoSignIn(auth, `new-${crypto.randomUUID()}@example.test`);
    expect(flow.start.status).toBe(200);
    const authorizationUrl = new URL(flow.authorizationUrl);
    expect(authorizationUrl.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(authorizationUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorizationUrl.searchParams.has("code_verifier")).toBe(false);
    const calls = await mockCalls();
    expect(calls).not.toContain("GET accounts.google.com/.well-known/openid-configuration");
    expect(calls).toContain("POST oauth2.googleapis.com/token");
    expect(calls).toContain("GET www.googleapis.com/oauth2/v3/certs");
    expect(calls).toContain("GET userinfo.googleapis.com/userinfo");
    expect(flow.callback.status).toBe(302);
  });

  it.each(["missing", "invalid", "mismatched"] as const)("fails safely when the PKCE verifier is %s", async (mutation) => {
    const auth = await createAuth();
    await resetMock();
    const flow = await ssoSignIn(auth, `pkce-${mutation}-${crypto.randomUUID()}@example.test`, providerId, true, undefined, mutation);
    expect(flow.callback.status).toBe(302);
    expect(await currentSession(auth, flow.cookies)).toBeNull();
    const calls = await mockCalls();
    if (mutation === "missing") {
      expect(calls).not.toContain("POST oauth2.googleapis.com/token");
    } else {
      expect(calls).toContain("POST oauth2.googleapis.com/token");
    }
  });

  it("rejects a private token endpoint before any mock-provider request", async () => {
    const auth = await createAuth();
    const privateProvider = `private-endpoint-${crypto.randomUUID()}`;
    await provisionProvider(auth, enterpriseOrgId, privateProvider, oidcConfig({ tokenEndpoint: "http://127.0.0.1/token" }));
    await resetMock();
    const start = await auth.handler(new Request(`${baseURL}/api/auth/sign-in/sso`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: baseURL },
      body: JSON.stringify({ providerId: privateProvider, callbackURL: `${baseURL}/sso-finished` }),
    }));
    expect(start.status).not.toBe(200);
    expect(await mockCalls()).toEqual([]);
  });

  it.each([
    { verified: false, trustIdpClaim: false },
    { verified: false, trustIdpClaim: true },
    { verified: true, trustIdpClaim: false },
    { verified: true, trustIdpClaim: true },
  ])("does not implicitly link an existing password account (local verified=$verified, trustEmailVerified=$trustIdpClaim)", async ({ verified, trustIdpClaim }) => {
    const auth = await createAuth(trustIdpClaim);
    const email = `collision-${crypto.randomUUID()}@example.test`;
    const user = await createPasswordUser(auth, email, verified);
    const countBefore = await env.AUTH_DB.prepare('SELECT COUNT(*) AS count FROM "user" WHERE email = ?1').bind(email).first<{ count: number }>();
    await resetMock();
    const flow = await ssoSignIn(auth, email);
    expect(flow.start.status).toBe(200);
    expect(flow.callback.status).toBe(302);
    const callbackUrl = flow.callback.headers.get("location") ?? "";
    expect(new URL(callbackUrl).searchParams.get("error")).toBe("account not linked");
    expect(await currentSession(auth, flow.cookies)).toBeNull();
    const account = await env.AUTH_DB.prepare('SELECT id FROM "account" WHERE "userId" = ?1 AND "providerId" = ?2').bind(user.id, providerId).first<{ id: string }>();
    const countAfter = await env.AUTH_DB.prepare('SELECT COUNT(*) AS count FROM "user" WHERE email = ?1').bind(email).first<{ count: number }>();
    expect(account).toBeNull();
    expect(countAfter?.count).toBe(countBefore?.count);
  });

  it("authenticates a pre-linked external identity as its actual account owner", async () => {
    const auth = await createAuth();
    const owner = await createPasswordUser(auth, `linked-owner-${crypto.randomUUID()}@example.test`, true);
    await createMember(auth, enterpriseOrgId, owner.id, "member");
    const identityEmail = `linked-identity-${crypto.randomUUID()}@example.test`;
    await createPasswordUser(auth, identityEmail, true);
    await env.AUTH_DB.prepare('INSERT INTO "account" (id, "accountId", "providerId", "userId", "createdAt", "updatedAt") VALUES (?1, ?2, ?3, ?4, ?5, ?6)')
      .bind(crypto.randomUUID(), `synthetic-sub:${identityEmail}`, providerId, owner.id, new Date().toISOString(), new Date().toISOString()).run();

    const flow = await ssoSignIn(auth, identityEmail);
    expect(flow.callback.status).toBe(302);
    const session = await currentSession(auth, flow.cookies);
    expect(session?.user.id).toBe(owner.id);
  });

  it("provisions a new SSO user as member and preserves existing roles and two-company memberships", async () => {
    const auth = await createAuth();
    const newEmail = `new-member-${crypto.randomUUID()}@example.test`;
    const newFlow = await ssoSignIn(auth, newEmail);
    expect(newFlow.callback.status).toBe(302);
    const newSession = await currentSession(auth, newFlow.cookies);
    expect(newSession?.user.id).toBeTruthy();
    const newMemberships = await memberRows(newSession?.user.id ?? "");
    expect(newMemberships).toEqual([{ organizationId: enterpriseOrgId, role: "member" }]);

    const existingEmail = `two-company-${crypto.randomUUID()}@example.test`;
    const existing = await createPasswordUser(auth, existingEmail, true);
    const secondOrgId = `other-company-${crypto.randomUUID()}`;
    await createOrg(secondOrgId, secondOrgId);
    await createMember(auth, enterpriseOrgId, existing.id, "admin");
    await createMember(auth, secondOrgId, existing.id, "member");
    await env.AUTH_DB.prepare('INSERT INTO "account" (id, "accountId", "providerId", "userId", "createdAt", "updatedAt") VALUES (?1, ?2, ?3, ?4, ?5, ?6)')
      .bind(crypto.randomUUID(), `synthetic-sub:${existingEmail}`, providerId, existing.id, new Date().toISOString(), new Date().toISOString()).run();

    const existingFlow = await ssoSignIn(auth, existingEmail);
    expect(existingFlow.callback.status).toBe(302);
    expect((await currentSession(auth, existingFlow.cookies))?.user.id).toBe(existing.id);
    const existingLocation = existingFlow.callback.headers.get("location");
    if (!existingLocation) throw new Error("SSO callback did not return the fixed landing path");
    const existingLanding = await activateFixedProviderOrganization(
      landingRequest(existingLocation, existingFlow.cookies, { organizationId: secondOrgId, headerOrganizationId: secondOrgId }),
      auth,
    );
    expect(existingLanding.status).toBe(204);
    expect(await mcpOAuthReference(auth, existingFlow.cookies)).toBe(enterpriseOrgId);
    expect(await memberRows(existing.id)).toEqual([
      { organizationId: enterpriseOrgId, role: "admin" },
      { organizationId: secondOrgId, role: "member" },
    ]);
  });

  it("activates the provider-bound company before returning an SSO session for MCP authorization", async () => {
    const auth = await createAuth();
    const email = `active-org-${crypto.randomUUID()}@example.test`;
    const flow = await ssoSignIn(auth, email, providerId, true, "browser-selected-attacker-org");
    expect(flow.callback.status).toBe(302);
    const location = flow.callback.headers.get("location");
    if (!location) throw new Error("SSO callback did not return the fixed landing path");
    const landing = await activateFixedProviderOrganization(
      landingRequest(location, flow.cookies, {
        organizationId: "browser-selected-attacker-org",
        headerOrganizationId: "browser-selected-attacker-org",
      }),
      auth,
    );
    expect(landing.status).toBe(204);
    const session = await currentSession(auth, flow.cookies);
    expect(session?.session.activeOrganizationId).not.toBe("browser-selected-attacker-org");
    expect(await memberRows(session?.user.id ?? "")).toEqual([{ organizationId: enterpriseOrgId, role: "member" }]);
    expect(session?.session.activeOrganizationId).toBe(enterpriseOrgId);
    expect(await mcpOAuthReference(auth, flow.cookies)).toBe(enterpriseOrgId);
    expect(new URL(location).searchParams.get("organizationId")).toBeNull();
  });

  it("denies the fixed landing when the authenticated user is no longer a member", async () => {
    const auth = await createAuth();
    const email = `removed-before-landing-${crypto.randomUUID()}@example.test`;
    const flow = await ssoSignIn(auth, email);
    const session = await currentSession(auth, flow.cookies);
    if (!session) throw new Error("SSO callback did not establish a session");
    await env.AUTH_DB.prepare('DELETE FROM "member" WHERE "userId" = ?1 AND "organizationId" = ?2')
      .bind(session.user.id, enterpriseOrgId).run();
    const location = flow.callback.headers.get("location");
    if (!location) throw new Error("SSO callback did not return the fixed landing path");
    expect((await activateFixedProviderOrganization(landingRequest(location, flow.cookies), auth)).status).toBe(403);
    expect((await currentSession(auth, flow.cookies))?.session.activeOrganizationId ?? null).toBeNull();
    expect(await mcpOAuthReference(auth, flow.cookies)).toBeNull();
  });

  it("handles concurrent landing requests using only the provider-bound organization", async () => {
    const auth = await createAuth();
    const email = `concurrent-landing-${crypto.randomUUID()}@example.test`;
    const flow = await ssoSignIn(auth, email);
    const location = flow.callback.headers.get("location");
    if (!location) throw new Error("SSO callback did not return the fixed landing path");
    const responses = await Promise.all(Array.from({ length: 8 }, (_, index) =>
      activateFixedProviderOrganization(
        landingRequest(location, flow.cookies, {
          organizationId: `tampered-org-${index}`,
          headerOrganizationId: `tampered-org-${index}`,
        }),
        auth,
      ),
    ));
    expect(responses.map((response) => response.status)).toEqual(Array.from({ length: 8 }, () => 204));
    expect((await currentSession(auth, flow.cookies))?.session.activeOrganizationId).toBe(enterpriseOrgId);
    expect(await mcpOAuthReference(auth, flow.cookies)).toBe(enterpriseOrgId);
  });

  it("rejects browser POST bodies while normal password company selection remains available", async () => {
    const auth = await createAuth();
    const passwordUser = await createPasswordUser(auth, `normal-selection-${crypto.randomUUID()}@example.test`, true);
    const secondOrgId = `password-company-${crypto.randomUUID()}`;
    await createOrg(secondOrgId, secondOrgId);
    await createMember(auth, enterpriseOrgId, passwordUser.id, "member");
    await createMember(auth, secondOrgId, passwordUser.id, "member");

    const landing = await activateFixedProviderOrganization(
      landingRequest(`${baseURL}${landingPath}`, passwordUser.cookie, {
        method: "POST",
        body: JSON.stringify({ organizationId: secondOrgId }),
      }),
      auth,
    );
    expect(landing.status).toBe(405);

    const selected = await auth.handler(new Request(`${baseURL}/api/auth/organization/set-active`, {
      method: "POST",
      headers: { cookie: passwordUser.cookie, origin: baseURL, "content-type": "application/json" },
      body: JSON.stringify({ organizationId: secondOrgId }),
    }));
    expect(selected.status).toBe(200);
    expect((await currentSession(auth, passwordUser.cookie))?.session.activeOrganizationId).toBe(secondOrgId);
  });
});
