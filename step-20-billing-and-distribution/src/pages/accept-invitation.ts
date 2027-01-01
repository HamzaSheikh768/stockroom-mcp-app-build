import { env } from "cloudflare:workers";
import { getAuth } from "../auth";
import { authLayout } from "./auth-layout";
import { escapeHtml } from "./html";

export async function acceptInvitationPage(request: Request): Promise<Response> {
  if (request.method !== "GET" && request.method !== "POST") return new Response("Method not allowed.", { status: 405, headers: { Allow: "GET, POST" } });
  const id = new URL(request.url).searchParams.get("id");
  if (!id || id.length > 128) return authLayout("Invalid invitation", "<h1>Invalid invitation</h1>", "", 400);
  const auth = await getAuth();
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return authLayout("Sign in required", '<h1>Sign in required</h1><p>Sign in, then reopen your invitation link.</p><a href="/sign-in">Sign in</a>', "", 401);
  const invitation = await env.AUTH_DB.prepare("SELECT email, status, expiresAt FROM invitation WHERE id = ?1 LIMIT 1")
    .bind(id).first<{ email: string; status: string; expiresAt: string }>();
  if (!invitation || invitation.status !== "pending" || new Date(invitation.expiresAt).getTime() <= Date.now()) {
    return authLayout("Invitation unavailable", "<h1>Invitation unavailable</h1><p>Ask the company admin for a new invitation.</p>", "", 404);
  }
  if (!session.user.emailVerified || session.user.email.toLowerCase() !== invitation.email.toLowerCase()) {
    return authLayout("Invitation not available to this account", "<h1>403 Forbidden</h1><p>Sign in with the invited, verified email address.</p>", "", 403);
  }
  if (request.method === "GET") return authLayout("Accept invitation", `<h1>Accept invitation</h1><p>Invited email: ${escapeHtml(invitation.email)}</p><form method="post"><button class="primary" type="submit">Accept invitation</button></form>`);
  if (request.headers.get("Origin") !== new URL(env.BETTER_AUTH_URL).origin) {
    return authLayout("Forbidden", "<h1>403 Forbidden</h1><p>Invalid request origin.</p>", "", 403);
  }
  try {
    await auth.api.acceptInvitation({ body: { invitationId: id }, headers: request.headers });
    return authLayout("Invitation accepted", '<h1>Invitation accepted</h1><p>Reconnect your MCP client to select this company.</p><a href="/select-company">Your companies</a>');
  } catch {
    return authLayout("Invitation could not be accepted", "<h1>Invitation could not be accepted</h1><p>It may have expired or already been used. Ask the company admin for a new invitation.</p>", "", 409);
  }
}

