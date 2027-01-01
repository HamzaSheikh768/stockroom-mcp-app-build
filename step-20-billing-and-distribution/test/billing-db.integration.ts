import { expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { migrate } from "../scripts/database";
import { forTenant, withPostgres } from "../src/postgres";
import { handleStripeWebhook, loadCheckout, lookupCheckout, storePlan, type WebhookActions } from "../src/stripe-webhook";
import { canRunPaidJob, plans } from "../src/billing-plans";
import { testConnections } from "../scripts/test-env";

const { ownerUrl, connectorUrl } = testConnections();
const onError = () => {};

it("resolves Checkout ownership without tenant context and ignores duplicate or older Stripe events", async () => {
  await withPostgres(ownerUrl, onError, migrate);
  const catalog = await withPostgres(connectorUrl, onError, async (client) =>
    (await client.query<{ name: "free" | "pro" | "team"; monthly_usd: number; monthly_calls: number;
      daily_calls: number; monthly_searches: number; monthly_imports: number; monthly_reports: number; stored_orders: number }>(
      "SELECT * FROM sales.billing_plans ORDER BY name")).rows);
  expect(catalog).toHaveLength(3);
  for (const row of catalog) expect(row).toMatchObject({ monthly_usd: plans[row.name].priceUsd,
    monthly_calls: plans[row.name].calls, daily_calls: plans[row.name].dailyCalls,
    monthly_searches: plans[row.name].searches, monthly_imports: plans[row.name].imports,
    monthly_reports: plans[row.name].reports, stored_orders: plans[row.name].orders });
  const orgId = `billing-integration-${crypto.randomUUID()}`;
  const sessionId = `cs_test_${crypto.randomUUID()}`;
  const subscriptionId = `sub_test_${crypto.randomUUID()}`;
  const ownerContext = { orgId, connectionString: ownerUrl, onError };
  const fakeD1 = { prepare: () => ({ bind: () => ({ first: async () => null }) }) };
  const bindings = { AUTH_DB: fakeD1, HYPERDRIVE: { connectionString: connectorUrl }, DATABASE_MODE: "development" } as never;
  try {
    await forTenant(ownerContext, async (client) => {
      await client.query("INSERT INTO sales.checkout_sessions (org_id,session_id,plan,price_id) VALUES ($1,$2,'pro','price_test')",
        [orgId, sessionId]);
    });
    expect(await lookupCheckout(sessionId, bindings)).toBe(orgId);
    expect(await loadCheckout(orgId, sessionId, bindings)).toMatchObject({ org_id: orgId, plan: "pro", price_id: "price_test" });
    const directRows = await withPostgres(connectorUrl, onError, async (client) =>
      (await client.query("SELECT org_id FROM sales.checkout_sessions WHERE session_id=$1", [sessionId])).rows);
    expect(directRows).toHaveLength(0);
    const first = await storePlan(orgId, "pro", "active", "cus_test", subscriptionId,
      { id: "evt_new", created: 200 }, bindings);
    const duplicate = await storePlan(orgId, "pro", "active", "cus_test", subscriptionId,
      { id: "evt_new", created: 200 }, bindings);
    const older = await storePlan(orgId, "free", "canceled", "cus_test", subscriptionId,
      { id: "evt_old", created: 199 }, bindings);
    const later = await storePlan(orgId, "pro", "active", "cus_test", subscriptionId,
      { id: "evt_later", created: 201 }, bindings);
    const replayAfterLater = await storePlan(orgId, "free", "canceled", "cus_test", subscriptionId,
      { id: "evt_new", created: 202 }, bindings);
    expect([first, duplicate, older, later, replayAfterLater]).toEqual([true, false, false, true, false]);
    const eventIds = await forTenant(ownerContext, async (client) =>
      (await client.query<{ event_id: string }>(
        "SELECT event_id FROM sales.billing_events WHERE org_id=$1 ORDER BY event_id", [orgId])).rows.map((row) => row.event_id));
    expect(eventIds).toEqual(["evt_later", "evt_new", "evt_old"]);
    const saved = await forTenant(ownerContext, async (client) =>
      (await client.query<{ plan: string; stripe_event_id: string }>(
        "SELECT plan,stripe_event_id FROM sales.company_billing WHERE org_id=$1", [orgId])).rows[0]);
    expect(saved).toMatchObject({ plan: "pro", stripe_event_id: "evt_later" });
    expect(canRunPaidJob(saved!.plan as "pro")).toBe(true);
    expect(await storePlan(orgId, "free", "canceled", "cus_test", subscriptionId,
      { id: "evt_cancel", created: 202 }, bindings)).toBe(true);
    const afterCancellation = await forTenant(ownerContext, async (client) =>
      (await client.query<{ plan: "free" | "pro" | "team" }>(
        "SELECT plan FROM sales.company_billing WHERE org_id=$1", [orgId])).rows[0]?.plan);
    expect(afterCancellation).toBe("free");
    expect(canRunPaidJob(afterCancellation!)).toBe(false);
  } finally {
    await forTenant(ownerContext, async (client) => {
      await client.query("DELETE FROM sales.billing_events WHERE org_id=$1", [orgId]);
      await client.query("DELETE FROM sales.company_billing WHERE org_id=$1", [orgId]);
      await client.query("DELETE FROM sales.checkout_sessions WHERE org_id=$1", [orgId]);
    });
  }
});

it("uses recorded Checkout ownership even when signed event metadata names another company", async () => {
  await withPostgres(ownerUrl, onError, migrate);
  const orgA = `checkout-a-${crypto.randomUUID()}`;
  const orgB = `checkout-b-${crypto.randomUUID()}`;
  const sessionId = `cs_test_${crypto.randomUUID()}`;
  const subscriptionId = `sub_test_${crypto.randomUUID()}`;
  const eventId = `evt_${crypto.randomUUID()}`;
  const secret = "whsec_synthetic_billing_db_test_secret";
  const fakeD1 = { prepare: () => ({ bind: () => ({ first: async () => null }) }) };
  const bindings = { AUTH_DB: fakeD1, HYPERDRIVE: { connectionString: connectorUrl }, DATABASE_MODE: "development",
    STRIPE_WEBHOOK_SECRET: secret, STRIPE_PRO_PRICE_ID: "price_test" } as never;
  const a = { orgId: orgA, connectionString: ownerUrl, onError };
  const b = { orgId: orgB, connectionString: ownerUrl, onError };
  try {
    await forTenant(a, (client) => client.query(
      "INSERT INTO sales.checkout_sessions (org_id,session_id,plan,price_id) VALUES ($1,$2,'pro','price_test')",
      [orgA, sessionId]));
    await forTenant(b, (client) => client.query(
      "INSERT INTO sales.company_billing (org_id,plan,subscription_status) VALUES ($1,'free','free')", [orgB]));
    const actions: WebhookActions = {
      lookupCheckout, loadCheckout, storePlan,
      lookupSubscription: async () => null,
      fetchSubscription: async () => ({ customer: "cus_test", status: "active",
        items: { data: [{ price: { id: "price_test" } }] } }),
      recordSubscription: async () => {},
    };
    const created = Math.floor(Date.now() / 1000);
    const body = JSON.stringify({ id: eventId, created, livemode: false, type: "checkout.session.completed",
      data: { object: { id: sessionId, subscription: subscriptionId, customer: "cus_test",
        metadata: { orgId: orgB } } } });
    const signature = `t=${created},v1=${createHmac("sha256", secret).update(`${created}.${body}`).digest("hex")}`;
    const response = await handleStripeWebhook(new Request("https://example.test/stripe/webhook", {
      method: "POST", body, headers: { "stripe-signature": signature },
    }), bindings, actions);
    expect(response.status).toBe(200);
    const planA = await forTenant(a, async (client) =>
      (await client.query<{ plan: string }>("SELECT plan FROM sales.company_billing WHERE org_id=$1", [orgA])).rows[0]?.plan);
    const planB = await forTenant(b, async (client) =>
      (await client.query<{ plan: string }>("SELECT plan FROM sales.company_billing WHERE org_id=$1", [orgB])).rows[0]?.plan);
    expect({ planA, planB }).toEqual({ planA: "pro", planB: "free" });
  } finally {
    await forTenant(a, async (client) => {
      await client.query("DELETE FROM sales.billing_events WHERE org_id=$1", [orgA]);
      await client.query("DELETE FROM sales.company_billing WHERE org_id=$1", [orgA]);
      await client.query("DELETE FROM sales.checkout_sessions WHERE org_id=$1", [orgA]);
    });
    await forTenant(b, (client) => client.query("DELETE FROM sales.company_billing WHERE org_id=$1", [orgB]));
  }
});
