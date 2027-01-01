import { readFileSync, writeFileSync } from "node:fs";

const key = process.env.STRIPE_SECRET_KEY;
if (!key?.startsWith("sk_test_")) throw new Error("Set a Stripe test-mode STRIPE_SECRET_KEY in .dev.vars.");

async function stripe(path: string, form?: URLSearchParams): Promise<Record<string, unknown>> {
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    ...(form ? { method: "POST", body: form } : {}),
    headers: { Authorization: `Bearer ${key}`, ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
      ...(form ? { "Idempotency-Key": `learn-mcp-step-20:${path}:${form.get("lookup_key") ?? form.get("name") ?? "catalog"}` } : {}) },
  });
  if (!response.ok) throw new Error(`Stripe test catalog request failed (${response.status}) at ${path}.`);
  return await response.json() as Record<string, unknown>;
}

async function priceFor(plan: "pro" | "team", dollars: number): Promise<string> {
  const lookupKey = `learn_mcp_step_20_${plan}_monthly_v1`;
  const found = await stripe(`prices?lookup_keys%5B%5D=${encodeURIComponent(lookupKey)}&limit=1`);
  const existing = Array.isArray(found.data) ? found.data[0] as { id?: string; unit_amount?: number } | undefined : undefined;
  if (existing?.id) {
    if (existing.unit_amount !== dollars * 100) throw new Error(`Stripe ${plan} price does not match $${dollars}.`);
    return existing.id;
  }
  const product = await stripe("products", new URLSearchParams({ name: `Stockroom Step 20 ${plan.toUpperCase()} (test)`, active: "true" }));
  if (typeof product.id !== "string") throw new Error("Stripe did not return a product ID.");
  const price = await stripe("prices", new URLSearchParams({ product: product.id, currency: "usd",
    unit_amount: String(dollars * 100), "recurring[interval]": "month", lookup_key: lookupKey }));
  if (typeof price.id !== "string") throw new Error("Stripe did not return a price ID.");
  return price.id;
}

const pro = await priceFor("pro", 49);
const team = await priceFor("team", 149);
const path = ".env.cloudflare";
let source = readFileSync(path, "utf8");
for (const [name, value] of [["STEP20_STRIPE_PRO_PRICE_ID", pro], ["STEP20_STRIPE_TEAM_PRICE_ID", team]]) {
  const line = `${name}=${value}`;
  const pattern = new RegExp(`^${name}=.*$`, "m");
  source = pattern.test(source) ? source.replace(pattern, line) : `${source.trimEnd()}\n${line}\n`;
}
writeFileSync(path, source, { encoding: "utf8", mode: 0o600 });
console.log("Stripe test prices are configured in .env.cloudflare:", { pro, team });
