export type WriteLimitResult = {
	isError: true;
	content: [{ type: "text"; text: string }];
	structuredContent: { status: "error"; code: "RATE_LIMITED"; retryAt: string; recoverable: true };
};

export type WriteLimitCheck = () => Promise<WriteLimitResult | null>;

export function userWriteLimit(consumeWrite: () => Promise<
	{ allowed: true; remaining: number } | { allowed: false; retryAt: number }
>): WriteLimitCheck {
	return async () => {
		const result = await consumeWrite();
		if (result.allowed) return null;
		const retryAt = new Date(result.retryAt).toISOString();
		const message = `Write rate limit reached (20 calls per minute). Try again at ${retryAt} UTC.`;
		return {
			isError: true,
			content: [{ type: "text", text: message }],
			structuredContent: { status: "error", code: "RATE_LIMITED", retryAt, recoverable: true },
		};
	};
}
