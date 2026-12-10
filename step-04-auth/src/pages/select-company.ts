import { env } from "cloudflare:workers";
import { auth } from "../auth";
import { escapeHtml, htmlResponse } from "./html";

export async function selectCompanyPage(request: Request): Promise<Response> {
  if (request.method !== "GET") {
    return new Response("Method not allowed.", { status: 405, headers: { Allow: "GET" } });
  }

  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) {
    return htmlResponse("<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><title>Sign in required</title><main><h1>Sign in required</h1><p>Sign in before choosing a company.</p><a href=\"/sign-in\">Sign in</a></main></html>", 401);
  }

  const organizations = await env.AUTH_DB.prepare(
    "SELECT organization.id, organization.name FROM organization JOIN member ON member.organizationId = organization.id WHERE member.userId = ?1 ORDER BY organization.createdAt ASC",
  ).bind(session.user.id).all<{ id: string; name: string }>();
  if (organizations.results.length === 0) {
    return htmlResponse("<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><title>No company available</title><main><h1>No company available</h1><p>No company membership is available for this account. Contact your administrator.</p></main></html>", 403);
  }

  const oauthQuery = escapeHtml(new URL(request.url).search.slice(1));
  const options = organizations.results.map((organization) =>
    `<option value="${escapeHtml(organization.id)}">${escapeHtml(organization.name)}</option>`,
  ).join("");
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Choose a Stockroom company</title></head><body><main><h1>Choose a company</h1><p>This MCP connection will access notes for the company you select.</p><form id="company-form"><input id="oauth-query" type="hidden" value="${oauthQuery}"><label for="organizationId">Company</label><select id="organizationId" name="organizationId" required>${options}</select><button type="submit">Continue</button><p id="status" role="status" aria-live="polite"></p></form></main><script>
document.getElementById('company-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const status = document.getElementById('status');
  const organizationId = document.getElementById('organizationId').value;
  const selected = await fetch('/api/auth/organization/set-active', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ organizationId }),
  });
  if (!selected.ok) {
    status.textContent = 'Could not select that company. Refresh and try again.';
    return;
  }
  const continued = await fetch('/api/auth/oauth2/continue', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ postLogin: true, oauth_query: document.getElementById('oauth-query').value }),
  });
  const result = await continued.json();
  if (!continued.ok || !result.url) {
    status.textContent = 'Authorization could not continue. Refresh and try again.';
    return;
  }
  window.location.assign(result.url);
});
</script></body></html>`;

  return htmlResponse(body);
}
