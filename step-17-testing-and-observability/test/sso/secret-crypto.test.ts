import { describe, expect, it } from "vitest";
import { decryptSsoClientSecret, encryptSsoClientSecret, type SsoSecretKeyring } from "../../src/sso-secret-crypto";

const orgId = "synthetic-org-a";
const providerId = "synthetic-google";
const secret = "synthetic-client-secret-marker";
const keyA = new Uint8Array(32).fill(0x31);
const keyB = new Uint8Array(32).fill(0x72);
const ringV1: SsoSecretKeyring = { activeKeyVersion: "k1", keys: { k1: keyA } };
const context = { organizationId: orgId, providerId };

describe("SSO client-secret encryption", () => {
  it("encrypts and decrypts, without embedding plaintext", async () => {
    const envelope = await encryptSsoClientSecret(secret, context, ringV1);
    expect(envelope).not.toContain(secret);
    expect(await decryptSsoClientSecret(envelope, context, ringV1)).toBe(secret);
  });

  it("uses a fresh random IV for each encryption", async () => {
    const first = await encryptSsoClientSecret(secret, context, ringV1);
    const second = await encryptSsoClientSecret(secret, context, ringV1);
    expect(first.split(":")[3]).not.toBe(second.split(":")[3]);
    expect(first).not.toBe(second);
  });

  it("rejects a wrong key, modified ciphertext, wrong org, and wrong provider", async () => {
    const envelope = await encryptSsoClientSecret(secret, context, ringV1);
    await expect(decryptSsoClientSecret(envelope, context, { activeKeyVersion: "k1", keys: { k1: keyB } })).rejects.toThrow();
    const parts = envelope.split(":");
    parts[4] = `${parts[4].startsWith("A") ? "B" : "A"}${parts[4].slice(1)}`;
    await expect(decryptSsoClientSecret(parts.join(":"), context, ringV1)).rejects.toThrow();
    await expect(decryptSsoClientSecret(envelope, { organizationId: "synthetic-org-b", providerId }, ringV1)).rejects.toThrow();
    await expect(decryptSsoClientSecret(envelope, { organizationId: orgId, providerId: "other-provider" }, ringV1)).rejects.toThrow();
  });

  it("rejects malformed, unsupported-version, unknown-key, and plaintext values", async () => {
    const envelope = await encryptSsoClientSecret(secret, context, ringV1);
    const parts = envelope.split(":");
    await expect(decryptSsoClientSecret("not-an-envelope", context, ringV1)).rejects.toThrow();
    await expect(decryptSsoClientSecret([parts[0], "v9", ...parts.slice(2)].join(":"), context, ringV1)).rejects.toThrow(/Unsupported/);
    await expect(decryptSsoClientSecret([parts[0], parts[1], "unknown", ...parts.slice(3)].join(":"), context, ringV1)).rejects.toThrow(/Unknown/);
    await expect(decryptSsoClientSecret(secret, context, ringV1)).rejects.toThrow(/Plaintext/);
    await expect(decryptSsoClientSecret("ssoenc:v1:k1:bad:bad", context, ringV1)).rejects.toThrow();
  });

  it("rejects empty secrets and supports key rotation while retaining old keys", async () => {
    await expect(encryptSsoClientSecret("", context, ringV1)).rejects.toThrow(/empty/);
    const oldEnvelope = await encryptSsoClientSecret(secret, context, ringV1);
    const rotatedRing: SsoSecretKeyring = { activeKeyVersion: "k2", keys: { k1: keyA, k2: keyB } };
    const newEnvelope = await encryptSsoClientSecret(secret, context, rotatedRing);
    expect(newEnvelope.split(":")[2]).toBe("k2");
    expect(await decryptSsoClientSecret(oldEnvelope, context, rotatedRing)).toBe(secret);
    expect(await decryptSsoClientSecret(newEnvelope, context, rotatedRing)).toBe(secret);
  });
});
