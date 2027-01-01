import { exports } from "cloudflare:workers";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, McpServer } from "@modelcontextprotocol/server";
import authMigration from "../migrations/0001_auth.sql?raw";
import ssoMigration from "../migrations/0002_sso_provider.sql?raw";
import tenantDatabaseMigration from "../migrations/0003_tenant_database_registry.sql?raw";
import { getAuth } from "../src/auth";
import { configuredGoogleCredentials } from "../src/google-credentials";
import { registerSalesTools, salesReportText } from "../src/sales";
import { hasToolScopePolicy } from "../src/tool-scopes";

type Fixture = { userId: string; organizationIds: string[] };
type RpcResult = {
  result?: {
    isError?: boolean;
    content?: Array<{ text?: string }>;
    structuredContent?: Record<string, unknown>;
  };
};

const fixtures: Fixture[] = [];

function getWorker() {
  const worker = exports.default;
  if (!worker) throw new Error("The test Worker default export is unavailable.");
  return worker;
}

beforeAll(async () => {
  await env.AUTH_DB.exec(authMigration);
  await env.AUTH_DB.exec(ssoMigration);
  await env.AUTH_DB.exec(tenantDatabaseMigration);
});

afterEach(async () => {
  for (const fixture of fixtures.splice(0)) {
    for (const organizationId of fixture.organizationIds) {
      await env.AUTH_DB.prepare("DELETE FROM organization WHERE id = ?1").bind(organizationId).run();
    }
    await env.AUTH_DB.prepare('DELETE FROM "user" WHERE id = ?1').bind(fixture.userId).run();
  }
});

async function callWorker(path: string, authorization?: string) {
  const headers = new Headers({ Accept: "application/json" });
  if (authorization) headers.set("Authorization", authorization);
  return getWorker().fetch(new Request(`https://learn-mcp-step-08.example${path}`, { headers }));
}

async function createFixture(roles: Array<"member" | "admin"> = ["member"]): Promise<Fixture> {
  const userId = crypto.randomUUID();
  const email = `auth-test-${userId}@example.test`;
  const now = new Date().toISOString();
  await env.AUTH_DB.prepare(
    'INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?1, ?2, ?3, 0, ?4, ?4)',
  ).bind(userId, "OAuth security test", email, now).run();

  const organizationIds: string[] = [];
  for (const [index, role] of roles.entries()) {
    const organizationId = crypto.randomUUID();
    organizationIds.push(organizationId);
    await env.AUTH_DB.prepare(
      "INSERT INTO organization (id, name, slug, createdAt) VALUES (?1, ?2, ?3, ?4)",
    ).bind(organizationId, `Test company ${index}`, `test-${organizationId}`, now).run();
    await env.AUTH_DB.prepare(
      "INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?1, ?2, ?3, ?4, ?5)",
    ).bind(crypto.randomUUID(), organizationId, userId, role, now).run();
  }

  const fixture = { userId, organizationIds };
  fixtures.push(fixture);
  return fixture;
}

async function mintAccessToken(
  userId: string,
  organizationId: string,
  options: { audience?: string; issuer?: string; scopes?: string; authorizedParty?: string | null; expiresAt?: number } = {},
): Promise<string> {
  const auth = await getAuth();
  const context = await auth.$context;
  if (!context.baseURL) throw new Error("Better Auth did not resolve its base URL in the test Worker.");
  const payload: Record<string, unknown> = {
    iss: options.issuer ?? context.baseURL,
    aud: options.audience ?? new URL("/mcp", env.BETTER_AUTH_URL).href,
    sub: userId,
    orgId: organizationId,
    scope: options.scopes ?? "stockroom.read stockroom.write stockroom.admin",
    exp: options.expiresAt ?? Math.floor(Date.now() / 1_000) + 300,
  };
  if (options.authorizedParty !== null) payload.azp = options.authorizedParty ?? "https://test-client.example/metadata";
  const signed = await auth.api.signJWT({ body: { payload } });
  return signed.token;
}

async function callMcp(token: string | undefined, method: string, params: Record<string, unknown> = {}) {
  const headers = new Headers({
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": "2026-07-28",
    "Mcp-Method": method,
  });
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (typeof params.name === "string") headers.set("Mcp-Name", params.name);
  const request = new Request("https://learn-mcp-step-08.example/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: crypto.randomUUID(),
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
  return getWorker().fetch(request);
}

async function callTool(token: string, name: string, arguments_: Record<string, unknown>) {
  const first = await callMcp(token, "tools/call", { name, arguments: arguments_ });
  const result = await first.clone().json() as { result?: { structuredContent?: { status?: string; confirmationToken?: string } } };
  const confirmationToken = result.result?.structuredContent?.confirmationToken;
  if (result.result?.structuredContent?.status !== "confirmation_required" || !confirmationToken) return first;
  const word = ({ invite_member: "INVITE", remove_member: "REMOVE", create_customer: "CREATE",
    create_product: "CREATE", create_order: "CREATE", update_company_settings: "UPDATE",
    update_company_playbook: "UPDATE", bulk_import_orders: "IMPORT" } as Record<string, string>)[name];
  if (!word) return first;
  return callMcp(token, "tools/call", { name, arguments: { ...arguments_, __approvalToken: confirmationToken, __approvalWord: word } });
}

async function expectUnauthorized(token: string) {
  const response = await callMcp(token, "tools/list");
  expect(response.status).toBe(401);
  expect(response.headers.get("WWW-Authenticate")).toContain("oauth-protected-resource");
}

it("returns OAuth protected-resource discovery for the MCP endpoint", async () => {
  const response = await callWorker("/.well-known/oauth-protected-resource/mcp");
  expect(response.status).toBe(200);
  const metadata = await response.json() as { resource?: string; authorization_servers?: string[] };
  expect(metadata.resource).toContain("/mcp");
  expect(metadata.authorization_servers?.length).toBeGreaterThan(0);
});

it("challenges an unauthenticated MCP request with discovery information", async () => {
  const response = await getWorker().fetch(new Request("https://learn-mcp-step-08.example/mcp", {
    method: "POST",
    headers: {
      Origin: "https://claude.ai",
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  }));
  expect(response.status).toBe(401);
  expect(response.headers.get("WWW-Authenticate")).toContain("oauth-protected-resource");
  expect(response.headers.get("Access-Control-Allow-Origin")).toBe("https://claude.ai");
  expect(response.headers.get("Access-Control-Expose-Headers")).toContain("WWW-Authenticate");
});

it("allows CORS preflight only for the supported browser clients", async () => {
  const allowed = await getWorker().fetch(new Request("https://learn-mcp-step-08.example/mcp", {
    method: "OPTIONS",
    headers: {
      Origin: "https://chatgpt.com",
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "authorization,content-type,mcp-protocol-version",
    },
  }));
  expect(allowed.status).toBe(204);
  expect(allowed.headers.get("Access-Control-Allow-Origin")).toBe("https://chatgpt.com");
  expect(allowed.headers.get("Access-Control-Allow-Methods")).toBe("POST, OPTIONS");
  expect(allowed.headers.get("Vary")).toContain("Origin");

  const denied = await getWorker().fetch(new Request("https://learn-mcp-step-08.example/mcp", {
    method: "OPTIONS",
    headers: {
      Origin: "https://attacker.example",
      "Access-Control-Request-Method": "POST",
    },
  }));
  expect(denied.status).toBe(403);
  expect(denied.headers.get("Access-Control-Allow-Origin")).toBeNull();
});

it("rejects a malformed bearer token", async () => {
  const response = await callWorker("/mcp", "Bearer not-a-valid-token");
  expect(response.status).toBe(401);
  expect(response.headers.get("WWW-Authenticate")).toContain("oauth-protected-resource");
});

it("creates a company on signup and displays its ID after standalone sign-in", async () => {
  const unrelated = await createFixture();
  const origin = new URL(env.BETTER_AUTH_URL).origin;
  const email = `local-auth-${crypto.randomUUID()}@example.test`;
  const credentials = { email, password: "Test-only password 6789", callbackURL: origin + "/select-company" };
  const post = (path: string, body: Record<string, unknown>) => getWorker().fetch(new Request(origin + path, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
  const signup = await post("/api/auth/sign-up/email", { ...credentials, name: "Local test learner" });
  expect(signup.status).toBe(200);
  const { user } = await signup.json() as { user: { id: string } };
  const company = await env.AUTH_DB.prepare("SELECT organizationId AS id FROM member WHERE userId = ?1")
    .bind(user.id).first<{ id: string }>();
  fixtures.push({ userId: user.id, organizationIds: company ? [company.id] : [] });
  expect(company?.id).toBeTruthy();

  const signin = await post("/api/auth/sign-in/email", credentials);
  expect(signin.status).toBe(200);
  const cookie = signin.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  const page = await getWorker().fetch(new Request(origin + "/select-company", { headers: { Cookie: cookie } }));
  expect(page.status).toBe(200);
  const html = await page.text();
  // Why: The new role chooser must show only memberships earned by this signed-in email.
  // Kyun: Naya role chooser sirf is signed-in email ki asli memberships dikhaye.
  // Does: Checks the email, admin role button, and unavailable member role in the rendered page.
  // Kya karta hai: Rendered page mein email, admin button, aur unavailable member role check karta hai.
  // If removed: A page regression could make role selection misleading without breaking OAuth tests.
  // Agar hata dein: Page regression role selection ko ghalat dikha sakti hai bina OAuth test fail kiye.
  expect(html).toContain(email);
  expect(html).toContain('data-role="admin"');
  expect(html).toContain('data-role="member"');
  expect(html).toContain("Your companies");
  expect(html).toContain(company?.id);
  expect(html).not.toContain(unrelated.organizationIds[0]);
  expect((await getWorker().fetch(new Request(origin + "/select-company"))).status).toBe(401);

  const query = "?client_id=stockroom-test&state=test-only";
  const picker = await getWorker().fetch(new Request(origin + "/select-company" + query, { headers: { Cookie: cookie } }));
  expect(picker.status).toBe(200);
  const pickerHtml = await picker.text();
  expect(pickerHtml).toContain("Choose a company");
  expect(pickerHtml).toContain("client_id=stockroom-test&amp;state=test-only");
  expect(pickerHtml).toContain(company?.id);
  expect(pickerHtml).not.toContain(unrelated.organizationIds[0]);
  const consent = await getWorker().fetch(new Request(origin + "/consent" + query));
  expect(consent.status).toBe(200);
  expect(await consent.text()).toContain("client_id=stockroom-test&amp;state=test-only");
  expect((await getWorker().fetch(new Request(origin + "/consent"))).status).toBe(400);
});

// Why: A visible Google button needs a real OAuth redirect without putting the client secret in HTML.
// Kyun: Visible Google button ko asli OAuth redirect chahiye aur client secret HTML mein nahi jana chahiye.
// Does: Starts social sign-in with test-only credentials and verifies the destination and secret boundary.
// Kya karta hai: Test credentials se social sign-in start karke destination aur secret boundary verify karta hai.
// If removed: Google login could silently break while password login tests still pass.
// Agar hata dein: Password login tests pass hon magar Google login chupke se toot sakta hai.
it("removes one pair of literal quotes pasted into Google OAuth secrets", () => {
  expect(configuredGoogleCredentials('"client.apps.googleusercontent.com"', '"google-secret"'))
    .toEqual({ clientId: "client.apps.googleusercontent.com", clientSecret: "google-secret" });
  expect(configuredGoogleCredentials("replace-with-client", "replace-with-secret")).toBeNull();
});

it("starts Google sign-in without exposing its client secret", async () => {
  const origin = new URL(env.BETTER_AUTH_URL).origin;
  const response = await getWorker().fetch(new Request(origin + "/api/auth/sign-in/social", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ provider: "google", callbackURL: origin + "/select-company", additionalParams: { login_hint: "person@example.test" } }),
  }));
  expect(response.status).toBe(200);
  const result = await response.json() as { url?: string };
  expect(new URL(result.url!).hostname).toBe("accounts.google.com");
  expect(result.url).not.toContain("test-google-client-secret");
});

it("rejects an expired signed access token", async () => {
  const fixture = await createFixture();
  const token = await mintAccessToken(fixture.userId, fixture.organizationIds[0]!, {
    expiresAt: Math.floor(Date.now() / 1_000) - 60,
  });
  await expectUnauthorized(token);
});

it("rejects a token with an invalid signature", async () => {
  const fixture = await createFixture();
  const validToken = await mintAccessToken(fixture.userId, fixture.organizationIds[0]!);
  const [header, payload, signature] = validToken.split(".");
  const changedSignature = `${signature?.startsWith("A") ? "B" : "A"}${signature?.slice(1) ?? ""}`;
  await expectUnauthorized(`${header}.${payload}.${changedSignature}`);
});

it("rejects a correctly signed token for a different audience", async () => {
  const fixture = await createFixture();
  const token = await mintAccessToken(fixture.userId, fixture.organizationIds[0]!, {
    audience: "https://different-resource.example/mcp",
  });
  await expectUnauthorized(token);
});

it("rejects a correctly signed token from a different issuer", async () => {
  const fixture = await createFixture();
  const token = await mintAccessToken(fixture.userId, fixture.organizationIds[0]!, {
    issuer: "https://wrong-issuer.example",
  });
  await expectUnauthorized(token);
});

it("returns an insufficient-scope 403 before running a write tool", async () => {
  const fixture = await createFixture();
  const token = await mintAccessToken(fixture.userId, fixture.organizationIds[0]!, { scopes: "stockroom.read" });
  expect((await callTool(token, "get_my_company", {})).status).toBe(200);
  const response = await callTool(token, "create_customer", { name: "Never created" });
  expect(response.status).toBe(403);
  expect(response.headers.get("WWW-Authenticate")).toContain('error="insufficient_scope"');
  expect(response.headers.get("WWW-Authenticate")).toContain('scope="stockroom.write"');
  expect(await response.text()).toContain("stockroom.write scope required");
});

it("has a scope policy for every tool advertised by the authenticated server", async () => {
  const fixture = await createFixture(["admin"]);
  const token = await mintAccessToken(fixture.userId, fixture.organizationIds[0]!);
  const response = await callMcp(token, "tools/list");
  expect(response.status).toBe(200);
  const body = await response.json() as { result?: { tools?: Array<{ name: string }> } };
  const names = body.result?.tools?.map((tool) => tool.name) ?? [];
  expect(names.length).toBeGreaterThan(0);
  expect(names.filter((name) => !hasToolScopePolicy(name))).toEqual([]);
});

it("rejects malformed input or requires confirmation for every advertised tool", { timeout: 180_000 }, async () => {
  const fixture = await createFixture(["admin"]);
  const token = await mintAccessToken(fixture.userId, fixture.organizationIds[0]!);
  const listed = await callMcp(token, "tools/list");
  expect(listed.status).toBe(200);
  const body = await listed.json() as { result?: { tools?: Array<{
    name: string;
    inputSchema?: { required?: string[]; properties?: Record<string, { type?: string }> };
  }> } };
  const tools = body.result?.tools ?? [];
  expect(tools.length).toBeGreaterThan(0);

  for (const tool of tools) {
    const required = tool.inputSchema?.required?.[0];
    // Required values are given the wrong JSON type. For no-argument tools, a
    // large unknown field must be rejected by their strict object schema.
    const malformed = required
      ? { [required]: { unexpected: "wrong-type" } }
      : { __malformedProbe: "x".repeat(100_000) };
    const response = await callMcp(token, "tools/call", { name: tool.name, arguments: malformed });
    expect(response.status, `${tool.name} returned an HTTP error instead of an MCP tool result`).toBe(200);
    const payload = await response.json() as RpcResult & { error?: unknown };
    const status = payload.result?.structuredContent?.status;
    expect(payload.error !== undefined || payload.result?.isError === true || status === "confirmation_required",
      `${tool.name} did not reject malformed input: ${JSON.stringify(payload)}`).toBe(true);
    expect(JSON.stringify(payload), `${tool.name} leaked the oversized probe`).not.toContain("x".repeat(128));
  }
});

it("fails closed when a tool has no scope policy", async () => {
  const fixture = await createFixture();
  const token = await mintAccessToken(fixture.userId, fixture.organizationIds[0]!);
  const response = await callTool(token, "future_unreviewed_tool", {});
  expect(response.status).toBe(403);
  expect(await response.text()).toContain("tool has no scope policy");
});

it("rejects a correctly signed token without azp", async () => {
  const fixture = await createFixture();
  const token = await mintAccessToken(fixture.userId, fixture.organizationIds[0]!, { authorizedParty: null });
  await expectUnauthorized(token);
});

it("rejects the next request after D1 membership is removed", async () => {
  const fixture = await createFixture();
  const organizationId = fixture.organizationIds[0]!;
  const token = await mintAccessToken(fixture.userId, organizationId);
  expect((await callMcp(token, "tools/list")).status).toBe(200);

  await env.AUTH_DB.prepare("DELETE FROM member WHERE userId = ?1 AND organizationId = ?2")
    .bind(fixture.userId, organizationId).run();
  expect((await callMcp(token, "tools/list")).status).toBe(403);
});

// Why: Claude checks server/discover immediately after OAuth token exchange.
// Does: Exercises that exact authenticated handshake through the Worker.
// If removed: A 500 at connection time can go unnoticed while tools/list tests pass.
// Kyun: Claude OAuth token ke foran baad server/discover check karta hai.
// Kya karta hai: Isi authenticated handshake ko Worker ke zariye test karta hai.
// Agar hata dein: tools/list pass hone ke bawajood connection ka 500 error chhup sakta hai.
it("answers authenticated server discovery after OAuth", async () => {
  const fixture = await createFixture();
  const token = await mintAccessToken(fixture.userId, fixture.organizationIds[0]!);
  const response = await callMcp(token, "server/discover");
  expect(response.status, await response.clone().text()).toBe(200);
  const payload = await response.json() as { result?: { supportedVersions?: string[] } };
  expect(payload.result?.supportedVersions).toContain("2026-07-28");
});

it("uses the current D1 role after a member is downgraded", async () => {
  const fixture = await createFixture(["admin"]);
  const organizationId = fixture.organizationIds[0]!;
  const token = await mintAccessToken(fixture.userId, organizationId);
  const beforeDowngrade = await callTool(token, "list_company_members", {});
  expect(beforeDowngrade.status).toBe(200);
  expect((await beforeDowngrade.json() as RpcResult).result?.isError).not.toBe(true);

  await env.AUTH_DB.prepare("UPDATE member SET role = 'member' WHERE userId = ?1 AND organizationId = ?2")
    .bind(fixture.userId, organizationId).run();
  const afterDowngrade = await callTool(token, "list_company_members", {});
  expect(afterDowngrade.status).toBe(403);
  expect(await afterDowngrade.text()).toContain("current company admin role required");
});

it("rejects company and user IDs supplied as tool arguments", { timeout: 180_000 }, async () => {
  const fixture = await createFixture(["admin", "member"]);
  const token = await mintAccessToken(fixture.userId, fixture.organizationIds[0]!);
  for (const name of ["get_my_company", "list_my_companies", "get_company_settings", "list_company_members", "invite_member", "remove_member", "describe_schema", "create_order"]) {
    for (const field of ["orgId", "org_id", "userId", "user_id"]) {
      const response = await callTool(token, name, { [field]: fixture.organizationIds[1] });
      expect(response.status).toBe(200);
      const { result } = await response.json() as RpcResult;
      expect(result?.isError, `${name} accepted ${field}`).toBe(true);
    }
  }
});

it("lists memberships without switching the token's company", async () => {
  const fixture = await createFixture(["admin", "member"]);
  const token = await mintAccessToken(fixture.userId, fixture.organizationIds[0]!);
  const response = await callTool(token, "list_my_companies", {});
  const output = (await response.json() as RpcResult).result?.structuredContent as {
    companies: Array<{ current: boolean }>;
    instruction: string;
  };
  expect(output.companies).toHaveLength(2);
  expect(output.companies.filter((company) => company.current)).toHaveLength(1);
  expect(output.instruction).toContain("reconnect");
  const selected = await callTool(token, "get_my_company", {});
  expect((await selected.json() as RpcResult).result?.structuredContent?.role).toBe("admin");
});

it("denies member administration and applies removal on the next call", async () => {
  const admin = await createFixture(["admin"]);
  const target = await createFixture();
  const orgId = admin.organizationIds[0]!;
  const adminToken = await mintAccessToken(admin.userId, orgId);
  const targetToken = await mintAccessToken(target.userId, orgId);
  const targetEmail = (await env.AUTH_DB.prepare('SELECT email FROM "user" WHERE id = ?1').bind(target.userId).first<{ email: string }>())!.email;
  const memberToken = await mintAccessToken(target.userId, target.organizationIds[0]!);
  for (const [name, args] of [
    ["update_company_settings", { currency: "USD", fiscalYearStart: 1, salesThreshold: 100 }],
    ["invite_member", { email: "someone@example.test", role: "member" }],
    ["remove_member", { memberEmail: targetEmail }],
  ] as const) {
    const response = await callTool(memberToken, name, args);
    expect(response.status, name).toBe(403);
    expect(await response.text()).toContain("current company admin role required");
  }

  const invite = await callTool(adminToken, "invite_member", { email: targetEmail, role: "member" });
  const invitation = (await invite.json() as RpcResult).result;
  expect(invitation?.isError).not.toBe(true);
  const invitationId = invitation?.structuredContent?.invitationId;
  expect(typeof invitationId).toBe("string");
  const stored = await env.AUTH_DB.prepare("SELECT organizationId, status FROM invitation WHERE id = ?1").bind(invitationId).first<{ organizationId: string; status: string }>();
  expect(stored).toMatchObject({ organizationId: orgId, status: "pending" });

  await env.AUTH_DB.prepare("INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?1, ?2, ?3, 'member', ?4)")
    .bind(crypto.randomUUID(), orgId, target.userId, new Date().toISOString()).run();
  expect((await callMcp(targetToken, "tools/list")).status).toBe(200);
  const removed = await callTool(adminToken, "remove_member", { memberEmail: targetEmail });
  expect((await removed.json() as RpcResult).result?.structuredContent?.removed).toBe(true);
  expect((await callMcp(targetToken, "tools/list")).status).toBe(403);
});

it("does not show an invitation acceptance form to an unverified email", async () => {
  const admin = await createFixture(["admin"]);
  const target = await createFixture();
  const targetEmail = (await env.AUTH_DB.prepare('SELECT email FROM "user" WHERE id = ?1').bind(target.userId).first<{ email: string }>())!.email;
  const invitation = await callTool(await mintAccessToken(admin.userId, admin.organizationIds[0]!), "invite_member", { email: targetEmail, role: "member" });
  const id = (await invitation.json() as RpcResult).result?.structuredContent?.invitationId;
  const unsigned = await getWorker().fetch(new Request(new URL(`/accept-invitation?id=${id}`, env.BETTER_AUTH_URL)));
  expect(unsigned.status).toBe(401);
  expect(await unsigned.text()).toContain("Sign in required");
});

it("accepts an invitation only with a signed-in verified matching email", async () => {
  const admin = await createFixture(["admin"]);
  const email = `invite-${crypto.randomUUID()}@example.test`;
  const origin = new URL(env.BETTER_AUTH_URL).origin;
  const credentials = { email, password: "Test-only password 6789", callbackURL: origin + "/select-company" };
  const post = (path: string, body: Record<string, unknown>) => getWorker().fetch(new Request(origin + path, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body),
  }));
  const signup = await post("/api/auth/sign-up/email", { ...credentials, name: "Invited user" });
  expect(signup.status).toBe(200);
  const userId = (await signup.json() as { user: { id: string } }).user.id;
  const personal = await env.AUTH_DB.prepare("SELECT organizationId AS id FROM member WHERE userId = ?1").bind(userId).first<{ id: string }>();
  fixtures.push({ userId, organizationIds: personal ? [personal.id] : [] });
  const invitation = await callTool(await mintAccessToken(admin.userId, admin.organizationIds[0]!), "invite_member", { email, role: "member" });
  const id = (await invitation.json() as RpcResult).result?.structuredContent?.invitationId;
  const url = new URL(`/accept-invitation?id=${id}`, origin);
  const firstSignIn = await post("/api/auth/sign-in/email", credentials);
  const firstCookie = firstSignIn.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  const unverified = await getWorker().fetch(new Request(url, { headers: { Cookie: firstCookie } }));
  expect(unverified.status).toBe(403);
  await env.AUTH_DB.prepare('UPDATE "user" SET emailVerified = 1 WHERE id = ?1').bind(userId).run();
  const secondSignIn = await post("/api/auth/sign-in/email", credentials);
  const cookie = secondSignIn.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  const page = await getWorker().fetch(new Request(url, { headers: { Cookie: cookie } }));
  expect(page.status).toBe(200);
  const accepted = await getWorker().fetch(new Request(url, { method: "POST", headers: { Cookie: cookie, Origin: origin } }));
  expect(accepted.status).toBe(200);
  const membership = await env.AUTH_DB.prepare("SELECT role FROM member WHERE organizationId = ?1 AND userId = ?2")
    .bind(admin.organizationIds[0], userId).first<{ role: string }>();
  expect(membership?.role).toBe("member");
});

const salesCalls = [
  { name: "describe_schema", arguments: {} },
  { name: "answer_business_question", arguments: { question: "monthly_revenue", start: "2026-01-01", end: "2027-01-01" } },
  { name: "compare_designs", arguments: {} },
];

it("includes the report value and unit in text-only clients", () => {
  const text = salesReportText({
    question: "monthly_revenue",
    unit: "USD",
    rows: [{ id: "2026-01", label: "2026-01", value: "51.50" }],
  });
  expect(text).toContain("| Value (USD) |");
  expect(text).toContain("| 2026-01 | 2026-01 | 51.50 |");
});

it("blocks unauthenticated calls to every sales tool", async () => {
  for (const params of salesCalls) {
    expect((await callMcp(undefined, "tools/call", params)).status).toBe(401);
  }
});

it("returns only a sanitized message when the sales connection fails", async () => {
  const server = new McpServer({ name: "sales-error-test", version: "1.0.0" });
  registerSalesTools(server,
    { orgId: "error-test-company", userId: "error-test-user", role: "member", tier: "shared", requestId: "error-test" },
    "postgres://test:test@127.0.0.1:1/test",
    { envDb: env.AUTH_DB, orderIntegrityKeyring: {
      activeKeyVersion: "test-v1", keys: { "test-v1": "3131313131313131313131313131313131313131313131313131313131313131" },
    }, getActiveMembership: async () => true });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "sales-error-client", version: "1.0.0" });
  try {
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    const result = await client.callTool({ name: "compare_designs", arguments: {} });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: "text", text: "Sales data is temporarily unavailable. Retry in a moment or contact the operator." }]);
  } finally {
    await client.close().catch(() => {});
    await server.close().catch(() => {});
  }
});

it("blocks all sales tools after the signed-in member is removed", async () => {
  const fixture = await createFixture();
  const organizationId = fixture.organizationIds[0]!;
  const token = await mintAccessToken(fixture.userId, organizationId);
  expect((await callMcp(token, "tools/call", salesCalls[0])).status).toBe(200);

  await env.AUTH_DB.prepare("DELETE FROM member WHERE userId = ?1 AND organizationId = ?2")
    .bind(fixture.userId, organizationId).run();
  for (const params of salesCalls) {
    expect((await callMcp(token, "tools/call", params)).status).toBe(403);
  }
});
