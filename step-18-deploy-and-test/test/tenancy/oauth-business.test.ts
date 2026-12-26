import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import { applySsoMigrations } from "../sso/apply-migrations";
import { addTestOAuthClient, testRedirectUri } from "./oauth-client-fixture";
import { getAuth } from "../../src/auth";
import { fetchWorker } from "../worker-fetch";

const companyIds = ["test-company-a", "test-company-b"] as const;

function cookieHeader(response: Response): string {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  return (headers.getSetCookie?.() ?? [headers.get("set-cookie") ?? ""])
    .map((entry) => entry.split(";", 1)[0])
    .filter(Boolean)
    .join("; ");
}

function pkceChallenge(verifier: string): Promise<string> {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)).then((digest) =>
    btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/gu, ""));
}

beforeAll(async () => applySsoMigrations(env.AUTH_DB));

it("issues two company-bound OAuth tokens and returns only each company's sales data", async () => {
  const auth = await getAuth();
  const baseURL = env.BETTER_AUTH_URL;
  const origin = new URL(baseURL).origin;
  const email = `two-company-oauth-${crypto.randomUUID()}@example.test`;
  const signup = await auth.handler(new Request(`${origin}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Two-company OAuth test", email, password: "Synthetic password 6789", callbackURL: origin }),
  }));
  expect(signup.status).toBe(200);
  const cookie = cookieHeader(signup);
  const signupBody = await signup.json() as { user: { id: string } };
  const userId = signupBody.user.id;
  const now = new Date().toISOString();
  try {
    for (const organizationId of companyIds) {
      await env.AUTH_DB.prepare("INSERT OR IGNORE INTO organization (id, name, slug, createdAt) VALUES (?1, ?2, ?3, ?4)")
        .bind(organizationId, organizationId, organizationId, now).run();
      await env.AUTH_DB.prepare("INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?1, ?2, ?3, 'member', ?4)")
        .bind(crypto.randomUUID(), organizationId, userId, now).run();
    }

    const clientId = await addTestOAuthClient(env.AUTH_DB, "Two-company isolation test", new URL("/mcp", origin).href);
    const verifier = "two-company-synthetic-pkce-verifier-123456789";
    const challenge = await pkceChallenge(verifier);

    const accessTokens: string[] = [];
    for (const [index, organizationId] of companyIds.entries()) {
      const query = new URLSearchParams({ response_type: "code", client_id: clientId,
        redirect_uri: testRedirectUri, scope: "openid profile email offline_access stockroom.read stockroom.write stockroom.admin",
        state: `two-company-${index}`, code_challenge: challenge, code_challenge_method: "S256",
        resource: new URL("/mcp", baseURL).href });
      const authorize = await auth.handler(new Request(`${origin}/api/auth/oauth2/authorize?${query}`, { headers: { Cookie: cookie } }));
      expect(authorize.status).toBe(302);
      const selectionLocation = authorize.headers.get("location");
      expect(selectionLocation).toContain("/select-company");
      if (!selectionLocation) throw new Error("Authorization did not reach the company picker.");

      const selected = await auth.handler(new Request(`${origin}/api/auth/organization/set-active`, {
        method: "POST", headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId }),
      }));
      expect(selected.status).toBe(200);
      const continued = await auth.handler(new Request(`${origin}/api/auth/oauth2/continue`, {
        method: "POST", headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ postLogin: true, oauth_query: new URL(selectionLocation, origin).search.slice(1) }),
      }));
      expect(continued.status).toBe(200);
      const continuedBody = await continued.json() as { url: string };
      expect(continuedBody.url).toContain("/consent");

      const consent = await auth.handler(new Request(`${origin}/api/auth/oauth2/consent`, {
        method: "POST", headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ accept: true, oauth_query: new URL(continuedBody.url, origin).search.slice(1) }),
      }));
      expect(consent.status).toBe(200);
      const consentBody = await consent.json() as { url: string };
      const code = new URL(consentBody.url, origin).searchParams.get("code");
      expect(code).toBeTruthy();

      const token = await auth.handler(new Request(`${origin}/api/auth/oauth2/token`, {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "authorization_code", code: code ?? "", client_id: clientId,
          redirect_uri: testRedirectUri, code_verifier: verifier }),
      }));
      expect(token.status).toBe(200);
      const tokenBody = await token.json() as { access_token: string };
      expect(tokenBody.access_token).toBeTruthy();
      accessTokens.push(tokenBody.access_token);
    }

    const rowsFor = async (token: string) => {
      const request = new Request(new URL("/mcp", baseURL), {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, host: new URL(baseURL).host, "Content-Type": "application/json", Accept: "application/json, text/event-stream",
          "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/call", "Mcp-Name": "list_orders" },
        body: JSON.stringify({ jsonrpc: "2.0", id: crypto.randomUUID(), method: "tools/call", params: {
          name: "list_orders", arguments: { start: "2026-01-01", end: "2026-02-01", customerId: "tenant-b-only-customer" },
          _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} },
        } }),
      });
      // Why: Tenant isolation must be checked through the real Worker request path.
      // Kyun: Tenant isolation ko real Worker request path se check karna zaroori hai.
      // Does: Supplies the Cloudflare context while fetching each company's orders.
      // Kya karta hai: Har company ke orders lete waqt Cloudflare context deta hai.
      // If removed: The test cannot reach the Worker with its required Workflow export.
      // Agar hata dein: Test required Workflow export ke baghair Worker tak nahi pohanchta.
      const response = await fetchWorker(request);
      expect(response.status, await response.clone().text()).toBe(200);
      const payload = await response.json() as { result?: { structuredContent?: { rows?: Array<{ orderId: string }> } } };
      return payload.result?.structuredContent?.rows ?? [];
    };

    const [companyARows, companyBRows] = await Promise.all(accessTokens.map(rowsFor));
    expect(companyARows.some(({ orderId }) => orderId === "tenant-b-only-order")).toBe(false);
    expect(companyBRows).toContainEqual(expect.objectContaining({ orderId: "tenant-b-only-order" }));
  } finally {
    await env.AUTH_DB.prepare('DELETE FROM "user" WHERE id = ?1').bind(userId).run();
  }
});
