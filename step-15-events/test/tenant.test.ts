import { expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { getUserState, tenantKey, tenantObjectName, type TenantEnvelope } from "../src/tenant";

const context: TenantEnvelope = { orgId: "company:one", userId: "user/two", requestId: "request-three" };

it("prefixes and escapes KV keys with the verified company", () => {
  expect(tenantKey(context, "settings")).toBe("org:company%3Aone:settings");
  expect(tenantKey(context, "notes", "draft:one")).toBe("org:company%3Aone:notes:draft%3Aone");
});

it("scopes Durable Object names to both company and user", () => {
  expect(tenantObjectName(context)).toBe("org:company%3Aone:user:user%2Ftwo");
  expect(tenantObjectName({ ...context, orgId: "company:two" })).not.toBe(tenantObjectName(context));
});

it("keeps the same user ID in different companies in separate Durable Objects", async () => {
  const companyOne = getUserState(env.USER_STATE, { orgId: "company-one", userId: "same-user", requestId: "request-one" }) as unknown as {
    updateDraft(input: unknown): Promise<unknown>;
    getDraft(): Promise<unknown>;
  };
  const companyTwo = getUserState(env.USER_STATE, { orgId: "company-two", userId: "same-user", requestId: "request-two" }) as unknown as {
    getDraft(): Promise<unknown>;
  };

  await companyOne.updateDraft({ customerId: "customer-one", items: [{ productId: "product-one", quantity: 1 }], updatedAt: Date.now() });

  await expect(companyOne.getDraft()).resolves.toMatchObject({ customerId: "customer-one" });
  await expect(companyTwo.getDraft()).resolves.toBeUndefined();
}, 60_000);

it("allows only 20 of more than 20 simultaneous writes in a rolling minute", async () => {
  const now = Date.now();
  const counter = getUserState(env.USER_STATE, {
    orgId: `rate-limit-company-${crypto.randomUUID()}`,
    userId: `rate-limit-user-${crypto.randomUUID()}`,
    requestId: "simultaneous-rate-limit-test",
  }) as unknown as {
    consumeWrite(now: number): Promise<{ allowed: true; remaining: number } | { allowed: false; retryAt: number }>;
  };
  let release!: () => void;
  const startTogether = new Promise<void>((resolve) => { release = resolve; });
  const calls = Array.from({ length: 25 }, async () => {
    await startTogether;
    return counter.consumeWrite(now);
  });

  release();
  const outcomes = await Promise.all(calls);
  expect(outcomes.filter((outcome) => outcome.allowed)).toHaveLength(20);
  expect(outcomes.filter((outcome) => !outcome.allowed)).toHaveLength(5);
  expect(outcomes.filter((outcome) => !outcome.allowed).every((outcome) => !outcome.allowed && outcome.retryAt === now + 60_000)).toBe(true);
});
