import { DurableObject } from "cloudflare:workers";
import { plans, utcPeriod, type PlanName, type UsageBucket } from "./billing-plans";

type CountResult = { allowed: true; remaining: number; used: number } |
  { allowed: false; remaining: 0; used: number; exhausted: UsageBucket | "dailyCalls" };

export class CompanyBilling extends DurableObject<Env> {
  async consumePlatform(maxMonthly: number, now = Date.now()): Promise<boolean> {
    const key = `platform:${utcPeriod(now).month}`;
    return this.ctx.storage.transaction(async (txn) => {
      const used = await txn.get<number>(key) ?? 0;
      if (used >= maxMonthly) return false;
      await txn.put(key, used + 1);
      return true;
    });
  }
  async consume(plan: PlanName, bucket: UsageBucket, idempotencyKey?: string, now = Date.now()): Promise<CountResult> {
    const { month, day } = utcPeriod(now);
    const limit = plans[plan][bucket];
    return this.ctx.storage.transaction(async (txn) => {
      const counterKey = `usage:${month}:${bucket}`;
      const used = await txn.get<number>(counterKey) ?? 0;
      const callsKey = `usage:${month}:calls`;
      const callsUsed = bucket === "calls" ? used : await txn.get<number>(callsKey) ?? 0;
      const dedupeKey = idempotencyKey && (bucket === "imports" || bucket === "reports")
        ? `usage-key:${month}:${bucket}:${idempotencyKey}` : null;
      // A retry of a previously paid job must not bypass a later downgrade.
      if (limit === 0) return { allowed: false, remaining: 0, used, exhausted: bucket };
      if (dedupeKey && await txn.get(dedupeKey)) return { allowed: true, remaining: Math.max(0, limit - used), used };
      const dailyKey = `daily:${day}:calls`;
      const dailyUsed = await txn.get<number>(dailyKey) ?? 0;
      if (used >= limit) return { allowed: false, remaining: 0, used, exhausted: bucket };
      if (callsUsed >= plans[plan].calls) return { allowed: false, remaining: 0, used, exhausted: "calls" };
      if (dailyUsed >= plans[plan].dailyCalls) return { allowed: false, remaining: 0, used, exhausted: "dailyCalls" };
      await txn.put(counterKey, used + 1);
      if (bucket !== "calls") await txn.put(callsKey, callsUsed + 1);
      await txn.put(dailyKey, dailyUsed + 1);
      if (dedupeKey) await txn.put(dedupeKey, true);
      return { allowed: true, remaining: limit - used - 1, used: used + 1 };
    });
  }

  async usage(now = Date.now()): Promise<Record<UsageBucket | "dailyCalls", number>> {
    const { month, day } = utcPeriod(now);
    const keys = ["calls", "searches", "imports", "reports"] as const;
    const rows = await Promise.all(keys.map((key) => this.ctx.storage.get<number>(`usage:${month}:${key}`)));
    return { calls: rows[0] ?? 0, searches: rows[1] ?? 0, imports: rows[2] ?? 0, reports: rows[3] ?? 0,
      dailyCalls: await this.ctx.storage.get<number>(`daily:${day}:calls`) ?? 0 };
  }

}

