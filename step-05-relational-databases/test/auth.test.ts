import { exports } from "cloudflare:workers";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, expect, it } from "vitest";
import authMigration from "../migrations/0001_auth.sql?raw";
import { auth } from "../src/auth";
import { salesReportText } from "../src/sales";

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
  return getWorker().fetch(new Request(`https://learn-mcp-step-05.example${path}`, { headers }));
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
  options: { audience?: string; authorizedParty?: string | null; expiresAt?: number } = {},
): Promise<string> {
  const context = await auth.$context;
  if (!context.baseURL) throw new Error("Better Auth did not resolve its base URL in the test Worker.");
  const payload: Record<string, unknown> = {
    iss: context.baseURL,
    aud: options.audience ?? new URL("/mcp", env.BETTER_AUTH_URL).href,
    sub: userId,
    orgId: organizationId,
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
  const request = new Request("https://learn-mcp-step-05.example/mcp", {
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
  return callMcp(token, "tools/call", { name, arguments: arguments_ });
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
  const response = await getWorker().fetch(new Request("https://learn-mcp-step-05.example/mcp", {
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
  const allowed = await getWorker().fetch(new Request("https://learn-mcp-step-05.example/mcp", {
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

  const denied = await getWorker().fetch(new Request("https://learn-mcp-step-05.example/mcp", {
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
  expect(afterDowngrade.status).toBe(200);
  const result = (await afterDowngrade.json() as RpcResult).result;
  expect(result?.isError).toBe(true);
  expect(result?.content?.[0]?.text).toContain("403 Forbidden");
});

const salesCalls = [
  { name: "describe_schema", arguments: {} },
  { name: "answer_business_question", arguments: { question: "monthly_revenue", start: "2026-01-01", end: "2027-01-01" } },
  { name: "compare_designs", arguments: {} },
];

it("explains the full schema in the MCP text response alone", async () => {
  const fixture = await createFixture();
  const token = await mintAccessToken(fixture.userId, fixture.organizationIds[0]!);
  const response = await callTool(token, "describe_schema", {});
  expect(response.status).toBe(200);
  const { result } = await response.json() as RpcResult;
  const text = result?.content?.[0]?.text;
  for (const table of ["customers", "categories", "products", "orders", "order_items"]) {
    expect(text).toContain(`\n${table}: org_id,`);
  }
  expect(text).toContain("Primary key: (org_id, order_id)");
  expect(text).toContain("References: orders (org_id, order_id); products (org_id, product_id)");
  expect(result?.structuredContent?.tables).toHaveLength(5);
});

it("includes the report value and unit in text-only clients", () => {
  expect(salesReportText({
    question: "monthly_revenue",
    unit: "USD",
    rows: [{ id: "2026-01", label: "2026-01", value: "51.50" }],
  })).toContain("2026-01: 51.50 USD");
});

it("blocks unauthenticated calls to every sales tool", async () => {
  for (const params of salesCalls) {
    expect((await callMcp(undefined, "tools/call", params)).status).toBe(401);
  }
});

it("returns only a sanitized message when the sales connection fails", async () => {
  const fixture = await createFixture();
  const token = await mintAccessToken(fixture.userId, fixture.organizationIds[0]!);
  const response = await callTool(token, "compare_designs", {});
  expect(response.status).toBe(200);
  const { result } = await response.json() as RpcResult;
  expect(result?.isError).toBe(true);
  expect(result?.content).toEqual([{ type: "text", text: "Sales data is temporarily unavailable. Retry in a moment or contact the operator." }]);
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
