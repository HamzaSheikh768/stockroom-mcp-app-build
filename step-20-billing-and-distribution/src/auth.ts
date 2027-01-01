import { env } from "cloudflare:workers";
import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import { sso } from "@better-auth/sso";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { createProtectedD1Adapter } from "./sso-adapter";
import { loadSsoSecretKeyring } from "./sso-secret-keyring";
import { enterpriseProviderId, isValidCompanyDomain } from "./sso-provider-config";
import { allowedClientMetadataUrl, fetchAllowedClientMetadata } from "./auth-client-allowlist";
import { STOCKROOM_SCOPES } from "./tool-scopes";
import { configuredGoogleCredentials } from "./google-credentials";

const authUrl = env.BETTER_AUTH_URL;
const mcpResource = new URL("/mcp", authUrl).href;

export function isGoogleSignInAvailable(): boolean {
  return configuredGoogleCredentials(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET) !== null;
}

function assertEnterpriseIdentity(provider: { providerId: string; domain: string },
  userInfo: Record<string, unknown>, expectedUserEmail?: string): void {
  const domain = provider.domain.trim().toLowerCase();
  const email = typeof userInfo.email === "string" ? userInfo.email.trim().toLowerCase() : "";
  if (provider.providerId !== enterpriseProviderId || userInfo.emailVerified !== true ||
      (expectedUserEmail !== undefined && email !== expectedUserEmail.trim().toLowerCase()) ||
      !isValidCompanyDomain(domain) || email.split("@").at(-1) !== domain) {
    throw new Error("Enterprise SSO identity is not eligible");
  }
}

async function initializeAuth() {
const googleCredentials = configuredGoogleCredentials(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET);
const options = {
  appName: "Stockroom",
  baseURL: authUrl,
  secret: env.BETTER_AUTH_SECRET,
  database: env.AUTH_DB,
  trustedOrigins: [new URL(authUrl).origin],
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: false,
  },
  // Why: A Google OAuth client allows personal Gmail and Workspace users to sign in without a company SSO provider.
  // Kyun: Google OAuth client personal Gmail aur Workspace users ko company SSO provider ke baghair sign-in deta hai.
  // Does: Sends users to Google and verifies the returned identity using server-side credentials.
  // Kya karta hai: Users ko Google bhejta hai aur returned identity server credentials se verify karta hai.
  // If removed: The Google button would have no real OAuth provider behind it.
  // Agar hata dein: Google button ke peeche asli OAuth provider nahi hoga.
  socialProviders: googleCredentials ? {
    google: { ...googleCredentials, prompt: "select_account" },
  } : undefined,
  disabledPaths: [
    "/token", "/sso/register", "/sso/update-provider", "/sso/delete-provider",
    "/sso/providers", "/sso/get-provider", "/sso/request-domain-verification", "/sso/verify-domain",
  ],
  account: { accountLinking: { enabled: true, disableImplicitLinking: true, requireLocalEmailVerified: true } },
  databaseHooks: {
    user: {
      create: {
        after: async (user) => {
          const slug = `personal-${user.id.toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 48)}`;
          await (await getAuth()).api.createOrganization({
            body: {
              name: `${user.name || user.email}'s company`,
              slug,
              userId: user.id,
            },
          });
        },
      },
    },
  },
  plugins: [
    jwt({ disableSettingJwtHeader: true }),
    organization({
      allowUserToCreateOrganization: true,
      creatorRole: "admin",
      requireEmailVerificationOnInvitation: true,
    }),
    sso({
      providersLimit: 0,
      trustEmailVerified: true,
      provisionUserOnEveryLogin: true,
      provisionUser: ({ userInfo, provider }) => assertEnterpriseIdentity(provider, userInfo),
      organizationProvisioning: {
        defaultRole: "member",
        getRole: async ({ user, userInfo, provider }) => {
          assertEnterpriseIdentity(provider, userInfo, user.email);
          return "member";
        },
      },
    }),
    mcp({
      scopes: ["openid", "profile", "email", "offline_access", ...STOCKROOM_SCOPES],
      loginPage: "/sign-in",
      consentPage: "/consent",
      resource: mcpResource,
      resourceSeedScope: "process",
      refreshTokenReuseInterval: 0,
      postLogin: {
        page: "/select-company",
        shouldRedirect: async ({ user, session, isContinuation }): Promise<boolean> => {
          const organizations = await env.AUTH_DB.prepare(
            "SELECT organization.id FROM organization JOIN member ON member.organizationId = organization.id WHERE member.userId = ?1",
          ).bind(user.id).all<{ id: string }>();
          const activeOrganizationId = session.activeOrganizationId;
          const activeOrganizationIsValid = Boolean(
            typeof activeOrganizationId === "string" && organizations.results.some((organization) => organization.id === activeOrganizationId),
          );
          if (!activeOrganizationIsValid) return true;
          return !isContinuation && organizations.results.length > 1;
        },
        consentReferenceId: ({ session }) =>
          typeof session.activeOrganizationId === "string" ? session.activeOrganizationId : undefined,
      },
      customAccessTokenClaims: async ({ user, referenceId }) => {
        if (!user) return {};
        const orgId = typeof referenceId === "string" ? referenceId : null;
        if (!orgId) throw new Error("Choose a company before authorizing this MCP connection.");
        const membership = await env.AUTH_DB.prepare(
          "SELECT 1 AS active FROM member WHERE userId = ?1 AND organizationId = ?2 LIMIT 1",
        ).bind(user.id, orgId).first<{ active: number }>();
        if (!membership) throw new Error("You are no longer a member of the selected company.");
        return { orgId };
      },
    }),
    cimd({
      metadataProfile: "mcp-2026-07-28",
      isMetadataDocumentUrlAllowed: allowedClientMetadataUrl,
      fetchClientMetadataResource: fetchAllowedClientMetadata,
    }),
  ],
} satisfies BetterAuthOptions;
  const adapter = await createProtectedD1Adapter(options, loadSsoSecretKeyring(env.SSO_ENCRYPTION_KEYRING));
  return betterAuth({ ...options, database: () => adapter });
}

// Why: Under the stateless Workers runtime a promise cannot settle after the request that made it ends.
// Kyun: Stateless Workers runtime mein promise us request ke baad settle nahi ho sakti jo use bana gayi.
// Does: Builds a fresh auth instance for the current request, so no auth promise is shared across requests.
// Kya karta hai: Har request ke liye naya auth instance banata hai, is liye koi auth promise requests ke darmiyan share nahi hoti.
// If removed: A cached module-level promise makes /api/auth, /select-company and /mcp fail with error 1101.
// Agar hata dein: Module-level cached promise /api/auth, /select-company aur /mcp ko error 1101 par gira deti hai.
export function getAuth(): ReturnType<typeof initializeAuth> {
  return initializeAuth();
}

