import { betterAuth } from "better-auth";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { mcp } from "@better-auth/mcp";
import { sso } from "@better-auth/sso";
import { jwt, organization } from "better-auth/plugins";

const baseURL = "https://learn-mcp-step-11.schema.invalid";
const resource = new URL("/mcp", baseURL).href;
const schemaOnlyD1 = {
  prepare() {
    const statement = {
      bind() { return statement; },
      async first() { return null; },
      async all() { return { results: [], success: true, meta: {} }; },
      async run() { return { success: true, meta: {} }; },
      async raw() { return []; },
    };
    return statement;
  },
  async batch() { return []; },
  async exec() { return { count: 0, duration: 0 }; },
} as never;

export const auth = betterAuth({
  appName: "Stockroom Step 11",
  baseURL,
  secret: "schema-generation-only-not-a-runtime-secret",
  database: schemaOnlyD1,
  emailAndPassword: { enabled: true, requireEmailVerification: false },
  disabledPaths: ["/token"],
  plugins: [
    jwt({ disableSettingJwtHeader: true }),
    organization({ allowUserToCreateOrganization: true, creatorRole: "admin" }),
    sso(),
    mcp({
      loginPage: "/sign-in",
      consentPage: "/consent",
      resource,
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      clientRegistrationDefaultApplicationType: "infer",
      clientRegistrationDefaultScopes: ["openid", "profile", "offline_access"],
      refreshTokenReuseInterval: 0,
    }),
    cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" }),
  ],
});

