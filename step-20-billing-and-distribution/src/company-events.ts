import type { WebhookSubscriptionRecord, WebhookSubscriptionStore } from "@modelcontextprotocol/server/ext/events";
import { DurableObject } from "cloudflare:workers";
import { z } from "zod";
import { getCompanyEvents } from "./tenant";

// Why: One object per company gives a company-wide event a single fan-out point.
// Kyun: Company-wide event ke liye ek hi fan-out point chahiye, isliye ek company ek object.
// Does: Stores webhook URLs, secrets, cursors and last-delivered IDs by verified org.
// Kya karta hai: Webhook URLs, secrets, cursors aur last-delivered IDs verified org ke hisaab se rakhta hai.
// If removed: Subscriptions would be lost on restart or would live in a shared, unsafe map.
// Agar hata dein: Subscriptions restart par kho jate ya unsafe shared map mein rehte.

const subscriptionSchema = z.object({
  id: z.string().min(1),
  principal: z.string().min(1),
  name: z.string().min(1),
  arguments: z.record(z.string(), z.unknown()),
  url: z.string().url(),
  secret: z.string().min(1),
  previousSecret: z.object({ secret: z.string().min(1), expiresAt: z.number().int() }).optional(),
  expiresAt: z.number().int(),
  createdAt: z.number().int(),
});

const allSubscriptionsKey = "subscriptions";
const graceAfterExpiryMs = 60_000;
const rateWindowMs = 60_000;
const companyRateLimits = { requests: 1_200, writes: 200, expensive: 100 } as const;
type CompanyRateBucket = keyof typeof companyRateLimits;
const nameKey = (name: string) => `name:${name}`;
const subscriptionKey = (id: string) => `sub:${id}`;
const lastDeliveredKey = (id: string) => `last:${id}`;
const thresholdKey = (month: string) => `threshold:${month}`;

export type CompanyEventsApi = {
  consumeBudget(bucket: CompanyRateBucket, now?: number): Promise<{ allowed: true; remaining: number } | { allowed: false; retryAt: number }>;
  getSubscription(id: string): Promise<WebhookSubscriptionRecord | undefined>;
  putSubscription(record: WebhookSubscriptionRecord, orgId: string): Promise<void>;
  deleteSubscription(id: string): Promise<boolean>;
  listSubscriptionsByName(name: string): Promise<WebhookSubscriptionRecord[]>;
  lastDelivered(id: string): Promise<string | null>;
  markDelivered(id: string, eventId: string): Promise<void>;
  markThreshold(month: string, dedupeKey: string): Promise<void>;
  hasThreshold(month: string, dedupeKey: string): Promise<boolean>;
};

export class CompanyEvents extends DurableObject<Env> implements CompanyEventsApi {
  /** Atomic aggregate budget shared by every verified member of this company. */
  async consumeBudget(bucket: CompanyRateBucket, now = Date.now()): Promise<
    { allowed: true; remaining: number } | { allowed: false; retryAt: number }
  > {
    const limit = companyRateLimits[bucket];
    if (!limit) throw new TypeError("Unknown company rate-limit bucket.");
    return this.ctx.storage.transaction(async (txn) => {
      const key = `rate:${bucket}:timestamps`;
      const timestamps = (await txn.get<number[]>(key) ?? []).filter((timestamp) => timestamp > now - rateWindowMs);
      if (timestamps.length >= limit) {
        await txn.put(key, timestamps);
        return { allowed: false as const, retryAt: timestamps[0]! + rateWindowMs };
      }
      timestamps.push(now);
      await txn.put(key, timestamps);
      return { allowed: true as const, remaining: limit - timestamps.length };
    });
  }

  async getSubscription(id: string): Promise<WebhookSubscriptionRecord | undefined> {
    const stored = await this.ctx.storage.get<unknown>(subscriptionKey(id));
    if (stored === undefined) return undefined;
    return subscriptionSchema.parse(stored) as WebhookSubscriptionRecord;
  }

  async putSubscription(record: WebhookSubscriptionRecord, orgId: string): Promise<void> {
    const parsed = subscriptionSchema.parse(record) as WebhookSubscriptionRecord;
    const ownerPrefix = `org:${encodeURIComponent(orgId)}:user:`;
    if (!parsed.principal.startsWith(ownerPrefix)) {
      throw new Error("Subscription principal does not belong to this company.");
    }

    const previous = await this.getSubscription(parsed.id);
    if (previous && previous.name !== parsed.name) {
      await this.#removeFromIndex(nameKey(previous.name), parsed.id);
    }
    await this.ctx.storage.put(subscriptionKey(parsed.id), parsed);
    await this.#addToIndex(allSubscriptionsKey, parsed.id);
    await this.#addToIndex(nameKey(parsed.name), parsed.id);
    await this.#scheduleAlarm();
  }

  async deleteSubscription(id: string): Promise<boolean> {
    const previous = await this.getSubscription(id);
    if (!previous) return false;
    await this.ctx.storage.delete(subscriptionKey(id));
    await this.ctx.storage.delete(lastDeliveredKey(id));
    await this.#removeFromIndex(nameKey(previous.name), id);
    await this.#removeFromIndex(allSubscriptionsKey, id);
    await this.#scheduleAlarm();
    return true;
  }

  async listSubscriptionsByName(name: string): Promise<WebhookSubscriptionRecord[]> {
    const ids = await this.#ids(nameKey(name));
    const records: WebhookSubscriptionRecord[] = [];
    for (const id of ids) {
      const record = await this.getSubscription(id);
      if (record) records.push(record);
    }
    return records;
  }

  async lastDelivered(id: string): Promise<string | null> {
    return await this.ctx.storage.get<string>(lastDeliveredKey(id)) ?? null;
  }

  async markDelivered(id: string, eventId: string): Promise<void> {
    await this.ctx.storage.put(lastDeliveredKey(id), eventId);
  }

  async markThreshold(month: string, dedupeKey: string): Promise<void> {
    await this.ctx.storage.put(thresholdKey(month), dedupeKey);
  }

  async hasThreshold(month: string, dedupeKey: string): Promise<boolean> {
    return await this.ctx.storage.get<string>(thresholdKey(month)) === dedupeKey;
  }

  async alarm(): Promise<void> {
    const now = Date.now();
    for (const id of await this.#ids(allSubscriptionsKey)) {
      const record = await this.getSubscription(id);
      if (record && record.expiresAt + graceAfterExpiryMs <= now) {
        await this.deleteSubscription(id);
      }
    }
    await this.#scheduleAlarm();
  }

  async #ids(key: string): Promise<string[]> {
    return await this.ctx.storage.get<string[]>(key) ?? [];
  }

  async #addToIndex(key: string, id: string): Promise<void> {
    const ids = await this.#ids(key);
    if (!ids.includes(id)) {
      ids.push(id);
      await this.ctx.storage.put(key, ids);
    }
  }

  async #removeFromIndex(key: string, id: string): Promise<void> {
    const ids = await this.#ids(key);
    const remaining = ids.filter((candidate) => candidate !== id);
    if (remaining.length !== ids.length) await this.ctx.storage.put(key, remaining);
  }

  async #scheduleAlarm(): Promise<void> {
    let next: number | undefined;
    for (const id of await this.#ids(allSubscriptionsKey)) {
      const record = await this.getSubscription(id);
      if (!record) continue;
      const expiry = record.expiresAt + graceAfterExpiryMs;
      if (expiry > Date.now() && (next === undefined || expiry < next)) next = expiry;
    }
    if (next === undefined) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(next);
  }
}

/** SDK webhook store adapter, bound to the verified company rather than a global ID map. */
export function companyEventsStore(namespace: DurableObjectNamespace, orgId: string): WebhookSubscriptionStore {
  const stub = getCompanyEvents(namespace, orgId) as unknown as CompanyEventsApi;
  const ownerPrefix = `org:${encodeURIComponent(orgId)}:user:`;
  return {
    get: (id) => stub.getSubscription(id),
    put: (record) => {
      // Fail before the Durable Object call: a bad principal must never be stored,
      // and Workers surface a rejected RPC as an unhandled error in tests.
      if (!record.principal.startsWith(ownerPrefix)) {
        return Promise.reject(new Error("Subscription principal does not belong to this company."));
      }
      return stub.putSubscription(record, orgId);
    },
    delete: (id) => stub.deleteSubscription(id),
    async *listByName(name) {
      const records = await stub.listSubscriptionsByName(name);
      for (const record of records) yield record;
    },
  };
}
