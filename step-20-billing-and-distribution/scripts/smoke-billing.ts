import { createHmac, randomUUID } from "node:crypto";

const base = "https://learn-mcp-step-20.sheikhhamza.workers.dev";
const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
if (!webhookSecret?.startsWith("whsec_")) throw new Error("The local Stripe webhook signing secret is missing.");

const plans = await fetch(`${base}/billing/plans`);
const plansText = await plans.text();
if (plans.status !== 200 || !plansText.includes("$49") || !plansText.includes("$149"))
  throw new Error(`Billing plans page failed (${plans.status}).`);

const unauthenticated = await fetch(`${base}/mcp`, { headers: { Accept: "application/json" } });
if (unauthenticated.status !== 401) throw new Error(`MCP auth gate changed (${unauthenticated.status}).`);

const invalid = await fetch(`${base}/stripe/webhook`, { method: "POST", body: "{}",
  headers: { "stripe-signature": "t=0,v1=invalid", "Content-Type": "application/json" } });
if (invalid.status !== 400) throw new Error(`Invalid Stripe signature was not rejected (${invalid.status}).`);

const now = Math.floor(Date.now() / 1000);
const body = JSON.stringify({ id: `evt_${randomUUID().replaceAll("-", "")}`, created: now,
  livemode: false, type: "checkout.session.completed", data: { object: {
    id: `cs_test_${randomUUID().replaceAll("-", "")}`,
    subscription: `sub_${randomUUID().replaceAll("-", "")}`,
    customer: `cus_${randomUUID().replaceAll("-", "")}`,
    metadata: { orgId: "untrusted-metadata-must-not-select-a-company" },
  } } });
const digest = createHmac("sha256", webhookSecret).update(`${now}.${body}`).digest("hex");
const unknown = await fetch(`${base}/stripe/webhook`, { method: "POST", body,
  headers: { "stripe-signature": `t=${now},v1=${digest}`, "Content-Type": "application/json" } });
if (unknown.status !== 403) throw new Error(`Signed, unrecorded Checkout was not refused (${unknown.status}: ${await unknown.text()}).`);

console.log("Live Step 20 billing smoke passed:", { plans: plans.status, mcpUnauthenticated: unauthenticated.status,
  invalidSignature: invalid.status, unrecordedCheckout: unknown.status });
