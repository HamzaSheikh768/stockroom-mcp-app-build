import { DurableObject } from "cloudflare:workers";
import { z } from "zod";

const draftSchema = z.object({
	customerId: z.string().trim().min(1).max(128),
	items: z.array(z.object({ productId: z.string().trim().min(1).max(128), quantity: z.number().int().min(1).max(10000) })).min(1).max(100),
	updatedAt: z.number().int(),
});

const rateWindowMs = 60_000;
const maxWritesPerWindow = 20;
const maxRequestsPerWindow = 120;
const maxExpensivePerWindow = 10;
const draftTtlMs = 24 * 60 * 60 * 1000;

export class UserState extends DurableObject<Env> {
	async getDraft() {
		return this.ctx.storage.get("draft");
	}

	async updateDraft(input: unknown) {
		const parsed = draftSchema.safeParse(input);
		if (!parsed.success) throw new TypeError("Draft order is invalid.");
		const draft = { ...parsed.data, updatedAt: Date.now() };
		await this.ctx.storage.put("draft", draft);
		await this.ctx.storage.delete("preparedOrder");
		await this.ctx.storage.setAlarm(draft.updatedAt + draftTtlMs);
		return draft;
	}

	async clearDraft() {
		await this.ctx.storage.delete("draft");
		await this.ctx.storage.delete("preparedOrder");
		await this.ctx.storage.deleteAlarm();
		return { cleared: true };
	}

	async savePrepared(input: unknown) {
		await this.ctx.storage.put("preparedOrder", input);
	}

	async getPrepared() {
		return this.ctx.storage.get("preparedOrder");
	}

	async consumeWrite(now = Date.now()) {
		return this.ctx.storage.transaction(async (txn) => {
			const timestamps = (await txn.get<number[]>("writeTimestamps") ?? []).filter((timestamp) => timestamp > now - rateWindowMs);
			if (timestamps.length >= maxWritesPerWindow) {
				await txn.put("writeTimestamps", timestamps);
				return { allowed: false as const, retryAt: timestamps[0]! + rateWindowMs };
			}
			timestamps.push(now);
			await txn.put("writeTimestamps", timestamps);
			return { allowed: true as const, remaining: maxWritesPerWindow - timestamps.length };
		});
	}

	/** Bound every authenticated MCP request, including reads and extension methods. */
	async consumeRequest(now = Date.now()) {
		return this.ctx.storage.transaction(async (txn) => {
			const timestamps = (await txn.get<number[]>("requestTimestamps") ?? []).filter((timestamp) => timestamp > now - rateWindowMs);
			if (timestamps.length >= maxRequestsPerWindow) {
				await txn.put("requestTimestamps", timestamps);
				return { allowed: false as const, retryAt: timestamps[0]! + rateWindowMs };
			}
			timestamps.push(now);
			await txn.put("requestTimestamps", timestamps);
			return { allowed: true as const, remaining: maxRequestsPerWindow - timestamps.length };
		});
	}

	/** Separate per-user budget for embeddings, imports and Workflow starts. */
	async consumeExpensive(now = Date.now()) {
		return this.ctx.storage.transaction(async (txn) => {
			const timestamps = (await txn.get<number[]>("expensiveTimestamps") ?? []).filter((timestamp) => timestamp > now - rateWindowMs);
			if (timestamps.length >= maxExpensivePerWindow) {
				await txn.put("expensiveTimestamps", timestamps);
				return { allowed: false as const, retryAt: timestamps[0]! + rateWindowMs };
			}
			timestamps.push(now);
			await txn.put("expensiveTimestamps", timestamps);
			return { allowed: true as const, remaining: maxExpensivePerWindow - timestamps.length };
		});
	}

	/** Atomically consume a sealed approval once, across Worker instances. */
	async claimConfirmation(nonce: string, expiresAt: number): Promise<boolean> {
		if (!/^[0-9a-f-]{36}$/iu.test(nonce) || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) return false;
		return this.ctx.storage.transaction(async (txn) => {
			const key = `confirmation:${nonce}`;
			if (await txn.get(key)) return false;
			const old = await txn.list<number>({ prefix: "confirmation:" });
			for (const [name, expiry] of old) if (expiry <= Date.now()) await txn.delete(name);
			await txn.put(key, expiresAt);
			return true;
		});
	}

	async alarm() {
		const nextAlarm = await this.ctx.storage.transaction(async (txn) => {
			const draft = await txn.get<{ updatedAt: number }>("draft");
			if (!draft) return null;
			const expiresAt = draft.updatedAt + draftTtlMs;
			if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) {
				await txn.delete("draft");
				await txn.delete("preparedOrder");
				return null;
			}
			return expiresAt;
		});
		if (nextAlarm !== null) await this.ctx.storage.setAlarm(nextAlarm);
	}
}
