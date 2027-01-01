import type { SsoSecretKeyring } from "./sso-secret-crypto";

const KEY_VERSION_PATTERN = /^[A-Za-z0-9_-]{1,32}$/u;
const AES_256_HEX_PATTERN = /^[\da-fA-F]{64}$/u;

export type SsoKeyringLoadResult =
  | { readonly status: "available"; readonly keyring: SsoSecretKeyring }
  | { readonly status: "unavailable"; readonly reason: "missing" | "invalid" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function decodeHexKey(encoded: unknown): Uint8Array | null {
  if (typeof encoded !== "string" || !AES_256_HEX_PATTERN.test(encoded)) return null;
  const bytes = new Uint8Array(32);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(encoded.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

/**
 * Parse the JSON held in the SSO_ENCRYPTION_KEYRING Worker secret binding.
 * Invalid or absent configuration is represented without exposing parse details,
 * so callers can leave non-SSO authentication available.
 */
export function loadSsoSecretKeyring(binding: string | undefined): SsoKeyringLoadResult {
  if (typeof binding !== "string" || binding.trim().length === 0) {
    return { status: "unavailable", reason: "missing" };
  }

  try {
    const parsed: unknown = JSON.parse(binding);
    if (!isRecord(parsed) || Object.keys(parsed).length !== 2) {
      return { status: "unavailable", reason: "invalid" };
    }

    const activeKeyVersion = parsed.activeKeyVersion;
    const sourceKeys = parsed.keys;
    if (
      typeof activeKeyVersion !== "string" || !KEY_VERSION_PATTERN.test(activeKeyVersion) ||
      !isRecord(sourceKeys) || Object.keys(sourceKeys).length === 0
    ) {
      return { status: "unavailable", reason: "invalid" };
    }

    const keys = Object.create(null) as Record<string, Uint8Array>;
    for (const [version, encoded] of Object.entries(sourceKeys)) {
      const bytes = decodeHexKey(encoded);
      if (!KEY_VERSION_PATTERN.test(version) || !bytes) {
        return { status: "unavailable", reason: "invalid" };
      }
      keys[version] = bytes;
    }

    if (!Object.hasOwn(keys, activeKeyVersion)) {
      return { status: "unavailable", reason: "invalid" };
    }

    return { status: "available", keyring: { activeKeyVersion, keys } };
  } catch {
    return { status: "unavailable", reason: "invalid" };
  }
}

/** Call only from an SSO operation; ordinary auth paths should not require a keyring. */
export function requireSsoSecretKeyring(result: SsoKeyringLoadResult): SsoSecretKeyring {
  if (result.status !== "available") throw new Error("SSO encryption keyring is unavailable");
  return result.keyring;
}

