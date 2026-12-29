import { resolveDeploymentEnvironment, type EnvironmentVariables } from "./deployment-environment.ts";

export const enterpriseProviderId = "enterprise-google";

export interface ProductionAuthDatabase {
  readonly accountId: string;
  readonly name: string;
  readonly id: string;
}

// Production SSO provisioning targets this step's one live D1 database, using
// the same fail-closed resource IDs as the Worker deployment.
export function productionAuthDatabaseFor(variables: EnvironmentVariables = process.env): ProductionAuthDatabase {
  const deployment = resolveDeploymentEnvironment("production", variables);
  const accountId = variables.STEP19_CLOUDFLARE_ACCOUNT_ID?.trim();
  if (!accountId || !/^[a-f0-9]{32}$/iu.test(accountId)) {
    throw new Error("Set STEP19_CLOUDFLARE_ACCOUNT_ID to the 32-character Cloudflare account ID for production.");
  }
  return Object.freeze({
    accountId,
    name: deployment.authDatabase.name,
    id: deployment.authDatabase.id,
  });
}
export const googleOidcEndpoints = Object.freeze({
  issuer: "https://accounts.google.com",
  authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
  tokenEndpoint: "https://oauth2.googleapis.com/token",
  userInfoEndpoint: "https://userinfo.googleapis.com/userinfo",
  jwksEndpoint: "https://www.googleapis.com/oauth2/v3/certs",
});

const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;

/** Accept a DNS company domain, never a URL, wildcard, empty label, or IP literal. */
export function isValidCompanyDomain(domain: string): boolean {
  if (domain.length > 253 || domain !== domain.toLowerCase() || domain.endsWith(".")) return false;
  const labels = domain.split(".");
  const isIpv4Literal = labels.length === 4 && labels.every((label) => /^\d{1,3}$/u.test(label) && Number(label) <= 255);
  if (isIpv4Literal) return false;
  return labels.length >= 2 && labels.every((label) => label.length <= 63 && DNS_LABEL.test(label));
}

export function googleOidcClientConfig(clientId: string) {
  return {
    ...googleOidcEndpoints,
    clientId,
    tokenEndpointAuthentication: "client_secret_basic",
    pkce: true,
    scopes: ["openid", "email", "profile"],
  } as const;
}

