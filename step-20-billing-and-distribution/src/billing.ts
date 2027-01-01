import { env } from "cloudflare:workers";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { forTenant } from "./postgres";
import { getCompanyBilling } from "./tenant";
import { isOrderWrite, plans, type PlanName, type UsageBucket } from "./billing-plans";
import { tenantDatabaseRoute, type TenantContext, type TenantDatabaseRoute } from "./tenant";

type BillingEnv = Env & { STRIPE_SECRET_KEY?: string; STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_PRO_PRICE_ID?: string; STRIPE_TEAM_PRICE_ID?: string; COMPANY_BILLING: DurableObjectNamespace;
  ENTERPRISE_HYPERDRIVE?: Hyperdrive };
const billingEnv = () => env as BillingEnv;
export const billingUrl = (base: string, path: "/billing/plans" | "/billing/return") => new URL(path, base).href;
const context = (tenant: TenantContext, route: TenantDatabaseRoute) => ({ orgId: tenant.orgId,
  connectionString: route.connectionString, viaHyperdrive: route.viaHyperdrive, onError: () => {} });

export async function currentPlan(tenant: TenantContext, route: TenantDatabaseRoute): Promise<PlanName> {
  const row = await forTenant(context(tenant, route), async (client) =>
    (await client.query<{ plan: PlanName }>("SELECT plan FROM sales.company_billing WHERE org_id=$1", [tenant.orgId])).rows[0]);
  return row && Object.hasOwn(plans, row.plan) ? row.plan : "free";
}

export async function checkPlanForTool(tenant: TenantContext, route: TenantDatabaseRoute,
  tool: string, bucket: UsageBucket, idempotencyKey?: string, projectedOrders = 1) {
  const plan = await currentPlan(tenant, route);
  if (isOrderWrite(tool) && projectedOrders > 0) {
    const rows = await forTenant(context(tenant, route), async (client) =>
      (await client.query<{ count: string }>("SELECT count(*)::text AS count FROM sales.orders WHERE org_id=$1", [tenant.orgId])).rows);
    if (Number(rows[0]?.count ?? 0) + projectedOrders > plans[plan].orders)
      return { plan, allowed: false as const, remaining: 0, used: Number(rows[0]?.count ?? 0), orderCapacityExceeded: true };
  }
  const result = await getCompanyBilling(billingEnv().COMPANY_BILLING, tenant.orgId).consume(plan, bucket, idempotencyKey);
  return { plan, ...result };
}

export async function checkPlatformBudget(limit: number): Promise<boolean> {
  return getCompanyBilling(billingEnv().COMPANY_BILLING, "__platform__").consumePlatform(limit);
}

export function quotaResponse(id: unknown, plan: PlanName, bucket: UsageBucket, upgradeUrl: string,
  exhausted: UsageBucket | "dailyCalls" = bucket, listing = false): Response {
  const label = exhausted === "dailyCalls" ? "daily tool-call" : `monthly ${exhausted}`;
  const reset = exhausted === "dailyCalls" ? "next UTC day" : "next UTC month";
  if (listing) {
    const message = `Your company's ${label} allowance is reached. It resets at the ${reset}. Check get_my_usage for current and remaining allowance.`;
    return Response.json({ jsonrpc: "2.0", id, result: { isError: true,
      content: [{ type: "text", text: message }], structuredContent: { message, exhausted } } });
  }
  const message = `Your company has reached the ${plan} plan's ${label} limit. It resets at the ${reset}. Check get_my_plan for usage, or ask a company admin to upgrade outside chat: ${upgradeUrl}`;
  return Response.json({ jsonrpc: "2.0", id, result: { isError: true,
    content: [{ type: "text", text: message }], structuredContent: { message, upgradeUrl, exhausted } } });
}

const planOutput = z.strictObject({ plan: z.enum(["free", "pro", "team"]), monthlyPriceUsd: z.number().int(),
  limits: z.strictObject({ calls: z.number().int(), dailyCalls: z.number().int(), searches: z.number().int(),
    imports: z.number().int(), reports: z.number().int(), orders: z.number().int() }),
  usage: z.strictObject({ calls: z.number().int(), dailyCalls: z.number().int(), searches: z.number().int(),
    imports: z.number().int(), reports: z.number().int() }), upgradeUrl: z.string().url() });

export function registerBillingTools(server: McpServer, tenant: TenantContext, route: TenantDatabaseRoute, listing = false): void {
  if (listing) {
    const usageOutput = z.strictObject({
      limits: z.strictObject({ calls: z.number().int(), dailyCalls: z.number().int(), searches: z.number().int(),
        imports: z.number().int(), reports: z.number().int(), orders: z.number().int() }),
      usage: z.strictObject({ calls: z.number().int(), dailyCalls: z.number().int(), searches: z.number().int(),
        imports: z.number().int(), reports: z.number().int() }),
      remaining: z.strictObject({ calls: z.number().int(), dailyCalls: z.number().int(), searches: z.number().int(),
        imports: z.number().int(), reports: z.number().int() }),
      dailyResetUtc: z.string(), monthlyResetUtc: z.string(),
    });
    server.registerTool("get_my_usage", { title: "My company usage",
      description: "Show the selected company's current and remaining tool allowances and UTC reset times.",
      inputSchema: z.strictObject({}), outputSchema: usageOutput,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, async () => {
      const plan = await currentPlan(tenant, route);
      const usage = await getCompanyBilling(billingEnv().COMPANY_BILLING, tenant.orgId).usage();
      const limits = plans[plan];
      const remaining = Object.fromEntries((["calls", "dailyCalls", "searches", "imports", "reports"] as const)
        .map((key) => [key, Math.max(0, limits[key] - usage[key])])) as Record<UsageBucket | "dailyCalls", number>;
      const now = new Date();
      const output = usageOutput.parse({ limits: { calls: limits.calls, dailyCalls: limits.dailyCalls,
        searches: limits.searches, imports: limits.imports, reports: limits.reports, orders: limits.orders },
        usage, remaining, dailyResetUtc: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString(),
        monthlyResetUtc: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString() });
      return { content: [{ type: "text", text: `Company usage: ${usage.calls}/${limits.calls} calls this UTC month and ${usage.dailyCalls}/${limits.dailyCalls} today. Daily reset: ${output.dailyResetUtc}. Monthly reset: ${output.monthlyResetUtc}.` }], structuredContent: output };
    });
    return;
  }
  server.registerTool("get_my_plan", { title: "My company plan and usage",
    description: "Show the selected company's current billing plan, monthly and daily usage, remaining limits, and external upgrade page. Use this before a costly report or import.",
    inputSchema: z.strictObject({}), outputSchema: planOutput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async () => {
    const plan = await currentPlan(tenant, route);
    const usage = await getCompanyBilling(billingEnv().COMPANY_BILLING, tenant.orgId).usage();
    const { calls, dailyCalls, searches, imports, reports, orders } = plans[plan];
    const output = planOutput.parse({ plan, monthlyPriceUsd: plans[plan].priceUsd,
      limits: { calls, dailyCalls, searches, imports, reports, orders }, usage,
      upgradeUrl: billingUrl(billingEnv().BETTER_AUTH_URL, "/billing/plans") });
    return { content: [{ type: "text", text: `Company plan: ${plan} ($${output.monthlyPriceUsd}/month). This UTC month: ${usage.calls}/${output.limits.calls} calls, ${usage.searches}/${output.limits.searches} AI searches, ${usage.imports}/${output.limits.imports} imports, ${usage.reports}/${output.limits.reports} reports. Today: ${usage.dailyCalls}/${output.limits.dailyCalls} calls. Upgrade: ${output.upgradeUrl}` }], structuredContent: output };
  });
  server.registerTool("request_upgrade", { title: "Upgrade company plan",
    description: "Company admin only. Open a Stripe test-mode subscription Checkout page outside chat for Pro or Team. Never collect payment details in chat. A signed webhook changes the plan after checkout.",
    inputSchema: z.strictObject({ plan: z.enum(["pro", "team"]) }),
    outputSchema: z.strictObject({ checkoutUrl: z.string().url(), message: z.string() }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  }, async ({ plan }) => {
    if (tenant.role !== "admin") return { isError: true, content: [{ type: "text", text: "Current company admin role required." }] };
    try {
      const checkoutUrl = await createCheckout(tenant, plan);
      return { content: [{ type: "text", text: `Open Stripe billing outside chat: ${checkoutUrl}. The plan changes only after Stripe confirms the subscription.` }],
        structuredContent: { checkoutUrl, message: "Open Stripe outside chat; no card details belong here." } };
    } catch {
      return { isError: true, content: [{ type: "text", text: "Stripe test-mode billing is unavailable. Check the configured prices and try again." }] };
    }
  });
}

export async function createCheckout(tenant: TenantContext, plan: "pro" | "team"): Promise<string> {
  if (tenant.role !== "admin") throw new Error("Current company admin role required.");
  const e = billingEnv();
  const key = e.STRIPE_SECRET_KEY;
  const price = plan === "pro" ? e.STRIPE_PRO_PRICE_ID : e.STRIPE_TEAM_PRICE_ID;
  if (!key?.startsWith("sk_test_") || !price?.startsWith("price_")) throw new Error("Stripe test-mode checkout is not configured.");
  const route = tenantDatabaseRoute(tenant, { shared: e.HYPERDRIVE, enterprise: e.ENTERPRISE_HYPERDRIVE,
    viaHyperdrive: e.DATABASE_MODE === "production" });
  if (!route) throw new Error("Company database route is unavailable.");
  const existing = await forTenant(context(tenant, route), async (client) =>
    (await client.query<{ plan: PlanName; stripe_customer_id: string | null }>(
      "SELECT plan,stripe_customer_id FROM sales.company_billing WHERE org_id=$1", [tenant.orgId])).rows[0]);
  if (existing?.plan === plan) throw new Error("Company is already on that plan.");
  if (existing && existing.plan !== "free") {
    if (!existing.stripe_customer_id) throw new Error("Existing subscription has no Stripe customer.");
    const portal = await fetch("https://api.stripe.com/v1/billing_portal/sessions", { method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ customer: existing.stripe_customer_id,
        return_url: billingUrl(e.BETTER_AUTH_URL, "/billing/return") }) });
    if (!portal.ok) throw new Error("Stripe customer portal is unavailable.");
    const session = await portal.json() as { url?: string };
    if (!session.url?.startsWith("https://billing.stripe.com/")) throw new Error("Unexpected Stripe portal URL.");
    return session.url;
  }
  const form = new URLSearchParams({ mode: "subscription", "line_items[0][price]": price,
    "line_items[0][quantity]": "1", success_url: `${billingUrl(e.BETTER_AUTH_URL, "/billing/return")}?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: billingUrl(e.BETTER_AUTH_URL, "/billing/plans") });
  const response = await fetch("https://api.stripe.com/v1/checkout/sessions", { method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded",
      "Idempotency-Key": `step20:${tenant.orgId}:${tenant.requestId}:${plan}` }, body: form });
  if (!response.ok) throw new Error("Stripe Checkout could not be started.");
  const session = await response.json() as { id?: string; url?: string; expires_at?: number };
  if (!session.id?.startsWith("cs_test_") || !session.url?.startsWith("https://checkout.stripe.com/")) throw new Error("Unexpected Stripe Checkout response.");
  await forTenant({ orgId: tenant.orgId, connectionString: e.HYPERDRIVE.connectionString,
    viaHyperdrive: e.DATABASE_MODE === "production", onError: () => {} }, async (client) => {
    await client.query(`INSERT INTO sales.checkout_sessions (org_id,session_id,plan,price_id)
      VALUES ($1,$2,$3,$4) ON CONFLICT (session_id) DO NOTHING`, [tenant.orgId, session.id, plan, price]);
    const owned = await client.query<{ plan: string; price_id: string }>(
      "SELECT plan,price_id FROM sales.checkout_sessions WHERE org_id=$1 AND session_id=$2",
      [tenant.orgId, session.id]);
    if (owned.rows[0]?.plan !== plan || owned.rows[0]?.price_id !== price) throw new Error("Checkout ownership could not be recorded.");
  });
  return session.url;
}

export function billingPage(returned = false): Response {
  const title = returned ? "Checkout returned" : "Stockroom plans";
  const cardContent = [
    { key: "free", name: "Free", audience: "For trying Stockroom", action: "Current starting plan", prompt: "", featured: false },
    { key: "pro", name: "Pro", audience: "For a growing distributor", action: "Copy Pro upgrade request", prompt: "Please upgrade my company to the Pro plan.", featured: true },
    { key: "team", name: "Team", audience: "For a busy sales team", action: "Copy Team upgrade request", prompt: "Please upgrade my company to the Team plan.", featured: false },
  ] as const;
  const count = (value: number) => value.toLocaleString("en-US");
  const cards = cardContent.map((card) => {
    const limits = plans[card.key];
    return { ...card, price: `$${limits.priceUsd}`, calls: `${count(limits.calls)} calls / month`, details: [
      `${count(limits.dailyCalls)} calls / day`, `${count(limits.searches)} AI searches / month`,
      ...(limits.imports ? [`${count(limits.imports)} imports and ${count(limits.reports)} reports / month`] : ["Sales dashboard and order tools"]),
      `Up to ${count(limits.orders)} stored orders`,
    ] };
  });
  const planCards = cards.map((card) => `<article class="plan${card.featured ? " plan-featured" : ""}">
    <div class="plan-inner"><div class="plan-top"><div class="plan-name">${card.name}</div>${card.featured ? '<span class="popular">Popular</span>' : ""}</div>
      <div class="price">${card.price}${card.price !== "$0" ? '<span class="per">/month</span>' : ""}</div>
      <div class="primary-limit">${card.calls}</div>
      ${card.prompt ? `<button class="plan-action" type="button" data-prompt="${card.prompt}">${card.action}</button>` : '<div class="plan-action plan-action-static">Included</div>'}
    </div>
    <div class="plan-details"><p class="audience">${card.audience}</p><ul>${card.details.map((detail) => `<li>${detail}</li>`).join("")}</ul></div>
  </article>`).join("");
  const content = returned
    ? `<main class="return-card"><span class="eyebrow">STOCKROOM / BILLING</span><h1>Checkout returned</h1><p>Stripe has returned you to Stockroom. Your plan changes after the signed Stripe webhook confirms an active subscription.</p><p>Ask the assistant for <strong>get_my_plan</strong> to check the current status.</p><a href="/billing/plans">View plans</a></main>`
    : `<main class="page"><header><span class="eyebrow">STOCKROOM / BILLING</span><h1>Plans for every stage of sales</h1><p>Choose the monthly capacity that fits your company.</p></header><section class="plans" aria-label="Stockroom plans">${planCards}</section><p class="checkout-note">To change plans, ask the assistant as a company owner or admin. Paste the copied request in chat. Payment opens on Stripe outside the chat.</p><p class="copy-status" role="status" aria-live="polite"></p></main>`;
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${title}</title><style>
    @property --glow-angle{syntax:"<angle>";inherits:false;initial-value:40deg}
    :root{font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#111827;background:#f8fafc;font-synthesis:none}
    *{box-sizing:border-box}body{margin:0;min-height:100vh;background:radial-gradient(circle at 50% 0%,#eaf2ff 0,#f8fafc 44%,#fff 100%)}
    .page{max-width:1160px;margin:0 auto;padding:76px 24px 56px}header{text-align:center;margin-bottom:48px}.eyebrow{display:block;color:#2766c5;font-size:.72rem;font-weight:800;letter-spacing:.18em;margin-bottom:13px}h1{font-size:clamp(2.1rem,4vw,3.6rem);letter-spacing:-.055em;line-height:1.1;margin:0 0 14px}header p{color:#667085;font-size:1.05rem;margin:0}
    .plans{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px;align-items:stretch}.plan{--glow-angle:40deg;position:relative;isolation:isolate;min-width:0;padding:7px;border:1px solid #e2e7ee;border-radius:20px;background:#fff;box-shadow:0 18px 26px -19px #17243b55,0 3px 8px #17243b0b;transition:transform .2s ease,box-shadow .2s ease}.plan:hover,.plan:focus-within{transform:translateY(-4px);box-shadow:0 26px 34px -20px #17243b66,0 5px 12px #17243b12}
    .plan-featured::before,.plan-featured::after{content:"";position:absolute;inset:-2px;border-radius:22px;background:conic-gradient(from var(--glow-angle),transparent 0 45%,#3b82f6 57%,#80b7ff 65%,#b6d8ff 72%,transparent 84%);z-index:-1;animation:glow-spin 5s linear infinite}.plan-featured::after{filter:blur(13px);opacity:.44}.plan-featured{border-color:#b8d3ff}@keyframes glow-spin{to{--glow-angle:400deg}}
    .plan-inner{min-height:225px;padding:23px 22px 20px;border:1px solid #e1e4e9;border-radius:16px;background:#f6f7f9;display:flex;flex-direction:column}.plan-top{display:flex;justify-content:space-between;align-items:center;gap:8px;min-height:24px}.plan-name{font-size:1.03rem;font-weight:700;color:#657080}.popular{border:1px solid #bdd2f7;border-radius:100px;padding:4px 10px;font-size:.72rem;color:#275cac;background:#e8f1ff}.price{font-size:2.65rem;font-weight:780;letter-spacing:-.06em;line-height:1.1;margin-top:34px;white-space:nowrap}.per{font-size:1rem;font-weight:400;letter-spacing:0;color:#596475;margin-left:4px}.primary-limit{color:#556173;margin-top:8px;font-size:.92rem}.plan-action{border:1px solid #d5dbe5;border-radius:10px;min-height:46px;width:100%;margin-top:auto;padding:11px 14px;background:#fff;color:#17243b;font:inherit;font-weight:650;font-size:.9rem;cursor:pointer}.plan-action:hover{border-color:#3b82f6;color:#1c58ad}.plan-featured .plan-action{background:#101c2e;color:#fff;border-color:#101c2e}.plan-featured .plan-action:hover{background:#2454a1}.plan-action-static{display:flex;align-items:center;justify-content:center;cursor:default;color:#697586}.plan-action-static:hover{border-color:#d5dbe5;color:#697586}
    .plan-details{padding:25px 16px 12px}.audience{color:#687386;margin:0 0 23px;font-size:.92rem}.plan-details ul{list-style:none;margin:0;padding:0;display:grid;gap:18px}.plan-details li{display:flex;align-items:flex-start;gap:12px;color:#3b4655;font-size:.92rem;line-height:1.45}.plan-details li::before{content:"✓";display:grid;place-items:center;flex:none;width:20px;height:20px;border:1.5px solid #2563eb;border-radius:50%;color:#2563eb;font-size:.72rem;font-weight:700;margin-top:1px}.checkout-note{max-width:680px;text-align:center;color:#667085;font-size:.9rem;line-height:1.6;margin:30px auto 0}.copy-status{text-align:center;min-height:1.5em;color:#1c58ad;font-weight:650}.return-card{max-width:580px;margin:12vh auto;padding:36px;border:1px solid #d9e3f2;border-radius:18px;background:#fff;box-shadow:0 18px 35px -25px #17243b55}.return-card h1{font-size:2rem}.return-card p{line-height:1.6;color:#465364}.return-card a{color:#245bb4;font-weight:650}
    button:focus-visible,a:focus-visible{outline:3px solid #3b82f6;outline-offset:3px}@media(max-width:800px){.page{padding-top:48px}.plans{grid-template-columns:1fr;max-width:490px;margin:0 auto}.plan-inner{min-height:210px}.price{margin-top:24px}}@media(prefers-reduced-motion:reduce){.plan,.plan-featured::before,.plan-featured::after{animation:none;transition:none}.plan:hover,.plan:focus-within{transform:none}}
  </style></head><body>${content}<script>document.querySelectorAll('[data-prompt]').forEach(button=>button.addEventListener('click',async()=>{const status=document.querySelector('.copy-status');try{await navigator.clipboard.writeText(button.dataset.prompt);status.textContent='Upgrade request copied. Paste it in your chat with the assistant.'}catch{status.textContent=button.dataset.prompt+' Copy this request into your chat with the assistant.'}}))</script></body></html>`,
    { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
