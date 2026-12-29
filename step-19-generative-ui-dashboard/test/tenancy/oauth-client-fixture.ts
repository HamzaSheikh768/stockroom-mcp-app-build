import { expect } from "vitest";
import type { getAuth } from "../../src/auth";

export const testRedirectUri = "http://127.0.0.1:5000/callback";

export async function addTestOAuthClient(database: D1Database, name: string, resourceUrl: string): Promise<string> {
  const clientId = `tenant-test-${crypto.randomUUID()}`;
  await database.batch([
    database.prepare(`INSERT INTO oauthClient (
      id, clientId, name, redirectUris, tokenEndpointAuthMethod, applicationType, grantTypes, responseTypes, requirePKCE
    ) VALUES (?1, ?2, ?3, ?4, 'none', 'native', ?5, ?6, 1)`)
      .bind(crypto.randomUUID(), clientId, name, JSON.stringify([testRedirectUri]),
        JSON.stringify(["authorization_code", "refresh_token"]), JSON.stringify(["code"])),
    database.prepare(`INSERT INTO oauthResource (id, identifier, name) VALUES (?1, ?2, 'Stockroom MCP')
      ON CONFLICT (identifier) DO NOTHING`).bind(crypto.randomUUID(), resourceUrl),
    database.prepare(`INSERT INTO oauthClientResource (id, clientId, resourceId)
      SELECT ?1, ?2, identifier FROM oauthResource WHERE identifier = ?3`)
      .bind(crypto.randomUUID(), clientId, resourceUrl),
  ]);
  return clientId;
}

export async function issueTestMcpToken(
  auth: Awaited<ReturnType<typeof getAuth>>, database: D1Database, origin: string,
  cookie: string, organizationId: string, scope = "openid profile email offline_access stockroom.read stockroom.write stockroom.admin",
): Promise<string> {
  const mcpResource = new URL("/mcp", origin).href;
  const active = await auth.handler(new Request(`${origin}/api/auth/organization/set-active`, {
    method: "POST", headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ organizationId }),
  }));
  expect(active.status).toBe(200);

  const clientId = await addTestOAuthClient(database, "Stockroom MCP test", mcpResource);
  const verifier = "tenant-boundary-pkce-verifier-123456789012345678901";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/gu, "");
  const query = new URLSearchParams({ response_type: "code", client_id: clientId,
    redirect_uri: testRedirectUri, scope,
    state: "tenant-boundary-oauth-state", code_challenge: challenge, code_challenge_method: "S256", resource: mcpResource });
  const authorize = await auth.handler(new Request(`${origin}/api/auth/oauth2/authorize?${query}`, { headers: { Cookie: cookie } }));
  expect(authorize.status).toBe(302);
  const selection = authorize.headers.get("location");
  if (!selection) throw new Error("OAuth authorization did not provide its continuation URL.");

  const continued = await auth.handler(new Request(`${origin}/api/auth/oauth2/continue`, {
    method: "POST", headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ postLogin: true, oauth_query: new URL(selection, origin).search.slice(1) }),
  }));
  expect(continued.status).toBe(200);
  const continuation = await continued.json() as { url: string };
  const consent = await auth.handler(new Request(`${origin}/api/auth/oauth2/consent`, {
    method: "POST", headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ accept: true, oauth_query: new URL(String(continuation.url), origin).search.slice(1) }),
  }));
  expect(consent.status).toBe(200);
  const consentBody = await consent.json() as { url: string };
  const code = new URL(String(consentBody.url), origin).searchParams.get("code");
  expect(code).toBeTruthy();
  const tokenResponse = await auth.handler(new Request(`${origin}/api/auth/oauth2/token`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code: code ?? "", client_id: clientId,
      redirect_uri: testRedirectUri, code_verifier: verifier }),
  }));
  expect(tokenResponse.status).toBe(200);
  const token = await tokenResponse.json() as { access_token?: string };
  expect(typeof token.access_token).toBe("string");
  return String(token.access_token);
}
