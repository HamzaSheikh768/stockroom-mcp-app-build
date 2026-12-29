import { createKyselyAdapter, kyselyAdapter } from "@better-auth/kysely-adapter";
import type { BetterAuthOptions } from "better-auth";
import type { DBAdapter, DBTransactionAdapter } from "@better-auth/core/db/adapter";
import { decryptSsoClientSecret, type SsoSecretContext } from "./sso-secret-crypto";
import { requireSsoSecretKeyring, type SsoKeyringLoadResult } from "./sso-secret-keyring";
import { enterpriseProviderId, googleOidcEndpoints } from "./sso-provider-config";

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

function isProviderLockRequest(request: Parameters<DBAdapter["update"]>[0]): boolean {
  const update = request.update;
  if (!isRecord(update) || Object.keys(update).length !== 1 || update.providerId !== enterpriseProviderId) return false;
  if (request.where.length !== 2) return false;
  const id = request.where.find((clause) => clause.field === "id");
  const providerId = request.where.find((clause) => clause.field === "providerId");
  return Boolean(id && typeof id.value === "string" && id.value.length > 0 && !id.operator &&
    providerId && providerId.value === enterpriseProviderId && !providerId.operator);
}

async function revealProviderRecord(value: unknown, keyringResult: SsoKeyringLoadResult): Promise<unknown> {
  if (!isRecord(value) || typeof value.oidcConfig !== "string") return value;
  const context = readContext(value);
  const config = parseOidcConfig(value.oidcConfig);
  if (context.providerId !== enterpriseProviderId || value.issuer !== googleOidcEndpoints.issuer ||
      Object.entries(googleOidcEndpoints).some(([field, expected]) => config[field] !== expected) ||
      config.tokenEndpointAuthentication !== "client_secret_basic" || config.pkce !== true ||
      !Array.isArray(config.scopes) ||
      JSON.stringify(config.scopes) !== JSON.stringify(["openid", "email", "profile"])) {
    throw new Error("SSO provider configuration is invalid");
  }
  config.clientSecret = await decryptSsoClientSecret(readString(config.clientSecret, "client secret"), context, requireSsoSecretKeyring(keyringResult));
  return { ...value, oidcConfig: JSON.stringify(config) };
}

type AdapterOperations = Omit<DBAdapter, "transaction">;
type CreateRequest<T extends Record<string, any>> = {
  model: string;
  data: Omit<T, "id">;
  select?: string[];
  forceAllowId?: boolean;
};

function decorateOperations(base: AdapterOperations, keyringResult: SsoKeyringLoadResult): AdapterOperations {
  return {
    id: base.id,
    options: base.options,
    createSchema: base.createSchema?.bind(base),
    // The generic bound matches Better Auth's public DBAdapter.create contract.
    create: async <T extends Record<string, any>, R = T>(request: CreateRequest<T>): Promise<R> => {
      if (request.model === "ssoProvider") throw new Error("SSO provider configuration is immutable");
      return base.create<T, R>(request);
    },
    findOne: async <T>(request: Parameters<DBAdapter["findOne"]>[0]) => {
      const result = await base.findOne<T>(request);
      if (request.model !== "ssoProvider") return result;
      if (isRecord(result) && result.providerId !== enterpriseProviderId) return null;
      return await revealProviderRecord(result, keyringResult) as T | null;
    },
    findMany: async <T>(request: Parameters<DBAdapter["findMany"]>[0]) => {
      const results = await base.findMany<T>(request);
      return request.model === "ssoProvider"
        ? await Promise.all(results.filter((result) => isRecord(result) && result.providerId === enterpriseProviderId)
          .map(async (result) => await revealProviderRecord(result, keyringResult) as T))
        : results;
    },
    count: async (request) => base.count(request),
    update: async <T>(request: Parameters<DBAdapter["update"]>[0]) => {
      if (request.model !== "ssoProvider") return base.update<T>(request);
      if (isProviderLockRequest(request)) {
        const result = await base.update<T>(request);
        return await revealProviderRecord(result, keyringResult) as T | null;
      }
      throw new Error("SSO provider configuration is immutable");
    },
    updateMany: async (request) => {
      if (request.model === "ssoProvider") throw new Error("SSO provider configuration is immutable");
      return base.updateMany(request);
    },
    delete: async (request) => {
      if (request.model === "ssoProvider") throw new Error("SSO provider configuration is immutable");
      return base.delete(request);
    },
    deleteMany: async (request) => {
      if (request.model === "ssoProvider") throw new Error("SSO provider configuration is immutable");
      return base.deleteMany(request);
    },
    consumeOne: async <T>(request: Parameters<DBAdapter["consumeOne"]>[0]) => {
      if (request.model === "ssoProvider") throw new Error("SSO provider configuration is immutable");
      return base.consumeOne<T>(request);
    },
    incrementOne: async <T>(request: Parameters<DBAdapter["incrementOne"]>[0]) => {
      if (request.model === "ssoProvider") throw new Error("SSO provider configuration is immutable");
      return base.incrementOne<T>(request);
    },
  };
}

function decorateTransactionAdapter(base: DBTransactionAdapter, keyringResult: SsoKeyringLoadResult): DBTransactionAdapter {
  return decorateOperations(base, keyringResult);
}

export function decorateSsoAdapter(base: DBAdapter, keyringResult: SsoKeyringLoadResult): DBAdapter {
  return {
    ...decorateOperations(base, keyringResult),
    transaction: async <R>(callback: (transaction: DBTransactionAdapter) => Promise<R>) =>
      base.transaction(async (transaction) => callback(decorateTransactionAdapter(transaction, keyringResult))),
  };
}

export async function createProtectedD1Adapter(options: BetterAuthOptions, keyringResult: SsoKeyringLoadResult): Promise<DBAdapter> {
  const { kysely, databaseType, transaction } = await createKyselyAdapter(options);
  if (!kysely || databaseType !== "sqlite") throw new Error("The SSO adapter requires a D1 Kysely adapter");
  const base = kyselyAdapter(kysely, { type: databaseType, transaction, debugLogs: false })(options);
  return decorateSsoAdapter(base, keyringResult);
}

