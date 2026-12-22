export const enterpriseProviderId = "enterprise-google";
export const productionAuthDatabase = Object.freeze({
  accountId: process.env.STEP15_CLOUDFLARE_ACCOUNT_ID?.trim() || "00000000000000000000000000000000",
  name: "learn-mcp-step-15-auth",
  id: process.env.STEP15_AUTH_D1_ID?.trim() || "11111111-1111-4111-8111-111111111111",
});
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

