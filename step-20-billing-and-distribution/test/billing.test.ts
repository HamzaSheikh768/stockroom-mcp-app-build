import { env } from "cloudflare:workers";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, McpServer } from "@modelcontextprotocol/server";
import { expect, it } from "vitest";
import { getCompanyBilling } from "../src/tenant";
import { canRunPaidJob, usageBucket, utcPeriod } from "../src/billing-plans";
import { requiresAdminRole } from "../src/tool-scopes";
import { mintUpgradeState, verifyUpgradeState } from "../src/upgrade-state";
import { billingPage, billingUrl, registerBillingTools } from "../src/billing";
import { quotaResponse } from "../src/billing";
import { handleStripeWebhook, verifyStripeSignature, type WebhookActions } from "../src/stripe-webhook";
import { registerToolWidgets } from "../src/tool-widgets";
import { toolUiUri } from "../src/tool-ui-config";
import { widgetHtml } from "../src/widgets/generated";

const billing = (orgId: string) => getCompanyBilling(env.COMPANY_BILLING, orgId);

it("builds billing links with one path separator even when the auth URL ends in a slash", () => {
  expect(billingUrl("https://stockroom.example/", "/billing/plans"))
    .toBe("https://stockroom.example/billing/plans");
  expect(billingUrl("https://stockroom.example/", "/billing/return"))
    .toBe("https://stockroom.example/billing/return");
});

it("renders the three plan cards with live limits and an external-payment explanation", async () => {
  const page = await billingPage().text();
  expect(page.match(/<article class="plan/g)).toHaveLength(3);
  expect(page).toContain("$49");
  expect(page).toContain("3,000 calls / month");
  expect(page).toContain("$149");
  expect(page).toContain("15,000 calls / month");
  expect(page).toContain("@keyframes glow-spin");
  expect(page).toContain("prefers-reduced-motion:reduce");
  expect(page).toContain("Payment opens on Stripe outside the chat.");
  expect(page).not.toContain("checkout.stripe.com");
});

it("counts twenty concurrent company calls atomically against the daily limit", async () => {
  const store = billing(`concurrent-${crypto.randomUUID()}`);
  const attempts = await Promise.all(Array.from({ length: 20 }, () => store.consume("free", "calls")));
  expect(attempts.filter((result) => result.allowed)).toHaveLength(10);
  expect((await store.usage()).calls).toBe(10);
  expect((await store.usage()).dailyCalls).toBe(10);
});

it("enforces the service-wide budget atomically", async () => {
  const store = billing(`platform-budget-test-${crypto.randomUUID()}`);
  const attempts = await Promise.all(Array.from({ length: 20 }, () => store.consumePlatform(10)));
  expect(attempts.filter(Boolean)).toHaveLength(10);
});

it("refuses a non-admin company member's upgrade tool call", async () => {
  const server = new McpServer({ name: "billing-role-test", version: "1.0.0" });
  registerBillingTools(server, { orgId: "company-a", userId: "member-a", role: "member", tier: "shared", requestId: "test" },
    { connectionString: "postgres://unused:unused@localhost:5432/unused", viaHyperdrive: false });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "billing-role-client", version: "1.0.0" });
  try {
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    const result = await client.callTool({ name: "request_upgrade", arguments: { plan: "pro" } });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: "text", text: "Current company admin role required." }]);
  } finally {
    await client.close().catch(() => {});
    await server.close().catch(() => {});
  }
});

it("lists only neutral usage in public ChatGPT mode and keeps its widget free of payment copy", async () => {
  const server = new McpServer({ name: "listing-billing-test", version: "1.0.0" });
  registerToolWidgets(server, true);
  registerBillingTools(server, { orgId: "company-a", userId: "member-a", role: "member", tier: "shared", requestId: "test" },
    { connectionString: "postgres://unused:unused@localhost:5432/unused", viaHyperdrive: false }, true);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "listing-client", version: "1.0.0" });
  try {
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    const tools = await client.listTools();
    expect(tools.tools.map((tool) => tool.name)).toEqual(["get_my_usage"]);
    const resources = await client.listResources();
    expect(resources.resources.map((resource) => resource.uri)).toContain(toolUiUri("get_my_usage"));
    expect(resources.resources.map((resource) => resource.uri)).not.toContain(toolUiUri("get_my_plan"));
    const usage = await client.readResource({ uri: toolUiUri("get_my_usage") });
    const content = usage.contents[0];
    const html = content && "text" in content ? content.text : "";
    expect(html).toContain("Company usage");
    for (const phrase of ["View plans", "Stripe", "Checkout", "upgradeUrl", "monthlyPriceUsd"]) expect(html).not.toContain(phrase);
    expect(widgetHtml["usage-panel"]).toBe(html);
    for (const phrase of ["View plans", "Stripe", "Checkout", "upgradeUrl", "monthlyPriceUsd"])
      expect(widgetHtml["tool-panel-listing"]).not.toContain(phrase);
  } finally {
    await client.close().catch(() => {});
    await server.close().catch(() => {});
  }
});

it("returns a neutral quota error in public ChatGPT mode", async () => {
  const response = quotaResponse(1, "free", "imports", "https://example.test/billing/plans", "imports", true);
  const body = await response.json() as { result: { content: Array<{ text: string }>; structuredContent: Record<string, unknown> } };
  expect(body.result.content[0]?.text).toContain("next UTC month");
  expect(JSON.stringify(body)).not.toMatch(/free|plan|upgrade|checkout|stripe|https:\/\//i);
});

it("isolates companies, preserves retry keys, and resets by UTC period", async () => {
  const first = billing(`first-${crypto.randomUUID()}`);
  const second = billing(`second-${crypto.randomUUID()}`);
  const december = Date.parse("2026-12-31T23:59:59Z");
  expect(utcPeriod(december)).toEqual({ month: "2026-12", day: "2026-12-31" });
  expect(utcPeriod(december + 1000)).toEqual({ month: "2027-01", day: "2027-01-01" });
  expect((await first.consume("pro", "imports", "user:import-1", december)).allowed).toBe(true);
  expect((await first.consume("pro", "imports", "user:import-1", december)).allowed).toBe(true);
  expect((await first.usage(december)).imports).toBe(1);
  expect((await first.usage(december)).calls).toBe(1);
  expect((await second.usage(december)).imports).toBe(0);
  expect((await first.usage(december + 1000)).imports).toBe(0);
});

it("rejects a paid-job retry after downgrade and identifies the exhausted limit", async () => {
  const store = billing(`downgrade-${crypto.randomUUID()}`);
  expect((await store.consume("pro", "imports", "user:import-1")).allowed).toBe(true);
  const denied = await store.consume("free", "imports", "user:import-1");
  expect(denied).toMatchObject({ allowed: false, exhausted: "imports" });
  const daily = await Promise.all(Array.from({ length: 11 }, () => store.consume("free", "calls")));
  expect(daily.at(-1)).toMatchObject({ allowed: false, exhausted: "dailyCalls" });
  const response = await quotaResponse(1, "free", "calls", "https://example.test/billing/plans", "dailyCalls");
  const body = await response.json() as { result: { structuredContent: { exhausted: string; upgradeUrl: string }; content: Array<{ text: string }> } };
  expect(body.result.structuredContent).toMatchObject({ exhausted: "dailyCalls", upgradeUrl: "https://example.test/billing/plans" });
  expect(body.result.content[0]?.text).toContain("next UTC day");
});

it("rejects an altered or stale Stripe signature and a cross-company checkout webhook", async () => {
  const secret = "whsec_test_only_this_is_a_synthetic_secret";
  const timestamp = Math.floor(Date.now() / 1000);
  const orgA = `webhook-a-${crypto.randomUUID()}`;
  const orgB = `webhook-b-${crypto.randomUUID()}`;
  const session = `cs_test_${crypto.randomUUID()}`;
  const body = JSON.stringify({ id: "evt_test", created: timestamp, livemode: false, type: "checkout.session.completed",
    data: { object: { id: session, subscription: "sub_test", customer: "cus_test", metadata: { orgId: orgB } } } });
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${body}`)));
  const signature = `t=${timestamp},v1=${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  expect(await verifyStripeSignature(body, signature, secret)).toBe(true);
  expect(await verifyStripeSignature(`${body} `, signature, secret)).toBe(false);
  expect(await verifyStripeSignature(body, signature, secret, Date.now() + 301_000)).toBe(false);
  const changed: string[] = [];
  const actions: WebhookActions = {
    lookupCheckout: async () => orgA,
    loadCheckout: async () => ({ org_id: orgA, plan: "pro", price_id: "price_pro_test", subscription_id: null }),
    lookupSubscription: async () => orgA,
    fetchSubscription: async () => ({ customer: "cus_test", status: "active", items: { data: [{ price: { id: "price_pro_test" } }] } }),
    recordSubscription: async () => {},
    storePlan: async (orgId) => { changed.push(orgId); return true; },
  };
  const result = await handleStripeWebhook(new Request("https://example.test/stripe/webhook", { method: "POST", body,
    headers: { "stripe-signature": signature } }), { STRIPE_WEBHOOK_SECRET: secret, STRIPE_PRO_PRICE_ID: "price_pro_test" } as never, actions);
  expect(result.status).toBe(200);
  expect(changed).toEqual([orgA]);
  expect(changed).not.toContain(orgB);
});

it("classifies costly tools and keeps billing controls available after quota", () => {
  expect(usageBucket("show_sales_dashboard")).toBe("calls");
  expect(usageBucket("find_products")).toBe("searches");
  expect(usageBucket("bulk_import_orders")).toBe("imports");
  expect(usageBucket("start_sales_report")).toBe("reports");
  expect(usageBucket("get_my_plan")).toBeNull();
  expect(usageBucket("request_upgrade")).toBeNull();
  expect(requiresAdminRole("request_upgrade")).toBe(true);
  expect(canRunPaidJob("pro")).toBe(true);
  expect(canRunPaidJob("free")).toBe(false);
});

it("seals URL checkout state to the selected company, admin, and requested plan", async () => {
  const secret = "test-only-step-20-upgrade-state-key-at-least-32-chars";
  const tenant = { orgId: "company-a", userId: "admin-a", role: "admin" as const,
    tier: "shared" as const, requestId: "request-1" };
  const state = await mintUpgradeState(secret, tenant, "pro");
  expect(await verifyUpgradeState(secret, tenant, "pro", state)).toBe(true);
  expect(await verifyUpgradeState(secret, { ...tenant, orgId: "company-b" }, "pro", state)).toBe(false);
  expect(await verifyUpgradeState(secret, { ...tenant, userId: "other-user" }, "pro", state)).toBe(false);
  expect(await verifyUpgradeState(secret, tenant, "team", state)).toBe(false);
});
