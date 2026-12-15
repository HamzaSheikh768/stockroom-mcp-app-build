import { sso } from "@better-auth/sso";
import { createKyselyAdapter, kyselyAdapter } from "@better-auth/kysely-adapter";
import type { BetterAuthOptions } from "better-auth";
import { betterAuth } from "better-auth";
import { organization } from "better-auth/plugins";
import type { D1Database } from "@cloudflare/workers-types";
import type { DBAdapter, DBTransactionAdapter } from "@better-auth/core/db/adapter";
import {
  decryptSsoClientSecret,
  encryptSsoClientSecret,
  type SsoSecretContext,
  type SsoSecretKeyring,
} from "../../src/sso-secret-crypto";

const ENVELOPE_PREFIX = "ssoenc:";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown, name: string): string {
  if (typeof value !== "string" || value.length === 0) throw new Error(`SSO provider ${name} is missing`);
  return value;
}

function readContext(record: Record<string, unknown>): SsoSecretContext {
  return {
    organizationId: readString(record.organizationId, "organization id"),
    providerId: readString(record.providerId, "provider id"),
  };
}

function parseOidcConfig(value: unknown): Record<string, unknown> {
  if (typeof value !== "string") throw new Error("SSO provider OIDC configuration must be a JSON string");
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error("SSO provider OIDC configuration is invalid");
  }
  if (!isRecord(parsed)) throw new Error("SSO provider OIDC configuration is invalid");
  return parsed;
}

function parseKeyring(rawKey: string | undefined): SsoSecretKeyring {
  if (typeof rawKey !== "string" || !/^[\da-fA-F]{64}$/u.test(rawKey)) {
    throw new Error("SSO encryption key must be configured as 64 hexadecimal characters");
  }
  const bytes = new Uint8Array(32);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(rawKey.slice(index * 2, index * 2 + 2), 16);
  }
  return { activeKeyVersion: "prototype-k1", keys: { "prototype-k1": bytes } };
}

async function protectOidcConfig(value: unknown, context: SsoSecretContext, keyring: SsoSecretKeyring): Promise<string> {
  const config = parseOidcConfig(value);
  const secret = readString(config.clientSecret, "client secret");
  if (secret.startsWith(ENVELOPE_PREFIX)) throw new Error("SSO provider writes must supply a plaintext secret to the trusted adapter");
  config.clientSecret = await encryptSsoClientSecret(secret, context, keyring);
  return JSON.stringify(config);
}

async function revealProviderRecord(value: unknown, keyring: SsoSecretKeyring): Promise<unknown> {
  if (!isRecord(value) || typeof value.oidcConfig !== "string") return value;
  const context = readContext(value);
  const config = parseOidcConfig(value.oidcConfig);
  config.clientSecret = await decryptSsoClientSecret(readString(config.clientSecret, "client secret"), context, keyring);
  return { ...value, oidcConfig: JSON.stringify(config) };
}

type AdapterOperations = Omit<DBAdapter, "transaction">;
type CreateRequest<T extends Record<string, any>> = {
  model: string;
  data: Omit<T, "id">;
  select?: string[];
  forceAllowId?: boolean;
};

function decorateOperations(base: AdapterOperations, keyring: SsoSecretKeyring): AdapterOperations {
  return {
    id: base.id,
    options: base.options,
    createSchema: base.createSchema?.bind(base),
    // The generic bound matches Better Auth's public DBAdapter.create contract.
    create: async <T extends Record<string, any>, R = T>(request: CreateRequest<T>): Promise<R> => {
      if (request.model !== "ssoProvider" || !isRecord(request.data) || request.data.oidcConfig === undefined) {
        return base.create<T, R>(request);
      }
      const context = readContext(request.data);
      const oidcConfig = await protectOidcConfig(request.data.oidcConfig, context, keyring);
      const protectedRequest = { ...request, data: { ...request.data, oidcConfig } as Omit<T, "id"> };
      return base.create<T, R>(protectedRequest);
    },
    findOne: async <T>(request: Parameters<DBAdapter["findOne"]>[0]) => {
      const result = await base.findOne<T>(request);
      return request.model === "ssoProvider" ? await revealProviderRecord(result, keyring) as T | null : result;
    },
    findMany: async <T>(request: Parameters<DBAdapter["findMany"]>[0]) => {
      const results = await base.findMany<T>(request);
      return request.model === "ssoProvider"
        ? await Promise.all(results.map(async (result) => await revealProviderRecord(result, keyring) as T))
        : results;
    },
    count: async (request) => base.count(request),
    update: async <T>(request: Parameters<DBAdapter["update"]>[0]) => {
      if (request.model !== "ssoProvider") return base.update<T>(request);
      const current = await base.findOne<Record<string, unknown>>({ model: request.model, where: request.where });
      if (!current) return null;
      if (request.update.organizationId !== undefined && request.update.organizationId !== current.organizationId) {
        throw new Error("SSO provider organization cannot change through an update");
      }
      if (request.update.providerId !== undefined && request.update.providerId !== current.providerId) {
        throw new Error("SSO provider id cannot change through an update");
      }
      if (request.update.oidcConfig === undefined) return base.update<T>(request);
      const oidcConfig = await protectOidcConfig(request.update.oidcConfig, readContext(current), keyring);
      return base.update<T>({ ...request, update: { ...request.update, oidcConfig } });
    },
    updateMany: async (request) => {
      if (request.model === "ssoProvider") throw new Error("Bulk SSO provider writes are disabled in the encryption decorator");
      return base.updateMany(request);
    },
    delete: async (request) => base.delete(request),
    deleteMany: async (request) => base.deleteMany(request),
    consumeOne: async <T>(request: Parameters<DBAdapter["consumeOne"]>[0]) => {
      const result = await base.consumeOne<T>(request);
      return request.model === "ssoProvider" ? await revealProviderRecord(result, keyring) as T | null : result;
    },
    incrementOne: async <T>(request: Parameters<DBAdapter["incrementOne"]>[0]) => {
      if (request.model === "ssoProvider") throw new Error("SSO provider atomic mutations are disabled in the encryption decorator");
      return base.incrementOne<T>(request);
    },
  };
}

function decorateTransactionAdapter(base: DBTransactionAdapter, keyring: SsoSecretKeyring): DBTransactionAdapter {
  return decorateOperations(base, keyring);
}

export function decorateSsoAdapter(base: DBAdapter, keyring: SsoSecretKeyring): DBAdapter {
  return {
    ...decorateOperations(base, keyring),
    transaction: async <R>(callback: (transaction: DBTransactionAdapter) => Promise<R>) =>
      base.transaction(async (transaction) => callback(decorateTransactionAdapter(transaction, keyring))),
  };
}

export async function createEncryptedD1Adapter(options: BetterAuthOptions, rawEncryptionKey: string | undefined): Promise<DBAdapter> {
  const keyring = parseKeyring(rawEncryptionKey);
  const { kysely, databaseType, transaction } = await createKyselyAdapter(options);
  if (!kysely || databaseType !== "sqlite") throw new Error("The SSO adapter prototype requires a D1 Kysely adapter");
  const base = kyselyAdapter(kysely, { type: databaseType, transaction, debugLogs: false })(options);
  return decorateSsoAdapter(base, keyring);
}

export async function createPrototypeAuth(database: D1Database, rawEncryptionKey: string | undefined, authSecret: string) {
  const options: BetterAuthOptions = {
    appName: "Step 07 adapter prototype",
    baseURL: "http://localhost:8787",
    secret: authSecret,
    database,
    emailAndPassword: { enabled: true, requireEmailVerification: false },
    plugins: [organization(), sso({ organizationProvisioning: { defaultRole: "member" } })],
  };
  const adapter = await createEncryptedD1Adapter(options, rawEncryptionKey);
  const auth = betterAuth({ ...options, database: () => adapter });
  return { auth, adapter };
}
