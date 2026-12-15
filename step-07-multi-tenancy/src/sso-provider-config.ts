export const enterpriseProviderId = "enterprise-google";
export const productionAuthDatabase = Object.freeze({
  accountId: "d0d0a8d33203c5c16306c161f3f9f41e",
  name: "learn-mcp-step-07-auth",
  id: "9fcf7209-e4b7-486b-b9a3-cd2e3dad547d",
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
