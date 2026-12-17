import { env } from "cloudflare:workers";
import { getAuth } from "../auth";
import { authLayout } from "./auth-layout";
import { escapeHtml } from "./html";

export async function selectCompanyPage(request: Request): Promise<Response> {
  if (request.method !== "GET") {
    return new Response("Method not allowed.", { status: 405, headers: { Allow: "GET" } });
  }

  const session = await (await getAuth()).api.getSession({ headers: request.headers });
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
    `<li><button class="company-option" type="submit" value="${escapeHtml(organization.id)}"><span>${escapeHtml(organization.name)}</span><span class="company-option-arrow" aria-hidden="true">→</span></button></li>`,
  ).join("");
  return authLayout("Choose a company", `
    <section class="company-picker" aria-labelledby="company-title">
      <h1 id="company-title">Choose a company</h1>
      <p class="intro">The AI app will only see this company's sales data.</p>
      <form id="company-form">
        <input id="oauth-query" type="hidden" value="${oauthQuery}">
        <ul class="company-options">${options}</ul>
      </form>
      <p class="status" id="status" role="status" aria-live="polite" hidden></p>
    </section>
  `, `
    const form = document.getElementById('company-form');
    const buttons = Array.from(form.querySelectorAll('.company-option'));
    const status = document.getElementById('status');

    function fail(message) {
      status.textContent = message;
      status.dataset.error = 'true';
      status.hidden = false;
      buttons.forEach((button) => { button.disabled = false; button.removeAttribute('aria-busy'); });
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
      const selectedButton = event.submitter;
      if (!(selectedButton instanceof HTMLButtonElement) || selectedButton.disabled) return;
      status.hidden = true;
      buttons.forEach((button) => { button.disabled = true; });
      selectedButton.setAttribute('aria-busy', 'true');
      form.setAttribute('aria-busy', 'true');
      try {
        const organizationId = selectedButton.value;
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

