import { env } from "cloudflare:workers";
import { getAuth } from "../auth";
import { enterpriseProviderId } from "../sso-provider-config";

/** The provider row, not browser input, chooses the company for this SSO session. */
export async function activateSsoCompany(request: Request): Promise<Response> {
  if (request.method !== "GET") return new Response("Method not allowed.", { status: 405, headers: { Allow: "GET" } });
  const auth = await getAuth();
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return new Response("Sign-in required.", { status: 401 });

  const provider = await env.AUTH_DB.prepare('SELECT organizationId FROM "ssoProvider" WHERE providerId = ?1 LIMIT 1')
    .bind(enterpriseProviderId).first<{ organizationId: string | null }>();
  const organizationId = provider?.organizationId;
  if (!organizationId) return new Response("Enterprise SSO is unavailable.", { status: 503 });
  const identity = await env.AUTH_DB.prepare('SELECT 1 AS linked FROM account WHERE userId = ?1 AND providerId = ?2 LIMIT 1')
    .bind(session.user.id, enterpriseProviderId).first<{ linked: number }>();
  if (!identity) return new Response("Enterprise SSO identity is required.", { status: 403 });
  const member = await env.AUTH_DB.prepare('SELECT 1 AS active FROM member WHERE userId = ?1 AND organizationId = ?2 LIMIT 1')
    .bind(session.user.id, organizationId).first<{ active: number }>();
  if (!member) return new Response("Enterprise company membership is required.", { status: 403 });

  await auth.api.setActiveOrganization({ body: { organizationId }, headers: request.headers });
  const refreshed = await auth.api.getSession({ headers: request.headers });
  if (refreshed?.session.activeOrganizationId !== organizationId) {
    return new Response("Enterprise company activation could not be verified.", { status: 409 });
  }

  const oauthQuery = new URL(request.url).searchParams.get("oauth_query");
  if (!oauthQuery) return Response.redirect(new URL("/select-company", env.BETTER_AUTH_URL).href);
  const continued = await auth.handler(new Request(new URL("/api/auth/oauth2/continue", env.BETTER_AUTH_URL).href, {
    method: "POST",
    headers: { Cookie: request.headers.get("Cookie") ?? "", Origin: new URL(env.BETTER_AUTH_URL).origin, "Content-Type": "application/json" },
    body: JSON.stringify({ postLogin: true, oauth_query: oauthQuery }),
  }));
  if (!continued.ok) return new Response("Could not continue MCP authorization.", { status: 409 });
  const result: unknown = await continued.json();
  if (typeof result !== "object" || result === null || !("url" in result) || typeof result.url !== "string") {
    return new Response("Could not continue MCP authorization.", { status: 409 });
  }
  return Response.redirect(new URL(result.url, env.BETTER_AUTH_URL).href);
}

