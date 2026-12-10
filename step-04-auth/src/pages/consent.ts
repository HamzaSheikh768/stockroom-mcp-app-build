import { escapeHtml, htmlResponse } from "./html";

export function consentPage(request: Request): Response {
  const oauthQuery = escapeHtml(new URL(request.url).search.slice(1));
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Authorize Stockroom</title></head><body><main><h1>Authorize Stockroom</h1><p>Allow this MCP client to access your selected company's Stockroom notes?</p><input id="oauth-query" type="hidden" value="${oauthQuery}"><button id="allow" type="button">Allow</button><button id="deny" type="button">Deny</button><p id="status" role="status" aria-live="polite"></p></main><script>
async function decide(accept) {
  const status = document.getElementById('status');
  const response = await fetch('/api/auth/oauth2/consent', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accept, oauth_query: document.getElementById('oauth-query').value }),
  });
  const result = await response.json();
  if (!response.ok || !result.url) {
    status.textContent = 'Could not continue authorization. Start connecting again.';
    return;
  }
  location.assign(result.url);
}
document.getElementById('allow').addEventListener('click', () => decide(true));
document.getElementById('deny').addEventListener('click', () => decide(false));
</script></body></html>`;

  return htmlResponse(body);
}
