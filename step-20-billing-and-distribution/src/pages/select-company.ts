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
    // Why: The standalone company page should explain which company a user belongs to, not show only its opaque ID.
    // Kyun: Standalone company page par sirf mushkil ID ke bajaye user ki company aur role samajh aana chahiye.
    // Does: Reads the company name and current member role for this signed-in user.
    // Kya karta hai: Is signed-in user ki company ka naam aur current member role parhta hai.
    // If removed: The page cannot distinguish a useful membership from a bare database ID.
    // Agar hata dein: Page membership ko sirf database ID se alag samjha nahi sakega.
    "SELECT organization.id, organization.name, member.role FROM organization JOIN member ON member.organizationId = organization.id WHERE member.userId = ?1 ORDER BY organization.createdAt ASC",
  ).bind(session.user.id).all<{ id: string; name: string; role: string }>();
  if (organizations.results.length === 0) {
    return authLayout("No company available", '<h1>No company available</h1><p>No company membership is available for this account. Contact your administrator.</p>', "", 403);
  }

  const oauthQuery = escapeHtml(new URL(request.url).search.slice(1));
  const signedInEmail = escapeHtml(session.user.email);
  // Why: A role choice must reflect verified memberships for this signed-in email.
  // Kyun: Role choice isi signed-in email ki verified memberships ko dikhaye.
  // Does: Gives each real role its own button and shows the email below it.
  // Kya karta hai: Har asli role ka button aur us ke neeche email dikhata hai.
  // If removed: Someone could mistake a typed email for proof of admin access.
  // Agar hata dein: Koi typed email ko admin access ka saboot samajh sakta hai.
  const count = (role: "admin" | "member") => organizations.results.filter((company) => company.role === role).length;
  const roleButton = (role: "admin" | "member") => `
    <button class="role-choice" type="button" data-role="${role}" aria-controls="company-results" aria-expanded="false" ${count(role) ? "" : "disabled"}>
      <span class="role-choice-top"><strong>${role === "admin" ? "Admin" : "Member"}</strong><span class="role-badge">${role}</span></span>
      <span class="role-email">${signedInEmail}</span>
      <span class="role-count">${count(role) ? `${count(role)} ${count(role) === 1 ? "company" : "companies"}` : "No companies with this role"}</span>
    </button>`;
  // Why: Opening a role should reveal companies tied to that role, with server validation on selection.
  // Kyun: Role kholne par us role ki companies dikhni chahiye aur selection server par verify honi chahiye.
  // Does: Creates company cards tagged by the user's admin or member membership.
  // Kya karta hai: User ki admin ya member membership ke mutabiq company cards banata hai.
  // If removed: The role buttons cannot reveal any company to continue with.
  // Agar hata dein: Role buttons kisi company ko aagay ke liye nahi dikha sakenge.
  const options = organizations.results.map((organization) => `
    <li data-company-role="${escapeHtml(organization.role)}" hidden><button class="company-option" type="submit" value="${escapeHtml(organization.id)}">
      <span class="company-option-main"><strong>${escapeHtml(organization.name)}</strong><small>${signedInEmail} <span class="role-badge">${escapeHtml(organization.role)}</span></small></span>
      <span class="company-option-arrow" aria-hidden="true">→</span>
    </button></li>`).join("");
  return authLayout("Choose a company", `
    <section class="company-picker" aria-labelledby="company-title">
      <div class="company-picker-kicker">STOCKROOM / ACCESS</div>
      <h1 id="company-title">Choose your role.</h1>
      <p class="intro">Signed in as <strong>${signedInEmail}</strong>. Your role comes from each company's membership.</p>
      <div class="role-choices" aria-label="Your verified company roles">${roleButton("admin")}${roleButton("member")}</div>
      <section class="company-results" id="company-results" aria-live="polite" hidden>
        <h2 id="company-results-title">Your companies</h2>
        <p>Select a company to continue.</p>
      <form id="company-form">
        <input id="oauth-query" type="hidden" value="${oauthQuery}">
        <ul class="company-options">${options}</ul>
      </form>
      </section>
      <p class="status" id="status" role="status" aria-live="polite" hidden></p>
      <p class="company-help">${oauthQuery ? "After selection, your MCP connection will continue." : "To use this company in Claude or ChatGPT, connect the /mcp URL."}</p>
    </section>
  `, `
    const form = document.getElementById('company-form');
    const buttons = Array.from(form.querySelectorAll('.company-option'));
    const status = document.getElementById('status');
    const results = document.getElementById('company-results');
    const roleButtons = Array.from(document.querySelectorAll('.role-choice'));

    // Why: Role buttons filter visible memberships without changing the authenticated user's role.
    // Kyun: Role buttons authenticated user ka role badlay baghair visible memberships filter karte hain.
    // Does: Opens a card of matching companies and marks the selected role accessibly.
    // Kya karta hai: Matching companies ka card kholta hai aur selected role accessible tareeqay se mark karta hai.
    // If removed: The Admin and Member buttons would not show their companies.
    // Agar hata dein: Admin aur Member buttons apni companies nahi dikhayenge.
    roleButtons.forEach((button) => button.addEventListener('click', () => {
      if (button.disabled) return;
      roleButtons.forEach((choice) => {
        const selected = choice === button;
        choice.classList.toggle('is-selected', selected);
        choice.setAttribute('aria-expanded', String(selected));
      });
      form.querySelectorAll('[data-company-role]').forEach((row) => { row.hidden = row.dataset.companyRole !== button.dataset.role; });
      document.getElementById('company-results-title').textContent = button.dataset.role === 'admin' ? 'Companies you administer' : 'Companies you belong to';
      results.hidden = false;
      status.hidden = true;
    }));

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

        // Why: A direct visit has no OAuth request to continue after the company is selected.
        // Kyun: Direct visit par company selection ke baad continue karne ke liye OAuth request nahi hoti.
        // Does: Confirms the active company and keeps the selector usable for direct visitors.
        // Kya karta hai: Active company confirm karta hai aur direct visitors ke liye selector usable rakhta hai.
        // If removed: A direct visit would call OAuth continuation with an empty request and fail.
        // Agar hata dein: Direct visit khali request ke sath OAuth continuation call karke fail karega.
        if (!document.getElementById('oauth-query').value) {
          status.textContent = 'Company selected. Connect /mcp in Claude or ChatGPT to use it.';
          status.dataset.error = 'false';
          status.hidden = false;
          buttons.forEach((button) => { button.disabled = false; button.removeAttribute('aria-busy'); });
          form.removeAttribute('aria-busy');
          return;
        }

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

