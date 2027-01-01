import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { forTenant, lookupStripeCompany } from "./postgres";
import type { PlanName } from "./billing-plans";
import { tenantDatabaseRoute, type TenantContext } from "./tenant";

type StripeBindings = Env & { STRIPE_SECRET_KEY?: string; STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_PRO_PRICE_ID?: string; STRIPE_TEAM_PRICE_ID?: string;
  ENTERPRISE_HYPERDRIVE?: Hyperdrive };

const eventSchema = z.object({ id: z.string().startsWith("evt_"), created: z.number().int().positive(),
  livemode: z.literal(false), type: z.string(), data: z.object({ object: z.record(z.string(), z.unknown()) }) });

export async function verifyStripeSignature(body: string, header: string | null, secret: string, now = Date.now()): Promise<boolean> {
  if (!secret.startsWith("whsec_") || !header) return false;
  const pieces = new Map(header.split(",").map((part) => part.trim().split("=", 2) as [string, string]));
  const timestamp = Number(pieces.get("t"));
  if (!Number.isSafeInteger(timestamp) || Math.abs(now - timestamp * 1000) > 300_000) return false;
  const signatures = header.split(",").map((part) => part.trim()).filter((part) => part.startsWith("v1=")).map((part) => part.slice(3));
  if (!signatures.length) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signed = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${body}`)));
  return signatures.some((hex) => {
    if (!/^[a-f0-9]{64}$/i.test(hex)) return false;
    return timingSafeEqual(signed, Uint8Array.from(hex.match(/../g)!, (pair) => Number.parseInt(pair, 16)));
  });
}

function str(value: unknown): string | null { return typeof value === "string" && value ? value : null; }
function nested(object: Record<string, unknown>, key: string): Record<string, unknown> {
  const value = object[key]; return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function subscriptionPrice(subscription: Record<string, unknown>): string | null {
  const items = nested(subscription, "items").data;
  const first = Array.isArray(items) ? items[0] : null;
  return first && typeof first === "object" ? str(nested(first as Record<string, unknown>, "price").id) : null;
}
function pricePlan(price: string | null, env: StripeBindings): PlanName | null {
  if (price && price === env.STRIPE_PRO_PRICE_ID) return "pro";
  if (price && price === env.STRIPE_TEAM_PRICE_ID) return "team";
  return null;
}

export type CheckoutOwner = { org_id: string; plan: "pro" | "team"; price_id: string; subscription_id: string | null };
export async function lookupCheckout(sessionId: string, env: StripeBindings): Promise<string | null> {
  return lookupStripeCompany(env.HYPERDRIVE.connectionString, "checkout", sessionId, env.DATABASE_MODE === "production");
}
export async function loadCheckout(orgId: string, sessionId: string, env: StripeBindings): Promise<CheckoutOwner | null> {
  return forTenant({ orgId, connectionString: env.HYPERDRIVE.connectionString,
    viaHyperdrive: env.DATABASE_MODE === "production", onError: () => {} }, async (client) => {
    const result = await client.query<CheckoutOwner>(
      "SELECT org_id,plan,price_id,subscription_id FROM sales.checkout_sessions WHERE org_id=$1 AND session_id=$2",
      [orgId, sessionId]);
    return result.rows[0] ?? null;
  });
}
async function lookupSubscription(subscriptionId: string, env: StripeBindings): Promise<string | null> {
  return lookupStripeCompany(env.HYPERDRIVE.connectionString, "subscription", subscriptionId, env.DATABASE_MODE === "production");
}
async function recordSubscription(owner: CheckoutOwner, sessionId: string, subscriptionId: string,
  customerId: string, env: StripeBindings): Promise<void> {
  await forTenant({ orgId: owner.org_id, connectionString: env.HYPERDRIVE.connectionString,
    viaHyperdrive: env.DATABASE_MODE === "production", onError: () => {} }, async (client) => {
    const result = await client.query(`UPDATE sales.checkout_sessions SET subscription_id=$3,customer_id=$4,completed_at=now()
      WHERE org_id=$1 AND session_id=$2 AND (subscription_id IS NULL OR subscription_id=$3)`,
    [owner.org_id, sessionId, subscriptionId, customerId]);
    if (!result.rowCount) throw new Error("Checkout session ownership changed.");
  });
}

async function routeFor(orgId: string, env: StripeBindings) {
  const row = await env.AUTH_DB.prepare("SELECT tier,bindingName FROM tenantDatabase WHERE organizationId=?1 LIMIT 1")
    .bind(orgId).first<{ tier: string; bindingName: string }>();
  const tier = row?.tier === "enterprise" && row.bindingName === "ENTERPRISE_HYPERDRIVE" ? "enterprise" :
    (!row || row.tier === "shared" && row.bindingName === "HYPERDRIVE") ? "shared" : null;
  if (!tier) return null;
  const tenant: TenantContext = { orgId, userId: "stripe-webhook", role: "admin", tier, requestId: crypto.randomUUID() };
  const route = tenantDatabaseRoute(tenant, { shared: env.HYPERDRIVE, enterprise: env.ENTERPRISE_HYPERDRIVE,
    viaHyperdrive: env.DATABASE_MODE === "production" });
  return route ? { tenant, route } : null;
}

export async function storePlan(orgId: string, plan: PlanName, status: string, customerId: string | null,
  subscriptionId: string, event: { id: string; created: number }, env: StripeBindings): Promise<boolean> {
  const selected = await routeFor(orgId, env);
  if (!selected) throw new Error("Company database route is unavailable.");
  const ctx = { orgId, connectionString: selected.route.connectionString, viaHyperdrive: selected.route.viaHyperdrive, onError: () => {} };
  return forTenant(ctx, async (client) => {
    const claimed = await client.query(`INSERT INTO sales.billing_events (event_id,org_id,event_created)
      VALUES ($2,$1,$3) ON CONFLICT (event_id) DO NOTHING RETURNING event_id`,
      [orgId, event.id, event.created]);
    if (!claimed.rowCount) return false;
    const result = await client.query(`INSERT INTO sales.company_billing
      (org_id,plan,stripe_customer_id,stripe_subscription_id,subscription_status,stripe_event_created,stripe_event_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT (org_id) DO UPDATE SET plan=EXCLUDED.plan,stripe_customer_id=EXCLUDED.stripe_customer_id,
        stripe_subscription_id=EXCLUDED.stripe_subscription_id,subscription_status=EXCLUDED.subscription_status,
        stripe_event_created=EXCLUDED.stripe_event_created,stripe_event_id=EXCLUDED.stripe_event_id,updated_at=now()
      WHERE sales.company_billing.stripe_event_created <= EXCLUDED.stripe_event_created
        AND sales.company_billing.stripe_event_id IS DISTINCT FROM EXCLUDED.stripe_event_id
      RETURNING org_id`, [orgId, plan, customerId, subscriptionId, status, event.created, event.id]);
    return Boolean(result.rowCount);
  });
}

async function fetchSubscription(id: string, env: StripeBindings): Promise<Record<string, unknown>> {
  if (!env.STRIPE_SECRET_KEY?.startsWith("sk_test_")) throw new Error("Stripe test key is missing.");
  const response = await fetch(`https://api.stripe.com/v1/subscriptions/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}` } });
  if (!response.ok) throw new Error("Stripe subscription lookup failed.");
  return await response.json() as Record<string, unknown>;
}

type StripeEventId = { id: string; created: number };
export type WebhookActions = {
  lookupCheckout: typeof lookupCheckout;
  loadCheckout: typeof loadCheckout;
  lookupSubscription: typeof lookupSubscription;
  fetchSubscription: typeof fetchSubscription;
  recordSubscription: typeof recordSubscription;
  storePlan: (orgId: string, plan: PlanName, status: string, customerId: string | null,
    subscriptionId: string, event: StripeEventId, env: StripeBindings) => Promise<boolean>;
};
const defaultActions: WebhookActions = { lookupCheckout, loadCheckout, lookupSubscription, fetchSubscription, recordSubscription, storePlan };

export async function handleStripeWebhook(request: Request, env: StripeBindings, actions: WebhookActions = defaultActions): Promise<Response> {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const body = await request.text();
  if (body.length > 65_536 || !await verifyStripeSignature(body, request.headers.get("stripe-signature"), env.STRIPE_WEBHOOK_SECRET ?? ""))
    return new Response("Invalid Stripe signature", { status: 400 });
  let raw: unknown;
  try { raw = JSON.parse(body); } catch { return new Response("Invalid Stripe event JSON", { status: 400 }); }
  const parsed = eventSchema.safeParse(raw);
  if (!parsed.success) return new Response("Invalid test event", { status: 400 });
  const event = parsed.data;
  const object = event.data.object;
  if (event.type === "checkout.session.completed") {
    const sessionId = str(object.id), subscriptionId = str(object.subscription), customerId = str(object.customer);
    if (!sessionId || !subscriptionId || !customerId) return new Response("Incomplete checkout", { status: 400 });
    const orgId = await actions.lookupCheckout(sessionId, env);
    if (!orgId) return new Response("Checkout session is not recorded", { status: 403 });
    const owner = await actions.loadCheckout(orgId, sessionId, env);
    if (!owner || owner.subscription_id && owner.subscription_id !== subscriptionId)
      return new Response("Checkout session is not recorded", { status: 403 });
    const subscription = await actions.fetchSubscription(subscriptionId, env);
    if (str(subscription.customer) !== customerId) return new Response("Checkout customer mismatch", { status: 403 });
    const actualPlan = pricePlan(subscriptionPrice(subscription), env);
    if (actualPlan !== owner.plan || subscriptionPrice(subscription) !== owner.price_id)
      return new Response("Checkout price mismatch", { status: 403 });
    await actions.recordSubscription(owner, sessionId, subscriptionId, customerId, env);
    const status = str(subscription.status) ?? "unknown";
    await actions.storePlan(owner.org_id, status === "active" || status === "trialing" ? owner.plan : "free",
      status, customerId, subscriptionId, event, env);
    return new Response("ok");
  }
  if (["customer.subscription.updated", "customer.subscription.deleted"].includes(event.type)) {
    const subscriptionId = str(object.id);
    if (!subscriptionId) return new Response("Ignored unlinked subscription");
    const orgId = await actions.lookupSubscription(subscriptionId, env);
    if (!orgId) return new Response("Subscription is not recorded", { status: 403 });
    const latest = event.type === "customer.subscription.deleted" ? object : await actions.fetchSubscription(subscriptionId, env);
    const status = event.type === "customer.subscription.deleted" ? "canceled" : str(latest.status) ?? "unknown";
    const selectedPlan = pricePlan(subscriptionPrice(latest), env);
    const active = status === "active" || status === "trialing";
    const plan: PlanName = active && selectedPlan ? selectedPlan : "free";
    await actions.storePlan(orgId, plan, active && !selectedPlan ? "unrecognized_price" : status,
      str(latest.customer), subscriptionId, event, env);
  }
  return new Response("ok");
}
