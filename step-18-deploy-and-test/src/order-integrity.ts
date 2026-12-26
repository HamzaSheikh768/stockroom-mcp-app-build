import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { databaseErrorCategory, forTenant, tenantQuery, type TenantContext, type TenantQueryValue } from "./postgres";
import { tenantKey, type TenantContext as RequestTenantContext } from "./tenant";

export const KEY_REPLAY_WINDOW_MS = 48 * 60 * 60 * 1000;
export const TOKEN_TTL_MS = 10 * 60 * 1000;
export const CLEANUP_LIMIT = 100;

const keyringSchema = z.object({
  activeKeyVersion: z.string().min(1).max(64),
  keys: z.record(z.string().min(1).max(64), z.string().regex(/^[0-9a-f]{64}$/i)),
}).superRefine((value, ctx) => {
  if (!value.keys[value.activeKeyVersion]) {
    ctx.addIssue({ code: "custom", message: "activeKeyVersion must exist in keys.", path: ["activeKeyVersion"] });
  }
  if (Object.keys(value.keys).length === 0) {
    ctx.addIssue({ code: "custom", message: "At least one signing key is required.", path: ["keys"] });
  }
});

export type OrderIntegrityKeyring = z.infer<typeof keyringSchema>;

export type IntegrityTokenPayload = {
  v: 1;
  kid: string;
  jti: string;
  orgId: string;
  userId: string;
  inputHash: string;
  reviewedTotal: string;
  iat: number;
  exp: number;
};

export function parseOrderIntegrityKeyring(raw: string | undefined): OrderIntegrityKeyring {
  if (!raw || !raw.trim()) throw new Error("ORDER_INTEGRITY_KEYRING is required.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("ORDER_INTEGRITY_KEYRING must be valid JSON.");
  }
  const keyring = keyringSchema.parse(parsed);
  // Normalize to lowercase hex.
  const keys: Record<string, string> = {};
  for (const [kid, key] of Object.entries(keyring.keys)) keys[kid] = key.toLowerCase();
  return { activeKeyVersion: keyring.activeKeyVersion, keys };
}

function signPayload(payloadB64: string, keyHex: string): string {
  return createHmac("sha256", Buffer.from(keyHex, "hex")).update(payloadB64).digest("base64url");
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export function mintIntegrityToken(
  keyring: OrderIntegrityKeyring,
  input: { orgId: string; userId: string; inputHash: string; reviewedTotal: string; now?: number; jti?: string },
): { token: string; jti: string; expiresAt: number; issuedAt: number } {
  const now = input.now ?? Date.now();
  const payload: IntegrityTokenPayload = {
    v: 1,
    kid: keyring.activeKeyVersion,
    jti: input.jti ?? randomUUID(),
    orgId: input.orgId,
    userId: input.userId,
    inputHash: input.inputHash,
    reviewedTotal: input.reviewedTotal,
    iat: now,
    exp: now + TOKEN_TTL_MS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = signPayload(payloadB64, keyring.keys[payload.kid]!);
  return { token: `${payloadB64}.${sig}`, jti: payload.jti, expiresAt: payload.exp, issuedAt: now };
}

export type TokenVerification =
  | { ok: true; payload: IntegrityTokenPayload; expired: boolean }
  | { ok: false; reason: "malformed" | "unknown_key" | "bad_signature" | "wrong_tenant" | "wrong_user" | "input_mismatch" | "total_mismatch" };

export function verifyIntegrityToken(
  keyring: OrderIntegrityKeyring,
  token: string,
  expected: { orgId: string; userId: string; inputHash: string; reviewedTotal: string; now?: number },
): TokenVerification {
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: "malformed" };
  const [payloadB64, sig] = parts;
  let payload: IntegrityTokenPayload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as IntegrityTokenPayload;
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (payload?.v !== 1 || typeof payload.kid !== "string" || typeof payload.jti !== "string"
    || typeof payload.orgId !== "string" || typeof payload.userId !== "string"
    || typeof payload.inputHash !== "string" || typeof payload.reviewedTotal !== "string"
    || typeof payload.iat !== "number" || typeof payload.exp !== "number") {
    return { ok: false, reason: "malformed" };
  }
  const key = keyring.keys[payload.kid];
  if (!key) return { ok: false, reason: "unknown_key" };
  const expectedSig = signPayload(payloadB64, key);
  if (!safeEqual(expectedSig, sig)) return { ok: false, reason: "bad_signature" };
  if (payload.orgId !== expected.orgId) return { ok: false, reason: "wrong_tenant" };
  if (payload.userId !== expected.userId) return { ok: false, reason: "wrong_user" };
  if (payload.inputHash !== expected.inputHash) return { ok: false, reason: "input_mismatch" };
  if (payload.reviewedTotal !== expected.reviewedTotal) return { ok: false, reason: "total_mismatch" };
  const now = expected.now ?? Date.now();
  return { ok: true, payload, expired: payload.exp <= now };
}

export function normalizeOrderInput(input: { customerId: string; items: Array<{ productId: string; quantity: number }> }) {
  const items = [...input.items]
    .map((item) => ({ productId: item.productId, quantity: item.quantity }))
    .sort((a, b) => a.productId.localeCompare(b.productId));
  return { customerId: input.customerId, items };
}

export function hashOrderInput(input: { customerId: string; items: Array<{ productId: string; quantity: number }> }): string {
  const normalized = normalizeOrderInput(input);
  return createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
}

export function totalCents(total: string): bigint {
  // total is a decimal string like "12.34" (from Postgres numeric(20,2)::text)
  const m = total.match(/^(-)?(\d+)(?:\.(\d{1,2}))?$/);
  if (!m) throw new Error("Invalid money value.");
  const sign = m[1] ? -1n : 1n;
  const whole = BigInt(m[2]);
  const frac = (m[3] ?? "").padEnd(2, "0");
  return sign * (whole * 100n + BigInt(frac));
}

export function centsToDecimalString(cents: bigint): string {
  const sign = cents < 0n ? "-" : "";
  const abs = cents < 0n ? -cents : cents;
  const s = abs.toString().padStart(3, "0");
  return `${sign}${s.slice(0, -2)}.${s.slice(-2)}`;
}

export function isExpiredByWindow(createdAtMs: number, now = Date.now()): boolean {
  return createdAtMs + KEY_REPLAY_WINDOW_MS <= now;
}

export function logIntegrity(event: Record<string, unknown>) {
  // Keep an allowlist: future callers cannot accidentally spread a token or customer value.
  const safeText = (value: unknown) => typeof value === "string" && /^[a-z][a-z0-9_]{0,63}$/u.test(value) ? value : "unknown";
  console.warn("order_integrity", {
    event: safeText(event.event),
    orgId: typeof event.orgId === "string" ? `org:${encodeURIComponent(event.orgId)}` : "unknown",
    requestId: typeof event.requestId === "string" && /^[0-9a-z-]{1,80}$/iu.test(event.requestId) ? event.requestId : "unknown",
    category: event.category === undefined ? undefined : safeText(event.category),
    reason: event.reason === undefined ? undefined : safeText(event.reason),
    ageMs: typeof event.ageMs === "number" && Number.isFinite(event.ageMs) ? Math.max(0, Math.floor(event.ageMs)) : undefined,
  });
}
