import { escapeHtml, htmlResponse } from "./html";

export function signInPage(request: Request): Response {
  const oauthQuery = escapeHtml(new URL(request.url).search.slice(1));
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Sign in to Stockroom</title></head><body><main><h1>Connect to Stockroom</h1><form id="auth-form"><input id="oauth-query" type="hidden" value="${oauthQuery}"><label>Email <input name="email" type="email" autocomplete="email" required></label><label>Password <input name="password" type="password" autocomplete="current-password" minlength="8" required></label><label id="name-label" hidden>Name <input name="name" autocomplete="name"></label><button id="submit" type="submit">Sign in</button><button id="toggle" type="button">Create an account</button><p id="status" role="status" aria-live="polite"></p></form></main><script>
let creating = false;
const form = document.getElementById('auth-form');
const toggle = document.getElementById('toggle');
const submit = document.getElementById('submit');
const nameLabel = document.getElementById('name-label');
const status = document.getElementById('status');
toggle.addEventListener('click', () => {
  creating = !creating;
  nameLabel.hidden = !creating;
  submit.textContent = creating ? 'Create account' : 'Sign in';
  toggle.textContent = creating ? 'Use an existing account' : 'Create an account';
});
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  status.textContent = '';
  const values = new FormData(form);
  const query = document.getElementById('oauth-query').value;
  const endpoint = creating ? '/api/auth/sign-up/email' : '/api/auth/sign-in/email';
  const body = {
    email: values.get('email'),
    password: values.get('password'),
    callbackURL: location.origin + '/sign-in' + location.search,
  };
  if (creating) body.name = values.get('name');
  const response = await fetch(endpoint, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    status.textContent = 'Sign in failed. Check your details and try again.';
    return;
  }
  if (creating) {
    const continued = await fetch('/api/auth/oauth2/continue', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ created: true, oauth_query: query }),
    });
    const result = await continued.json();
    if (!continued.ok || !result.url) {
      status.textContent = 'Account created, but authorization could not continue. Start connecting again.';
      return;
    }
    location.assign(result.url);
    return;
  }
  location.assign('/api/auth/oauth2/authorize?' + query);
});
</script></body></html>`;

  return htmlResponse(body);
}
