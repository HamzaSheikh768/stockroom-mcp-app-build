import { authLayout } from "./auth-layout";
import { escapeHtml } from "./html";
import { enterpriseProviderId } from "../sso-provider-config";

export function signInPage(request: Request): Response {
  const oauthQuery = escapeHtml(new URL(request.url).search.slice(1));
  return authLayout("Sign in", `
    <div class="signin-shell">
      <aside class="signin-brand" aria-label="About Stockroom">
        <a class="signin-wordmark" href="/" aria-label="Stockroom home">
          <span class="signin-mark" aria-hidden="true">S</span>
          <span>stockroom</span>
        </a>
        <div class="signin-brand-copy">
          <span class="signin-eyebrow">YOUR BUSINESS, IN SYNC</span>
          <h2>Everything in its right place.</h2>
          <p>A clear view of your company, your customers, and the work that moves you forward.</p>
        </div>
        <div class="signin-art" aria-hidden="true">
          <div class="signin-art-halo"></div>
          <div class="signin-art-card signin-art-card-back"></div>
          <div class="signin-art-card signin-art-card-front">
            <div class="signin-art-top"><span></span><span></span><span></span></div>
            <div class="signin-art-row"><i></i><b></b><em></em></div>
            <div class="signin-art-row"><i></i><b></b><em></em></div>
            <div class="signin-art-row"><i></i><b></b><em></em></div>
            <div class="signin-art-chart"><span></span><span></span><span></span><span></span><span></span><span></span><span></span></div>
          </div>
          <div class="signin-art-note"><span class="signin-art-dot"></span> Your company workspace</div>
        </div>
        <div class="signin-brand-foot"><span class="signin-secure-dot"></span> A secure place for your team's work</div>
      </aside>

      <section class="signin-content" aria-labelledby="heading">
        <div class="signin-content-inner">
          <span class="signin-content-eyebrow">WELCOME TO STOCKROOM</span>
          <h1 id="heading" tabindex="-1">Choose how to sign in</h1>
          <p class="signin-intro" id="intro">Use your company's Google sign-in, or continue with your Stockroom email and password.</p>
          <input id="oauth-query" type="hidden" value="${oauthQuery}">
          <p id="status" class="signin-status" role="status" aria-live="polite" hidden></p>

          <div class="signin-methods" id="method-picker" role="group" aria-label="Choose a sign-in method">
            <button class="signin-method" id="choose-email" type="button" aria-controls="email-panel">
              <span class="signin-method-icon signin-email-icon" aria-hidden="true"><i></i><i></i></span>
              <span class="signin-method-copy">
                <strong>Email and password</strong>
                <small>Use your Stockroom account</small>
              </span>
              <span class="signin-method-arrow" aria-hidden="true">→</span>
            </button>
            <button class="signin-method" id="choose-sso" type="button" aria-controls="sso-panel">
              <span class="signin-method-icon signin-company-icon" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
              <span class="signin-method-copy">
                <strong>Company Google SSO</strong>
                <small>Continue with your work account</small>
              </span>
              <span class="signin-method-arrow" aria-hidden="true">→</span>
            </button>
          </div>

          <section class="signin-detail" id="email-panel" hidden aria-label="Email sign-in">
            <form id="auth-form">
              <div class="signin-field">
                <label for="email">Email address</label>
                <input id="email" name="email" type="email" autocomplete="email" placeholder="you@company.com" required>
              </div>
              <div class="signin-field">
                <label for="password">Password</label>
                <input id="password" name="password" type="password" autocomplete="current-password" placeholder="Enter your password" required>
                <small id="password-hint" hidden>Use at least 8 characters.</small>
              </div>
              <div class="signin-field" id="name-field" hidden>
                <label for="name">Your name</label>
                <input id="name" name="name" autocomplete="name" maxlength="120" disabled>
              </div>
              <button class="signin-primary" id="submit" type="submit">Sign in</button>
            </form>
            <p class="signin-switch-line"><span id="account-prompt">New to Stockroom?</span> <button class="signin-text-button" id="toggle" type="button">Create an account</button></p>
            <button class="signin-back" id="email-back" type="button">← Choose another sign-in method</button>
          </section>

          <section class="signin-detail signin-sso-detail" id="sso-panel" hidden aria-label="Company Google sign-in">
            <div class="signin-sso-symbol" aria-hidden="true"><span></span><span></span><span></span></div>
            <h2>Use your work account</h2>
            <p>Stockroom will send you to your company's Google sign-in. Enter your work email and password there.</p>
            <button class="signin-primary" id="enterprise-sso" type="button">Continue to company sign-in <span aria-hidden="true">→</span></button>
            <button class="signin-back" id="sso-back" type="button">← Choose another sign-in method</button>
          </section>

          <p class="signin-privacy">Your sign-in method is handled securely. Stockroom never asks for your Google password on this page.</p>
        </div>
      </section>
    </div>
  `, `
    let creating = false;
    let busy = false;
    const form = document.getElementById('auth-form');
    const toggle = document.getElementById('toggle');
    const enterpriseSso = document.getElementById('enterprise-sso');
    const submit = document.getElementById('submit');
    const password = document.getElementById('password');
    const passwordHint = document.getElementById('password-hint');
    const nameField = document.getElementById('name-field');
    const nameInput = document.getElementById('name');
    const accountPrompt = document.getElementById('account-prompt');
    const status = document.getElementById('status');
    const heading = document.getElementById('heading');
    const intro = document.getElementById('intro');
    const picker = document.getElementById('method-picker');
    const emailPanel = document.getElementById('email-panel');
    const ssoPanel = document.getElementById('sso-panel');

    function showStatus(message, error = false) {
      status.textContent = message;
      status.dataset.error = String(error);
      status.hidden = !message;
    }

    function openMethod(method) {
      picker.hidden = true;
      emailPanel.hidden = method !== 'email';
      ssoPanel.hidden = method !== 'sso';
      showStatus('');
      if (method === 'email') {
        heading.textContent = creating ? 'Create your account' : 'Sign in with email';
        intro.textContent = creating
          ? 'Create a Stockroom account to get started with your company workspace.'
          : 'Use the email and password for your Stockroom account.';
        document.getElementById('email').focus();
      } else {
        heading.textContent = 'Company Google SSO';
        intro.textContent = 'Sign in with the Google Workspace account issued by your company.';
        enterpriseSso.focus();
      }
    }

    function chooseMethod() {
      picker.hidden = false;
      emailPanel.hidden = true;
      ssoPanel.hidden = true;
      showStatus('');
      heading.textContent = 'Choose how to sign in';
      intro.textContent = "Use your company's Google sign-in, or continue with your Stockroom email and password.";
      document.getElementById('choose-email').focus();
    }

    function updateEmailMode() {
      submit.textContent = busy ? (creating ? 'Creating account…' : 'Signing in…') : (creating ? 'Create account' : 'Sign in');
      submit.disabled = busy;
      toggle.disabled = busy;
      form.setAttribute('aria-busy', String(busy));
      nameField.hidden = !creating;
      nameInput.disabled = !creating;
      nameInput.required = creating;
      password.autocomplete = creating ? 'new-password' : 'current-password';
      password.minLength = creating ? 8 : 0;
      passwordHint.hidden = !creating;
      accountPrompt.textContent = creating ? 'Already have a Stockroom account?' : 'New to Stockroom?';
      toggle.textContent = creating ? 'Sign in' : 'Create an account';
      if (creating) password.setAttribute('aria-describedby', 'password-hint');
      else password.removeAttribute('aria-describedby');
    }

    document.getElementById('choose-email').addEventListener('click', () => openMethod('email'));
    document.getElementById('choose-sso').addEventListener('click', () => openMethod('sso'));
    document.getElementById('email-back').addEventListener('click', chooseMethod);
    document.getElementById('sso-back').addEventListener('click', chooseMethod);

    toggle.addEventListener('click', () => {
      creating = !creating;
      showStatus('');
      heading.textContent = creating ? 'Create your account' : 'Sign in with email';
      intro.textContent = creating
        ? 'Create a Stockroom account to get started with your company workspace.'
        : 'Use the email and password for your Stockroom account.';
      updateEmailMode();
    });

    enterpriseSso.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      enterpriseSso.disabled = true;
      enterpriseSso.textContent = 'Opening company sign-in…';
      showStatus('');
      try {
        const query = document.getElementById('oauth-query').value;
        const landing = new URL('/sso/enterprise/activate', location.origin);
        if (query) landing.searchParams.set('oauth_query', query);
        const response = await fetch('/api/auth/sign-in/sso', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ providerId: '${enterpriseProviderId}', callbackURL: landing.href }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || typeof result.url !== 'string') {
          showStatus("Company SSO couldn't start. It may not be configured yet. Ask your administrator, or choose email sign-in.", true);
          return;
        }
        location.assign(result.url);
      } catch {
        showStatus('Could not reach company sign-in. Check your connection and try again.', true);
      } finally {
        busy = false;
        enterpriseSso.disabled = false;
        enterpriseSso.innerHTML = 'Continue to company sign-in <span aria-hidden="true">→</span>';
      }
    });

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
      updateEmailMode();
      try {
        const response = await fetch(creating ? '/api/auth/sign-up/email' : '/api/auth/sign-in/email', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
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
        const continued = await fetch('/api/auth/oauth2/continue', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ created: true, oauth_query: query }),
        });
        const result = await continued.json().catch(() => ({}));
        if (!continued.ok || typeof result.url !== 'string') {
          showStatus('Your account was created. Start the connection again in your MCP client.', true);
          return;
        }
        location.assign(result.url);
      } catch {
        showStatus('Could not reach Stockroom. Check your connection and try again.', true);
      } finally {
        busy = false;
        updateEmailMode();
      }
    });

    async function authError(response) {
      const result = await response.json().catch(() => ({}));
      if (result.code === 'INVALID_CALLBACK_URL' || result.code === 'INVALID_ORIGIN') {
        return 'This page URL does not match the server sign-in URL. Open the URL printed by the dev server.';
      }
      if (result.code === 'INVALID_EMAIL_OR_PASSWORD') return 'Email or password is incorrect.';
      if (result.code === 'USER_ALREADY_EXISTS' || result.code === 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL') {
        return 'An account already exists for this email. Sign in instead.';
      }
      if (response.status === 429) return 'Too many attempts. Wait a moment and try again.';
      if (response.status >= 500) return 'Stockroom could not reach its sign-in service. Check the connection and try again.';
      return creating ? 'Could not create the account. Check the form and try again.' : 'Could not sign in. Check your details and try again.';
    }
  `);
}

