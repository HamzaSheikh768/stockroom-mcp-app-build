const ENVELOPE_PREFIX = "ssoenc";
const ENVELOPE_VERSION = "v1";
const PURPOSE = "better-auth-sso-provider-oidc-client-secret";
const IV_BYTES = 12;
const KEY_BYTES = 32;

export interface SsoSecretKeyring {
  readonly activeKeyVersion: string;
  readonly keys: Readonly<Record<string, Uint8Array>>;
}

export interface SsoSecretContext {
  readonly organizationId: string;
  readonly providerId: string;
}

function validateContext(context: SsoSecretContext): void {
  if (!context.organizationId || !context.providerId) throw new Error("SSO secret context is incomplete");
}

function keyBytes(keyring: SsoSecretKeyring, version: string): Uint8Array {
  const key = keyring.keys[version];
  if (!key) throw new Error("Unknown SSO encryption key version");
  if (key.byteLength !== KEY_BYTES) throw new Error("SSO encryption key must be 256 bits");
  return key;
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
}

function decodeBase64Url(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/u.test(value)) throw new Error("Invalid SSO ciphertext envelope");
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function aad(context: SsoSecretContext): Uint8Array {
  validateContext(context);
  return new TextEncoder().encode(JSON.stringify([
    PURPOSE,
    ENVELOPE_VERSION,
    context.organizationId,
    context.providerId,
  ]));
}

function parseEnvelope(envelope: string): { keyVersion: string; iv: Uint8Array; ciphertext: Uint8Array } {
  const parts = envelope.split(":");
  if (parts.length !== 5 || parts[0] !== ENVELOPE_PREFIX) throw new Error("Invalid SSO ciphertext envelope");
  if (parts[1] !== ENVELOPE_VERSION) throw new Error("Unsupported SSO ciphertext envelope version");
  const [, , keyVersion, ivValue, ciphertextValue] = parts;
  if (!keyVersion || !/^[A-Za-z0-9_-]{1,32}$/u.test(keyVersion)) throw new Error("Invalid SSO ciphertext envelope");
  const iv = new Uint8Array(decodeBase64Url(ivValue));
  const ciphertext = new Uint8Array(decodeBase64Url(ciphertextValue));
  if (iv.byteLength !== IV_BYTES || ciphertext.byteLength < 16) throw new Error("Invalid SSO ciphertext envelope");
  return { keyVersion, iv, ciphertext };
}

export async function encryptSsoClientSecret(
  plaintext: string,
  context: SsoSecretContext,
  keyring: SsoSecretKeyring,
): Promise<string> {
  if (!plaintext) throw new Error("SSO client secret cannot be empty");
  validateContext(context);
  const keyVersion = keyring.activeKeyVersion;
  if (!keyVersion || !/^[A-Za-z0-9_-]{1,32}$/u.test(keyVersion)) throw new Error("Invalid active SSO key version");
  const rawKey = keyBytes(keyring, keyVersion);
  const cryptoKey = await crypto.subtle.importKey("raw", new Uint8Array(rawKey), "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new Uint8Array(aad(context)), tagLength: 128 }, cryptoKey, new TextEncoder().encode(plaintext));
  return `${ENVELOPE_PREFIX}:${ENVELOPE_VERSION}:${keyVersion}:${encodeBase64Url(iv)}:${encodeBase64Url(new Uint8Array(ciphertext))}`;
}

export async function decryptSsoClientSecret(
  envelope: string,
  context: SsoSecretContext,
  keyring: SsoSecretKeyring,
): Promise<string> {
  if (typeof envelope !== "string" || !envelope.startsWith(`${ENVELOPE_PREFIX}:`)) throw new Error("Plaintext or invalid SSO secret value rejected");
  validateContext(context);
  const parsed = parseEnvelope(envelope);
  const rawKey = keyBytes(keyring, parsed.keyVersion);
  const cryptoKey = await crypto.subtle.importKey("raw", new Uint8Array(rawKey), "AES-GCM", false, ["decrypt"]);
  try {
    const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(parsed.iv), additionalData: new Uint8Array(aad(context)), tagLength: 128 }, cryptoKey, new Uint8Array(parsed.ciphertext));
    const decoded = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(plaintext);
    if (!decoded) throw new Error("Empty decrypted SSO secret");
    return decoded;
  } catch {
    throw new Error("SSO secret authentication failed");
  }
}

