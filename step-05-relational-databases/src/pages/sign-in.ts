import { authLayout } from "./auth-layout";
import { escapeHtml } from "./html";

export function signInPage(request: Request): Response {
  const oauthQuery = escapeHtml(new URL(request.url).search.slice(1));
  return authLayout("Sign in", `
    <h1 id="heading">Sign in to Stockroom</h1>
    <p class="intro" id="intro">Use your account to view your company or connect an MCP client.</p>
    <form id="auth-form">
      <input id="oauth-query" type="hidden" value="${oauthQuery}">
      <div class="field">
        <label for="email">Email</label>
        <input id="email" name="email" type="email" autocomplete="email" required>
      </div>
      <div class="field">
        <label for="password">Password</label>
        <input id="password" name="password" type="password" autocomplete="current-password" required>
        <small id="password-hint" hidden>Use at least 8 characters.</small>
      </div>
      <div class="field" id="name-label" hidden>
        <label for="name">Name</label>
        <input id="name" name="name" autocomplete="name" maxlength="120" disabled>
      </div>
      <button class="primary" id="submit" type="submit">Sign in</button>
    </form>
    <p id="status" class="status" role="status" aria-live="polite" hidden></p>
    <button class="secondary" id="toggle" type="button">Create an account</button>
  `, `
    let creating = false;
    let busy = false;
    const form = document.getElementById('auth-form');
    const toggle = document.getElementById('toggle');
    const submit = document.getElementById('submit');
    const nameLabel = document.getElementById('name-label');
    const nameInput = document.getElementById('name');
    const password = document.getElementById('password');
    const passwordHint = document.getElementById('password-hint');
    const status = document.getElementById('status');

    function showStatus(message, error = false) {
      status.textContent = message;
      status.dataset.error = String(error);
      status.hidden = !message;
    }

    function updateButton() {
      submit.textContent = busy
        ? (creating ? 'Creating account…' : 'Signing in…')
        : (creating ? 'Create account' : 'Sign in');
      submit.disabled = busy;
      toggle.disabled = busy;
      form.setAttribute('aria-busy', String(busy));
    }

    toggle.addEventListener('click', () => {
      creating = !creating;
      showStatus('');
      document.getElementById('heading').textContent = creating ? 'Create an account' : 'Sign in to Stockroom';
      document.getElementById('intro').textContent = creating
        ? 'Stockroom creates a company for your new account.'
        : 'Use your account to view your company or connect an MCP client.';
      nameLabel.hidden = !creating;
      nameInput.disabled = !creating;
      nameInput.required = creating;
      password.autocomplete = creating ? 'new-password' : 'current-password';
      password.minLength = creating ? 8 : 0;
      passwordHint.hidden = !creating;
      if (creating) password.setAttribute('aria-describedby', 'password-hint');
      else password.removeAttribute('aria-describedby');
      toggle.textContent = creating ? 'Use an existing account' : 'Create an account';
      updateButton();
    });

    async function post(path, body) {
      return fetch(path, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    }

    async function authError(response) {
      const result = await response.json().catch(() => ({}));
      if (result.code === 'INVALID_CALLBACK_URL' || result.code === 'INVALID_ORIGIN') {
        return 'This page URL does not match the server’s sign-in URL. Open the URL printed by the dev server.';
      }
      if (result.code === 'INVALID_EMAIL_OR_PASSWORD') return 'Email or password is incorrect.';
      if (result.code === 'USER_ALREADY_EXISTS' || result.code === 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL') {
        return 'An account already exists for this email. Sign in instead.';
      }
      if (response.status === 429) return 'Too many attempts. Wait a moment and try again.';
      if (response.status >= 500) return 'Stockroom could not reach its sign-in service. Check the dev server and try again.';
      return creating ? 'Could not create the account. Check the form and try again.' : 'Could not sign in. Check your details and try again.';
    }

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (busy) return;
      const values = new FormData(form);
      const query = document.getElementById('oauth-query').value;
      const body = {
        email: values.get('email').trim(),
        password: values.get('password'),
        callbackURL: query ? location.href : new URL('/select-company', location.origin).href,
      };
      if (creating) body.name = values.get('name').trim();
      busy = true;
      showStatus('');
      updateButton();
      try {
        const response = await post(creating ? '/api/auth/sign-up/email' : '/api/auth/sign-in/email', body);
        if (!response.ok) {
          showStatus(await authError(response), true);
          return;
        }
        if (!query) {
          location.assign('/select-company');
          return;
        }
        if (!creating) {
          location.assign('/api/auth/oauth2/authorize?' + query);
          return;
        }
        const continued = await post('/api/auth/oauth2/continue', { created: true, oauth_query: query });
        const result = await continued.json().catch(() => ({}));
        if (!continued.ok || typeof result.url !== 'string') {
          showStatus('Your account was created. Start the connection again in your MCP client.', true);
          return;
        }
        location.assign(result.url);
      } catch {
        showStatus('Could not reach Stockroom. Check that the dev server is still running.', true);
      } finally {
        busy = false;
        updateButton();
      }
    });
  `);
}
