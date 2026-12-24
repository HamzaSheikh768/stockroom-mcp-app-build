import { env } from "cloudflare:workers";
import { betterAuth } from "better-auth";
import { beforeAll, describe, expect, it } from "vitest";
import { applySsoMigrations } from "./apply-migrations";
import { decryptSsoClientSecret, encryptSsoClientSecret } from "../../src/sso-secret-crypto";
import { loadSsoSecretKeyring, requireSsoSecretKeyring } from "../../src/sso-secret-keyring";

const syntheticKeyV1 = "31".repeat(32);
const syntheticKeyV2 = "72".repeat(32);
const cryptoContext = { organizationId: "synthetic-keyring-org", providerId: "synthetic-keyring-provider" };
const passwordAuth = betterAuth({
  appName: "SSO keyring isolation test",
  baseURL: "http://localhost:8787",
  secret: env.BETTER_AUTH_SECRET,
  database: env.AUTH_DB,
  emailAndPassword: { enabled: true, requireEmailVerification: false },
});

beforeAll(async () => {
  await applySsoMigrations(env.AUTH_DB);
});

describe("SSO encryption keyring configuration", () => {
  it("loads the synthetic Worker binding with an explicit active version", () => {
    const result = loadSsoSecretKeyring(env.SSO_ENCRYPTION_KEYRING);
    expect(result.status).toBe("available");
    if (result.status !== "available") throw new Error("Synthetic test keyring is unavailable");
    expect(result.keyring.activeKeyVersion).toBe("test-k1");
    expect(result.keyring.keys["test-k1"]?.byteLength).toBe(32);
  });

  it("fails closed for missing, malformed, non-hex, wrong-length, or unknown active keys", () => {
    const validWithWrongLength = JSON.stringify({ activeKeyVersion: "k1", keys: { k1: "31".repeat(31) } });
    const malformedHex = JSON.stringify({ activeKeyVersion: "k1", keys: { k1: `${"31".repeat(31)}xz` } });
    const unknownActive = JSON.stringify({ activeKeyVersion: "k2", keys: { k1: syntheticKeyV1 } });
    const extraConfiguration = JSON.stringify({ activeKeyVersion: "k1", keys: { k1: syntheticKeyV1 }, extra: true });

    expect(loadSsoSecretKeyring(undefined)).toEqual({ status: "unavailable", reason: "missing" });
    for (const binding of ["{", validWithWrongLength, malformedHex, unknownActive, extraConfiguration]) {
      const result = loadSsoSecretKeyring(binding);
      expect(result.status).toBe("unavailable");
      expect(() => requireSsoSecretKeyring(result)).toThrow("SSO encryption keyring is unavailable");
    }
  });

  it("encrypts with the active version while retaining old versions for decryption", async () => {
    const firstVersion = loadSsoSecretKeyring(JSON.stringify({
      activeKeyVersion: "k1",
      keys: { k1: syntheticKeyV1 },
    }));
    const firstRing = requireSsoSecretKeyring(firstVersion);
    const oldEnvelope = await encryptSsoClientSecret("synthetic-old-secret", cryptoContext, firstRing);

    const rotatedResult = loadSsoSecretKeyring(JSON.stringify({
      activeKeyVersion: "k2",
      keys: { k1: syntheticKeyV1, k2: syntheticKeyV2 },
    }));
    const rotatedRing = requireSsoSecretKeyring(rotatedResult);
    const newEnvelope = await encryptSsoClientSecret("synthetic-new-secret", cryptoContext, rotatedRing);

    expect(oldEnvelope.split(":")[2]).toBe("k1");
    expect(newEnvelope.split(":")[2]).toBe("k2");
    expect(await decryptSsoClientSecret(oldEnvelope, cryptoContext, rotatedRing)).toBe("synthetic-old-secret");
    expect(await decryptSsoClientSecret(newEnvelope, cryptoContext, rotatedRing)).toBe("synthetic-new-secret");
  });

  it("keeps ordinary password authentication available when the SSO keyring is missing", async () => {
    const unavailableKeyring = loadSsoSecretKeyring(undefined);
    expect(() => requireSsoSecretKeyring(unavailableKeyring)).toThrow("SSO encryption keyring is unavailable");

    const credentials = {
      email: `keyring-isolation-${crypto.randomUUID()}@example.test`,
      password: "Synthetic-password-123!",
      name: "Keyring isolation test",
    };
    const signup = await passwordAuth.handler(new Request("http://localhost:8787/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:8787" },
      body: JSON.stringify(credentials),
    }));
    expect(signup.status).toBe(200);

    const signin = await passwordAuth.handler(new Request("http://localhost:8787/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:8787" },
      body: JSON.stringify({ email: credentials.email, password: credentials.password }),
    }));
    expect(signin.status).toBe(200);
  });
});
