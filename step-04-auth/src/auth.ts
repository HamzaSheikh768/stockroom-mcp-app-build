import { env } from "cloudflare:workers";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { mcp } from "@better-auth/mcp";
import { betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { createCimdFetcher } from "./cimd-fetch";

const authUrl = env.BETTER_AUTH_URL;
const mcpResource = new URL("/mcp", authUrl).href;

export const auth = betterAuth({
  appName: "Stockroom Step 04",
  baseURL: authUrl,
  secret: env.BETTER_AUTH_SECRET,
  database: env.AUTH_DB,
  trustedOrigins: [new URL(authUrl).origin],
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: false,
  },
  disabledPaths: ["/token"],
  databaseHooks: {
    user: {
      create: {
        after: async (user) => {
          const slug = `personal-${user.id.toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 48)}`;
          await auth.api.createOrganization({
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
    }),
    mcp({
      loginPage: "/sign-in",
      consentPage: "/consent",
      resource: mcpResource,
      resourceSeedScope: "process",
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      clientRegistrationDefaultApplicationType: "infer",
      clientRegistrationDefaultScopes: ["openid", "profile", "offline_access"],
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
      fetchClientMetadataResource: createCimdFetcher(fetchClientMetadataResource),
      metadataProfile: "mcp-2026-07-28",
    }),
  ],
});
