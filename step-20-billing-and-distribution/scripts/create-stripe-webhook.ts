import { readFileSync, writeFileSync } from "node:fs";

const key = process.env.STRIPE_SECRET_KEY;
if (!key?.startsWith("sk_test_")) throw new Error("Set a Stripe test-mode secret key in .dev.vars.");
const url = "https://learn-mcp-step-20.sheikhhamza.workers.dev/stripe/webhook";
const list = await fetch("https://api.stripe.com/v1/webhook_endpoints?limit=100", {
  headers: { Authorization: `Bearer ${key}` },
});
if (!list.ok) throw new Error(`Could not inspect Stripe test webhook endpoints (${list.status}).`);
const existing = await list.json() as { data?: Array<{ id: string; url: string; status: string }> };
if (existing.data?.some((item) => item.url === url && item.status === "enabled")) {
  console.log("Stripe test webhook endpoint already exists. Keep its current signing secret.");
  process.exit(0);
}
const form = new URLSearchParams({ url, "enabled_events[0]": "checkout.session.completed",
  "enabled_events[1]": "customer.subscription.updated", "enabled_events[2]": "customer.subscription.deleted",
  description: "Stockroom Step 20 billing test webhook" });
const response = await fetch("https://api.stripe.com/v1/webhook_endpoints", { method: "POST", body: form,
  headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded",
    "Idempotency-Key": "learn-mcp-step-20-webhook-v1" } });
if (!response.ok) throw new Error(`Could not create Stripe test webhook endpoint (${response.status}).`);
const created = await response.json() as { id?: string; secret?: string };
if (!created.id?.startsWith("we_") || !created.secret?.startsWith("whsec_")) throw new Error("Stripe did not return a webhook signing secret.");
const path = ".dev.vars";
const source = readFileSync(path, "utf8");
if (!/^STRIPE_WEBHOOK_SECRET=.*$/m.test(source)) throw new Error("STRIPE_WEBHOOK_SECRET is absent from .dev.vars.");
writeFileSync(path, source.replace(/^STRIPE_WEBHOOK_SECRET=.*$/m, `STRIPE_WEBHOOK_SECRET=${created.secret}`),
  { encoding: "utf8", mode: 0o600 });
console.log("Stripe test webhook endpoint created and signing secret saved locally. Endpoint ID:", created.id);
