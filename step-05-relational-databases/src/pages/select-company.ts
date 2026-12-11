import { env } from "cloudflare:workers";
import { auth } from "../auth";
import { authLayout } from "./auth-layout";
import { escapeHtml } from "./html";

export async function selectCompanyPage(request: Request): Promise<Response> {
  if (request.method !== "GET") {
    return new Response("Method not allowed.", { status: 405, headers: { Allow: "GET" } });
  }

  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) {
    return authLayout("Sign in required", '<h1>Sign in required</h1><p class="intro">Sign in before choosing a company.</p><a href="/sign-in">Sign in</a>', "", 401);
  }

  const organizations = await env.AUTH_DB.prepare(
    "SELECT organization.id, organization.name FROM organization JOIN member ON member.organizationId = organization.id WHERE member.userId = ?1 ORDER BY organization.createdAt ASC",
  ).bind(session.user.id).all<{ id: string; name: string }>();
  if (organizations.results.length === 0) {
    return authLayout("No company available", '<h1>No company available</h1><p>No company membership is available for this account. Contact your administrator.</p>', "", 403);
  }

  const oauthQuery = escapeHtml(new URL(request.url).search.slice(1));
  if (!oauthQuery) {
    const companies = organizations.results.map(({ id, name }) =>
      `<li><strong>${escapeHtml(name)}</strong><p>Company ID <code>${escapeHtml(id)}</code></p></li>`,
    ).join("");
    return authLayout("Your companies", `
      <h1>Your companies</h1>
      <p class="intro">Use your company ID to load sample sales into this workspace.</p>
      <ul class="companies">${companies}</ul>
    `);
  }
  const options = organizations.results.map((organization) =>
    `<option value="${escapeHtml(organization.id)}">${escapeHtml(organization.name)}</option>`,
  ).join("");
  return authLayout("Choose a company", `
    <h1>Choose a company</h1>
    <p class="intro">This MCP connection will read sales data for the company you select.</p>
    <form id="company-form">
      <input id="oauth-query" type="hidden" value="${oauthQuery}">
      <div class="field">
        <label for="organizationId">Company</label>
        <select id="organizationId" name="organizationId" required>${options}</select>
      </div>
      <button class="primary" id="continue" type="submit">Continue</button>
    </form>
    <p class="status" id="status" role="status" aria-live="polite" hidden></p>
  `, `
    const form = document.getElementById('company-form');
    const button = document.getElementById('continue');
    const status = document.getElementById('status');

    function fail(message) {
      status.textContent = message;
      status.dataset.error = 'true';
      status.hidden = false;
      button.textContent = 'Continue';
      button.disabled = false;
      form.removeAttribute('aria-busy');
    }

    function post(path, body) {
      return fetch(path, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    }

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (button.disabled) return;
      status.hidden = true;
      button.disabled = true;
      button.textContent = 'Continuing…';
      form.setAttribute('aria-busy', 'true');
      try {
        const organizationId = document.getElementById('organizationId').value;
        const selected = await post('/api/auth/organization/set-active', { organizationId });
        if (!selected.ok) return fail('Could not select that company. Check your membership and try again.');

        const continued = await post('/api/auth/oauth2/continue', {
          postLogin: true,
          oauth_query: document.getElementById('oauth-query').value,
        });
        const result = await continued.json().catch(() => ({}));
        if (!continued.ok || typeof result.url !== 'string' || !result.url) {
          return fail('Could not continue authorization. Reconnect from your MCP client.');
        }
        location.assign(result.url);
      } catch {
        fail('Could not reach Stockroom. Check the server and try again.');
      }
    });
  `);
}
