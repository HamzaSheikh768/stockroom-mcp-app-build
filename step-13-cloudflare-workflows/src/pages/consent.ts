import { authLayout } from "./auth-layout";
import { escapeHtml } from "./html";

export function consentPage(request: Request): Response {
  const oauthQuery = escapeHtml(new URL(request.url).search.slice(1));
  if (!oauthQuery) {
    return authLayout("No active connection", `
      <h1>No active connection</h1>
      <p class="intro">Connect from your MCP client to open the authorization screen.</p>
      <a href="/">Back to Stockroom</a>
    `, "", 400);
  }
  return authLayout("Authorize Stockroom", `
    <h1>Authorize Stockroom</h1>
    <p class="intro">Allow this MCP client to access your selected company's Stockroom sales data?</p>
    <input id="oauth-query" type="hidden" value="${oauthQuery}">
    <div class="actions" id="actions">
      <button class="primary" id="allow" type="button">Allow</button>
      <button class="secondary" id="deny" type="button">Deny</button>
    </div>
    <p class="status" id="status" role="status" aria-live="polite" hidden></p>
  `, `
    const allow = document.getElementById('allow');
    const deny = document.getElementById('deny');
    const actions = document.getElementById('actions');
    const status = document.getElementById('status');

    function fail(message) {
      status.textContent = message;
      status.dataset.error = 'true';
      status.hidden = false;
      allow.disabled = false;
      deny.disabled = false;
      allow.textContent = 'Allow';
      deny.textContent = 'Deny';
      actions.removeAttribute('aria-busy');
    }

    async function decide(accept) {
      if (allow.disabled) return;
      status.hidden = true;
      allow.disabled = true;
      deny.disabled = true;
      (accept ? allow : deny).textContent = 'Continuing…';
      actions.setAttribute('aria-busy', 'true');
      try {
        const response = await fetch('/api/auth/oauth2/consent', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accept, oauth_query: document.getElementById('oauth-query').value }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || typeof result.url !== 'string' || !result.url) {
          return fail('Could not continue authorization. Reconnect from your MCP client.');
        }
        location.assign(result.url);
      } catch {
        fail('Could not reach Stockroom. Check the server and try again.');
      }
    }

    allow.addEventListener('click', () => decide(true));
    deny.addEventListener('click', () => decide(false));
  `);
}

