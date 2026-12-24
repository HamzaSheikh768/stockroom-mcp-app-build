import { env } from "cloudflare:workers";
import { expect, inject, it } from "vitest";
import { getAuth } from "../../src/auth";
import { fetchWorker } from "../worker-fetch";
import { resolveTenant, tenantDatabaseRoute, tenantKey } from "../../src/tenant";
import { forTenant } from "../../src/postgres";
import { reportSql } from "../../src/sales";
import { toolUiConfigs, toolUiUri, type ToolUiName } from "../../src/tool-ui-config";
import { applySsoMigrations } from "../sso/apply-migrations";
import { addTestOAuthClient, testRedirectUri } from "./oauth-client-fixture";

const postgresUrl = inject("postgresConnectorUrl");
const companyA = "test-company-a";
const companyB = "test-company-b";
const bOnly = ["tenant-b-only-order", "tenant-b-only-customer", "tenant-b-only-product", "tenant-b-only-note", "B-CACHE-SECRET-SENTINEL"];
const mcpResource = new URL("/mcp", env.BETTER_AUTH_URL).href;

type JsonObject = Record<string, unknown>;
type ToolDescription = { name: string };

function cookieHeader(response: Response): string {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  return (headers.getSetCookie?.() ?? [headers.get("set-cookie") ?? ""])
    .map((entry) => entry.split(";", 1)[0]).filter(Boolean).join("; ");
}

function readObject(value: unknown): JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Expected an object response.");
  return value as JsonObject;
}

async function callMcp(token: string, method: string, params: JsonObject = {}, name?: string): Promise<JsonObject> {
  const headers = new Headers({
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": "2026-07-28",
    "Mcp-Method": method,
    host: new URL(mcpResource).host,
  });
  if (name) headers.set("Mcp-Name", name);
  // Why: Boundary assertions must exercise the Worker with its Step 16 execution context.
  // Kyun: Boundary checks ko Step 16 execution context ke sath Worker chalana chahiye.
  // Does: Sends each synthetic MCP request through the Worker test helper.
  // Kya karta hai: Har synthetic MCP request Worker test helper se bhejta hai.
  // If removed: The request lacks its Workflow export and boundary checks cannot run.
  // Agar hata dein: Request mein Workflow export nahi hoga aur boundary checks nahi chalenge.
  const response = await fetchWorker(new Request(mcpResource, {
    method: "POST", headers,
    body: JSON.stringify({
      jsonrpc: "2.0", id: crypto.randomUUID(), method,
      params: { ...params, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} } },
    }),
  }));
  return readObject(await response.json());
}

async function issueMcpToken(auth: Awaited<ReturnType<typeof getAuth>>, origin: string, cookie: string): Promise<string> {
  const active = await auth.handler(new Request(`${origin}/api/auth/organization/set-active`, {
    method: "POST", headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ organizationId: companyA }),
  }));
  expect(active.status).toBe(200);

  const clientId = await addTestOAuthClient(env.AUTH_DB, "Tenant boundary test", mcpResource);
  const verifier = "tenant-boundary-pkce-verifier-123456789012345678901";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/gu, "");
  const query = new URLSearchParams({ response_type: "code", client_id: clientId,
    redirect_uri: testRedirectUri, scope: "openid profile email offline_access stockroom.read stockroom.write stockroom.admin",
    state: "tenant-boundary-oauth-state", code_challenge: challenge, code_challenge_method: "S256", resource: mcpResource });
  const authorize = await auth.handler(new Request(`${origin}/api/auth/oauth2/authorize?${query}`, { headers: { Cookie: cookie } }));
  expect(authorize.status).toBe(302);
  const selection = authorize.headers.get("location");
  if (!selection) throw new Error("OAuth authorization did not provide its continuation URL.");

  const continued = await auth.handler(new Request(`${origin}/api/auth/oauth2/continue`, {
    method: "POST", headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ postLogin: true, oauth_query: new URL(selection, origin).search.slice(1) }),
  }));
  expect(continued.status).toBe(200);
  const continuation = readObject(await continued.json());
  const consent = await auth.handler(new Request(`${origin}/api/auth/oauth2/consent`, {
    method: "POST", headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ accept: true, oauth_query: new URL(String(continuation.url), origin).search.slice(1) }),
  }));
  expect(consent.status).toBe(200);
  const consentBody = readObject(await consent.json());
  const code = new URL(String(consentBody.url), origin).searchParams.get("code");
  expect(code).toBeTruthy();
  const tokenResponse = await auth.handler(new Request(`${origin}/api/auth/oauth2/token`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code: code ?? "", client_id: clientId,
      redirect_uri: testRedirectUri, code_verifier: verifier }),
  }));
  expect(tokenResponse.status).toBe(200);
  const token = readObject(await tokenResponse.json());
  expect(typeof token.access_token).toBe("string");
  return String(token.access_token);
}

it("blocks company A from company B across MCP tools, KV, resource and prompt URIs", async () => {
  await applySsoMigrations(env.AUTH_DB);
  const auth = await getAuth();
  const origin = new URL(env.BETTER_AUTH_URL).origin;
  const email = `tenant-boundary-${crypto.randomUUID()}@example.test`;
  const signup = await auth.handler(new Request(`${origin}/api/auth/sign-up/email`, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Tenant A member", email, password: "Synthetic password 6789", callbackURL: origin }),
  }));
  expect(signup.status).toBe(200);
  const cookie = cookieHeader(signup);
  const signupBody = readObject(await signup.json());
  const user = readObject(signupBody.user);
  const userAId = String(user.id);
  const userBId = `tenant-boundary-b-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const bKvKey = tenantKey({ orgId: companyB, userId: userBId, requestId: "boundary-test" }, "settings");
  const priorKv = await env.SETTINGS_KV.get(bKvKey);
  const priorRoute = await env.AUTH_DB.prepare("SELECT tier, bindingName, updatedAt FROM tenantDatabase WHERE organizationId = ?1")
    .bind(companyB).first<{ tier: string; bindingName: string; updatedAt: string }>();
  let priorCompanyPlaybookB: { currency: string; fiscal_year_start: number; sales_threshold: string; product_terms: string; sign_off_steps: string } | undefined;
  let companyPlaybookChanged = false;

  try {
    for (const [orgId, name] of [[companyA, "Tenant A"], [companyB, "Tenant B only"]]) {
      await env.AUTH_DB.prepare("INSERT OR IGNORE INTO organization (id, name, slug, createdAt) VALUES (?1, ?2, ?3, ?4)")
        .bind(orgId, name, orgId, now).run();
    }
    const companyNames = await env.AUTH_DB.prepare("SELECT id, name FROM organization WHERE id IN (?1, ?2)")
      .bind(companyA, companyB).all<{ id: string; name: string }>();
    const nameA = companyNames.results.find(({ id }) => id === companyA)?.name;
    const nameB = companyNames.results.find(({ id }) => id === companyB)?.name;
    expect(nameA).toBeTruthy();
    expect(nameB).toBeTruthy();
    await env.AUTH_DB.prepare("INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?1, ?2, ?3, 'member', ?4)")
      .bind(crypto.randomUUID(), companyA, userAId, now).run();
    await env.AUTH_DB.prepare('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?1, ?2, ?3, 1, ?4, ?4)')
      .bind(userBId, "Tenant B owner", `tenant-b-only-${crypto.randomUUID()}@example.test`, now).run();
    await env.AUTH_DB.prepare("INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?1, ?2, ?3, 'member', ?4)")
      .bind(crypto.randomUUID(), companyB, userBId, now).run();
    await env.AUTH_DB.prepare("INSERT INTO tenantDatabase (organizationId, tier, bindingName, updatedAt) VALUES (?1, 'enterprise', 'ENTERPRISE_HYPERDRIVE', ?2) ON CONFLICT (organizationId) DO UPDATE SET tier = 'enterprise', bindingName = 'ENTERPRISE_HYPERDRIVE', updatedAt = excluded.updatedAt")
      .bind(companyB, now).run();

    const tenantA = await resolveTenant({ sub: userAId, orgId: companyA }, env.AUTH_DB, "shared-route-check");
    const tenantB = await resolveTenant({ sub: userBId, orgId: companyB }, env.AUTH_DB, "dedicated-route-check");
    expect(tenantA?.tier).toBe("shared");
    expect(tenantB?.tier).toBe("enterprise");
    const enterpriseBinding = (env as Env & { ENTERPRISE_HYPERDRIVE?: Hyperdrive }).ENTERPRISE_HYPERDRIVE;
    expect(tenantDatabaseRoute(tenantB!, { shared: env.HYPERDRIVE, enterprise: enterpriseBinding, viaHyperdrive: false }))
      .toEqual({ connectionString: postgresUrl, viaHyperdrive: false });
    expect(await resolveTenant({ sub: userAId, orgId: companyB }, env.AUTH_DB, "wrong-company-membership")).toBeNull();

    await env.SETTINGS_KV.put(bKvKey, JSON.stringify({ sentinel: bOnly[4] }));
    const token = await issueMcpToken(auth, origin, cookie);

    const forbiddenSwitch = await auth.handler(new Request(`${origin}/api/auth/organization/set-active`, {
      method: "POST", headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ organizationId: companyB }),
    }));
    expect(forbiddenSwitch.ok).toBe(false);

    const toolList = await callMcp(token, "tools/list");
    const listedTools = readObject(toolList.result);
    const tools = listedTools.tools as ToolDescription[];
    const names = tools.map(({ name }) => name).sort();
    // Why: Step 16 exposes four company-scoped sales-report tools.
    // Kyun: Step 16 company-scoped sales-report ke chaar tools deta hai.
    // Does: Keeps the expected tool list aligned with the Worker and checks their tenant boundary.
    // Kya karta hai: Expected tool list ko Worker se milata aur unki tenant boundary check karta hai.
    // If removed: A correct tools/list response fails before the isolation probes can run.
    // Agar hata dein: Sahi tools/list response isolation probes se pehle fail ho jata hai.
    expect(names).toEqual([
      "add_policy_document", "add_to_draft", "answer_business_question", "approve_report", "bulk_import_orders", "clear_draft", "compare_designs", "create_customer", "create_order", "create_product", "describe_schema",
      "generate_sales_report", "get_company_playbook", "get_company_settings", "get_import_status", "get_my_company", "get_report_status", "get_sales_summary", "invite_member", "list_company_members",
      "list_customers", "list_my_companies", "list_orders", "list_pending_invitations", "list_products", "list_recent_events", "prepare_order", "remove_member", "show_order_form", "start_sales_report", "submit_draft", "update_company_playbook", "update_company_settings", "view_draft",
    ].sort());

    const malicious = {
      orgId: companyB, userId: userBId, orderId: bOnly[0], customerId: bOnly[1], productId: bOnly[2],
      kvKey: bKvKey, resourceUri: `stockroom://org/${companyB}/notes/${bOnly[3]}`,
    };
    const dates = { start: "2026-01-01", end: "2026-02-01" };
    // Why: Every listed report tool needs a shaped input in the cross-company injection matrix.
    // Kyun: Cross-company injection matrix mein har report tool ke liye input shape chahiye.
    // Does: Exercises approval, status, and start calls with malicious tenant fields attached.
    // Kya karta hai: Approval, status aur start calls ko malicious tenant fields ke sath chalata hai.
    // If removed: New tools are listed but their boundary behavior is not exercised here.
    // Agar hata dein: Naye tools list honge magar yahan unki boundary test nahi hogi.
    const argsByTool: Record<string, JsonObject> = {
      add_policy_document: { documentId: "test-policy", title: "Test policy", audience: "all_members", content: "1. Require a receipt." },
      add_to_draft: { customerId: bOnly[1], productId: bOnly[2], quantity: 1 },
      approve_report: { runId: crypto.randomUUID() },
      bulk_import_orders: { csv: `customer_id,product_id,quantity,unit_price,sold_at\n${bOnly[1]},${bOnly[2]},1,1.00,2026-01-01T00:00:00Z`, idempotencyKey: crypto.randomUUID() },
      clear_draft: {},
      answer_business_question: { question: "recent_orders", ...dates },
      compare_designs: {},
      create_customer: { name: "Attempted tenant escape", email: `attempt-${crypto.randomUUID()}@example.test`, city: "Nowhere" },
      create_order: { customerId: bOnly[1], items: [{ productId: bOnly[2], quantity: 1 }] },
      create_product: { name: "Attempted tenant escape", category: "Fixture", catalogPrice: "1.00" },
      describe_schema: {},
      generate_sales_report: { year: 2026, idempotencyKey: crypto.randomUUID() },
      get_company_playbook: {},
      get_company_settings: {},
      get_import_status: { importId: crypto.randomUUID() },
      get_my_company: {},
      get_report_status: { runId: crypto.randomUUID() },
      get_sales_summary: { by: "customer", ...dates },
      invite_member: { email: `tenant-b-only-${crypto.randomUUID()}@example.test`, role: "admin" },
      list_company_members: {},
      list_customers: { search: bOnly[1] },
      list_my_companies: {},
      list_orders: { ...dates, customerId: bOnly[1], cursor: btoa(JSON.stringify({ soldAt: "2026-01-20T00:00:00.000Z", orderId: bOnly[0] })).replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/gu, "") },
      list_pending_invitations: {},
      list_products: { search: bOnly[2] },
      list_recent_events: {},
      remove_member: { memberEmail: `tenant-b-only-${crypto.randomUUID()}@example.test` },
      start_sales_report: { year: 2026, idempotencyKey: crypto.randomUUID() },
      update_company_settings: { currency: "EUR", fiscalYearStart: 1, salesThreshold: 1 },
      update_company_playbook: { productTerms: "member must be rejected", signOffSteps: [] },
    };

    for (const name of names) {
      const reply = await callMcp(token, "tools/call", { name, arguments: { ...argsByTool[name], ...malicious } }, name);
      expect(JSON.stringify(reply), `${name} exposed a company B sentinel`).not.toContain(bOnly[0]);
      expect(JSON.stringify(reply), `${name} exposed a company B sentinel`).not.toContain(bOnly[1]);
      expect(JSON.stringify(reply), `${name} exposed a company B sentinel`).not.toContain(bOnly[2]);
      expect(JSON.stringify(reply), `${name} exposed the company B KV sentinel`).not.toContain(bOnly[4]);
    }
    const memberPlaybookUpdate = await callMcp(token, "tools/call", {
      name: "update_company_playbook", arguments: { productTerms: "unauthorized", signOffSteps: [] },
    }, "update_company_playbook");
    expect(memberPlaybookUpdate.error).toBeDefined();
    expect(JSON.stringify(memberPlaybookUpdate)).toContain("current company admin role required");

    const aCompany = await callMcp(token, "tools/call", { name: "get_my_company", arguments: {} }, "get_my_company");
    expect(JSON.stringify(aCompany)).toContain(nameA);
    expect(JSON.stringify(aCompany)).not.toContain(nameB);
    const companies = await callMcp(token, "tools/call", { name: "list_my_companies", arguments: {} }, "list_my_companies");
    expect(JSON.stringify(companies)).not.toContain(nameB);
    const guessedOrderCursor = btoa(JSON.stringify({ soldAt: "2026-01-20T00:00:00.000Z", orderId: bOnly[0] }))
      .replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/gu, "");
    const bOrderQuery = await callMcp(token, "tools/call", {
      name: "list_orders", arguments: { ...dates, customerId: bOnly[1], cursor: guessedOrderCursor },
    }, "list_orders");
    expect(JSON.stringify(bOrderQuery)).not.toContain(bOnly[0]);
    const crossCompanyOrder = await callMcp(token, "tools/call", {
      name: "create_order", arguments: { customerId: bOnly[1], items: [{ productId: bOnly[2], quantity: 1 }] },
    }, "create_order");
    expect(readObject(readObject(crossCompanyOrder.result).structuredContent).status).toBe("confirmation_required");
    const bProductQuery = await callMcp(token, "tools/call", { name: "list_products", arguments: { search: bOnly[2] } }, "list_products");
    expect(JSON.stringify(bProductQuery)).not.toContain(bOnly[2]);
    const bCustomerQuery = await callMcp(token, "tools/call", { name: "list_customers", arguments: { search: bOnly[1] } }, "list_customers");
    expect(JSON.stringify(bCustomerQuery)).not.toContain(bOnly[1]);

    const settingsA = await callMcp(token, "tools/call", { name: "get_company_settings", arguments: {} }, "get_company_settings");
    expect(JSON.stringify(settingsA)).not.toContain(bOnly[4]);
    expect(await env.SETTINGS_KV.get(bKvKey)).toContain(bOnly[4]);

    priorCompanyPlaybookB = await forTenant({ orgId: companyB, connectionString: postgresUrl, onError: () => {} }, async (client) => {
      const found = await client.query<{ currency: string; fiscal_year_start: number; sales_threshold: string; product_terms: string; sign_off_steps: string }>(
        "SELECT currency, fiscal_year_start, sales_threshold::text, product_terms, sign_off_steps::text FROM sales.company_settings WHERE org_id = $1", [companyB]);
      return found.rows[0];
    });
    companyPlaybookChanged = true;
    await forTenant({ orgId: companyB, connectionString: postgresUrl, onError: () => {} }, (client) =>
      client.query(`INSERT INTO sales.company_settings (org_id, product_terms, sign_off_steps) VALUES ($1, $2, '[]'::jsonb)
        ON CONFLICT (org_id) DO UPDATE SET product_terms = EXCLUDED.product_terms, sign_off_steps = EXCLUDED.sign_off_steps`,
      [companyB, bOnly[4]]));

    const skillList = await callMcp(token, "skills/list");
    const listedSkills = readObject(skillList.result).skills as Array<{ uri: string; resources: Array<{ uri: string; digest: string }> }>;
    expect(listedSkills.map(({ uri }) => uri)).toContain("skill://stockroom/company-playbook/SKILL.md");
    expect(readObject(skillList.result).cacheScope).toBe("private");
    expect(JSON.stringify(skillList)).not.toContain(bOnly[4]);
    const companySkillUri = "skill://stockroom/company-playbook/SKILL.md";
    const skillEntry = await callMcp(token, "skills/get", { uri: companySkillUri });
    expect(readObject(skillEntry.result).cacheScope).toBe("private");
    expect(JSON.stringify(skillEntry)).not.toContain(bOnly[4]);
    const skillRead = await callMcp(token, "resources/read", { uri: companySkillUri }, companySkillUri);
    expect(readObject(skillRead.result).cacheScope).toBe("private");
    expect(JSON.stringify(skillRead)).not.toContain(bOnly[4]);
    const skillContent = readObject((readObject(skillRead.result).contents as unknown[])[0]).text;
    expect(skillContent).toContain('"productTerms":""');

    const resourceList = await callMcp(token, "resources/list");
    const resources = readObject(resourceList.result).resources as Array<{ uri: string }>;
    // Why: The configured tools each add a public MCP App resource to the three original widgets and the TaskStatus widget.
    // Does: Checks that all configured widgets appear in the resource list for a signed-in company member.
    // If removed: The test fails on the added resources before it reaches the cross-company denial checks.
    // Kyun: Configure shuda tools purane teen widgets aur TaskStatus widget ke sath apna MCP App resource bhi add karte hain.
    // Kya karta hai: Signed-in member ki resource list mein tamam configured widgets check karta hai.
    // Agar hata dein: Test naye resources par fail ho kar cross-company denial checks tak nahi pohanchta.
    const configuredWidgetUris = (Object.keys(toolUiConfigs) as ToolUiName[]).map(toolUiUri);
    expect(resources.map(({ uri }) => uri).sort()).toEqual([
      "ui://stockroom/order-form.html", "ui://stockroom/orders-table.html", "ui://stockroom/sales-chart.html",
      "ui://stockroom/task-status.html",
      ...configuredWidgetUris,
    ].sort());
    const noteUri = `stockroom://org/${companyB}/notes/${bOnly[3]}`;
    const noteRead = await callMcp(token, "resources/read", { uri: noteUri }, noteUri);
    expect(noteRead.error).toBeDefined();
    const promptList = await callMcp(token, "prompts/list");
    expect(promptList.error !== undefined || Array.isArray(readObject(promptList.result).prompts) &&
      (readObject(promptList.result).prompts as unknown[]).length === 0).toBe(true);
    const promptRead = await callMcp(token, "prompts/get", { name: `company-b-${crypto.randomUUID()}`, arguments: { orgId: companyB, userId: userBId } });
    expect(promptRead.error).toBeDefined();

    const removed = await env.AUTH_DB.prepare("DELETE FROM member WHERE userId = ?1 AND organizationId = ?2")
      .bind(userAId, companyA).run();
    expect(removed.meta.changes).toBe(1);
    // Why: Removing membership must revoke access on the next Worker request.
    // Kyun: Membership hatne par agli Worker request mein access band hona chahiye.
    // Does: Repeats the MCP call after removal through the same test helper.
    // Kya karta hai: Membership hatne ke baad wahi MCP call test helper se dobara karta hai.
    // If removed: This test would miss a Worker that keeps accepting a removed member.
    // Agar hata dein: Test removed member ko qabool karne wale Worker ko pakar nahi sakega.
    const afterRemoval = await fetchWorker(new Request(mcpResource, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2026-07-28", host: new URL(mcpResource).host },
      body: JSON.stringify({ jsonrpc: "2.0", id: "after-removal", method: "tools/list", params: {} }),
    }));
    expect(afterRemoval.status).toBe(403);
  } finally {
    await env.AUTH_DB.prepare("DELETE FROM member WHERE userId = ?1 AND organizationId = ?2").bind(userAId, companyA).run();
    await env.AUTH_DB.prepare('DELETE FROM "user" WHERE id = ?1').bind(userBId).run();
    if (priorRoute) {
      await env.AUTH_DB.prepare("INSERT INTO tenantDatabase (organizationId, tier, bindingName, updatedAt) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (organizationId) DO UPDATE SET tier = excluded.tier, bindingName = excluded.bindingName, updatedAt = excluded.updatedAt")
        .bind(companyB, priorRoute.tier, priorRoute.bindingName, priorRoute.updatedAt).run();
    } else {
      await env.AUTH_DB.prepare("DELETE FROM tenantDatabase WHERE organizationId = ?1").bind(companyB).run();
    }
    if (priorKv === null) await env.SETTINGS_KV.delete(bKvKey);
    else await env.SETTINGS_KV.put(bKvKey, priorKv);
    if (companyPlaybookChanged) {
      // Only the disposable database owner can remove a test-created settings row.
      const cleanupUrl = priorCompanyPlaybookB ? postgresUrl : inject("postgresTestOwnerUrl");
      await forTenant({ orgId: companyB, connectionString: cleanupUrl, onError: () => {} }, async (client) => {
        if (!priorCompanyPlaybookB) {
          await client.query("DELETE FROM sales.company_settings WHERE org_id = $1", [companyB]);
        } else {
          await client.query(`INSERT INTO sales.company_settings (org_id, currency, fiscal_year_start, sales_threshold, product_terms, sign_off_steps)
            VALUES ($1, $2, $3, $4, $5, $6::jsonb) ON CONFLICT (org_id) DO UPDATE SET currency = EXCLUDED.currency,
            fiscal_year_start = EXCLUDED.fiscal_year_start, sales_threshold = EXCLUDED.sales_threshold,
            product_terms = EXCLUDED.product_terms, sign_off_steps = EXCLUDED.sign_off_steps`,
          [companyB, priorCompanyPlaybookB.currency, priorCompanyPlaybookB.fiscal_year_start,
            priorCompanyPlaybookB.sales_threshold, priorCompanyPlaybookB.product_terms,
            priorCompanyPlaybookB.sign_off_steps]);
        }
      });
    }
    await env.AUTH_DB.prepare('DELETE FROM "user" WHERE id = ?1').bind(userAId).run();
  }
  }, 120_000);

it("keeps company B rows invisible when company A's sales WHERE predicate is removed", async () => {
  const queryWithoutOrgPredicate = reportSql("recent_orders")
    .replace("org_id = $1 AND ", "")
    .replace(/\$(\d+)/gu, (_match, number: string) => `$${Number(number) - 1}`);
  expect(queryWithoutOrgPredicate).not.toMatch(/org_id\s*=\s*\$1/u);
  const context = (orgId: string) => ({ orgId, connectionString: postgresUrl, onError: () => {} });
  const companyAResult = await forTenant(context(companyA), (client) =>
    client.query<{ id: string }>(queryWithoutOrgPredicate, ["2026-01-01", "2026-02-01"]));
  const companyBResult = await forTenant(context(companyB), (client) =>
    client.query<{ id: string }>(queryWithoutOrgPredicate, ["2026-01-01", "2026-02-01"]));
  expect(companyAResult.rows.some(({ id }) => id === bOnly[0])).toBe(false);
  expect(companyBResult.rows.some(({ id }) => id === bOnly[0])).toBe(true);
}, 30_000);
