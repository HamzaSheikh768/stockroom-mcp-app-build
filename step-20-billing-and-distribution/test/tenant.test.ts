import { expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { getCompanyEvents, getUserState, tenantKey, tenantObjectName, type TenantEnvelope } from "../src/tenant";

const context: TenantEnvelope = { orgId: "company:one", userId: "user/two", requestId: "request-three" };

it("prefixes and escapes KV keys with the verified company", () => {
  expect(tenantKey(context, "settings")).toBe("org:company%3Aone:settings");
  expect(tenantKey(context, "notes", "draft:one")).toBe("org:company%3Aone:notes:draft%3Aone");
});

it("scopes Durable Object names to both company and user", () => {
  expect(tenantObjectName(context)).toBe("org:company%3Aone:user:user%2Ftwo");
  expect(tenantObjectName({ ...context, orgId: "company:two" })).not.toBe(tenantObjectName(context));
  expect(tenantObjectName({ ...context, userId: "another-user" })).not.toBe(tenantObjectName(context));
  expect(tenantObjectName({ ...context, requestId: "another-request" })).toBe(tenantObjectName(context));
});

it("consumes an approval nonce only once even when retries race", async () => {
  const stub = getUserState(env.USER_STATE, { orgId: `approval-${crypto.randomUUID()}`,
    userId: "actor", requestId: "test" }) as unknown as {
    claimConfirmation(nonce: string, expiresAt: number): Promise<boolean>;
  };
  const nonce = crypto.randomUUID();
  const attempts = await Promise.all(Array.from({ length: 5 }, () => stub.claimConfirmation(nonce, Date.now() + 300_000)));
  expect(attempts.filter(Boolean)).toHaveLength(1);
  expect(await stub.claimConfirmation(nonce, Date.now() - 1)).toBe(false);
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

it("enforces one company-wide write budget shared across its members", async () => {
  const now = Date.now();
  const orgId = `company-budget-${crypto.randomUUID()}`;
  const firstMember = getCompanyEvents(env.COMPANY_EVENTS, orgId) as unknown as {
    consumeBudget(bucket: "writes" | "expensive", at: number): Promise<{ allowed: true; remaining: number } | { allowed: false; retryAt: number }>;
  };
  const anotherMemberUsesSameCompanyObject = getCompanyEvents(env.COMPANY_EVENTS, orgId) as unknown as {
    consumeBudget(bucket: "writes" | "expensive", at: number): Promise<{ allowed: true; remaining: number } | { allowed: false; retryAt: number }>;
  };
  let release!: () => void;
  const startTogether = new Promise<void>((resolve) => { release = resolve; });
  const calls = Array.from({ length: 205 }, async (_, index) => {
    await startTogether;
    return (index % 2 === 0 ? firstMember : anotherMemberUsesSameCompanyObject).consumeBudget("writes", now);
  });
  release();
  const results = await Promise.all(calls);
  expect(results.filter((result) => result.allowed)).toHaveLength(200);
  expect(results.filter((result) => !result.allowed)).toHaveLength(5);
  expect(results.filter((result) => !result.allowed).every((result) => !result.allowed && result.retryAt === now + 60_000)).toBe(true);
  expect((await firstMember.consumeBudget("expensive", now)).allowed).toBe(true);
}, 60_000);

it("enforces company-wide request and costly-work budgets", async () => {
  const now = Date.now();
  const state = getCompanyEvents(env.COMPANY_EVENTS, `company-budgets-${crypto.randomUUID()}`) as unknown as {
    consumeBudget(bucket: "requests" | "expensive", at: number): Promise<{ allowed: true; remaining: number } | { allowed: false; retryAt: number }>;
  };
  const requests = await Promise.all(Array.from({ length: 1_205 }, () => state.consumeBudget("requests", now)));
  expect(requests.filter((result) => result.allowed)).toHaveLength(1_200);
  expect(requests.filter((result) => !result.allowed)).toHaveLength(5);
  expect((await state.consumeBudget("requests", now + 60_001)).allowed).toBe(true);

  const costly = await Promise.all(Array.from({ length: 105 }, () => state.consumeBudget("expensive", now)));
  expect(costly.filter((result) => result.allowed)).toHaveLength(100);
  expect(costly.filter((result) => !result.allowed)).toHaveLength(5);
  expect((await state.consumeBudget("expensive", now + 60_001)).allowed).toBe(true);
}, 60_000);

it("limits read and extension requests per verified user in a rolling minute", async () => {
  const now = Date.now();
  const counter = getUserState(env.USER_STATE, {
    orgId: `request-limit-company-${crypto.randomUUID()}`,
    userId: `request-limit-user-${crypto.randomUUID()}`,
    requestId: "request-rate-limit-test",
  }) as unknown as {
    consumeRequest(now: number): Promise<{ allowed: true; remaining: number } | { allowed: false; retryAt: number }>;
  };
  const results = await Promise.all(Array.from({ length: 125 }, () => counter.consumeRequest(now)));
  expect(results.filter((result) => result.allowed)).toHaveLength(120);
  expect(results.filter((result) => !result.allowed)).toHaveLength(5);
  expect((await counter.consumeRequest(now + 60_001)).allowed).toBe(true);
}, 60_000);

it("limits costly work separately from ordinary reads", async () => {
  const now = Date.now();
  const counter = getUserState(env.USER_STATE, {
    orgId: `cost-limit-company-${crypto.randomUUID()}`,
    userId: `cost-limit-user-${crypto.randomUUID()}`,
    requestId: "cost-rate-limit-test",
  }) as unknown as {
    consumeExpensive(now: number): Promise<{ allowed: true; remaining: number } | { allowed: false; retryAt: number }>;
    consumeRequest(now: number): Promise<{ allowed: true; remaining: number } | { allowed: false; retryAt: number }>;
  };
  const results = await Promise.all(Array.from({ length: 12 }, () => counter.consumeExpensive(now)));
  expect(results.filter((result) => result.allowed)).toHaveLength(10);
  expect(results.filter((result) => !result.allowed)).toHaveLength(2);
  expect((await counter.consumeRequest(now)).allowed).toBe(true);
}, 30_000);
