import { env } from "cloudflare:workers";
import { AsyncLocalStorage } from "node:async_hooks";
import { requireMcpAuth } from "@better-auth/mcp";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { getAuth } from "./auth";
import { registerCompanyTools } from "./company";
import { attachSkills } from "./skills";
import { acceptInvitationPage } from "./pages/accept-invitation";
import { consentPage } from "./pages/consent";
import { homePage } from "./pages/home";
import { notFoundPage } from "./pages/not-found";
import { selectCompanyPage } from "./pages/select-company";
import { signInPage } from "./pages/sign-in";
import { activateSsoCompany } from "./pages/sso-activate";
import { registerSalesTools } from "./sales";
import { registerOrderWidgets } from "./order-widgets";
import { consumeImportBatch, recoverImports, registerImportTools } from "./order-import";
import { parseOrderIntegrityKeyring } from "./order-integrity";
import { modelId, selectEmbedder, testModelId } from "./embeddings";
import { evidenceModel, workersAiPolicyEvidence, type PolicyEvidence } from "./policy-evidence";
import { configuredCutoff, registerRetrievalTools } from "./retrieval";
import { getUserState } from "./tenant";
import { policyApprovalCodec, registerPolicyWriteTool } from "./policy-tool";
import { userWriteLimit } from "./write-limit";
export { UserState } from "./user-state";
import { resolveTenant, tenantDatabaseRoute, type TenantContext, type TenantDatabaseRoute } from "./tenant";
import { z } from "zod";

const mcpBrowserOrigins = new Set(["https://claude.ai", "https://chatgpt.com"]);
const companyMembersOutput = z.object({
  members: z.array(z.strictObject({
    userId: z.string(),
    name: z.string(),
    email: z.string().email(),
    role: z.enum(["member", "admin"]),
  })),
});
const companyContextOutput = z.object({
  companyName: z.string(),
  role: z.enum(["member", "admin"]),
});

function allowedMcpOrigin(request: Request): string | null {
  const origin = request.headers.get("Origin");
  return origin && mcpBrowserOrigins.has(origin) ? origin : null;
}

function withMcpCors(response: Response, request: Request): Response {
  const origin = allowedMcpOrigin(request);
  if (!origin) return response;

  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Method, Mcp-Name");
  headers.set("Access-Control-Expose-Headers", "WWW-Authenticate");
  headers.set("Access-Control-Max-Age", "86400");
  const vary = new Set((headers.get("Vary") ?? "").split(",").map((value) => value.trim()).filter(Boolean));
  vary.add("Origin");
  headers.set("Vary", [...vary].join(", "));

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function getOrderIntegrityKeyring() {
  return parseOrderIntegrityKeyring((env as Env & { ORDER_INTEGRITY_KEYRING?: string }).ORDER_INTEGRITY_KEYRING);
}

export function createServer(tenant: TenantContext, database: TenantDatabaseRoute): McpServer {
  const approval = policyApprovalCodec(env.BETTER_AUTH_SECRET ?? "", tenant);
  const server = new McpServer({ name: "learn-mcp-step-12", version: "0.1.0" },
    approval ? { requestState: { verify: approval.verify } } : undefined);
  const databaseUrl = database.connectionString;
  if (!databaseUrl) throw new Error("The local database connection is not configured.");
  const orderIntegrityKeyring = getOrderIntegrityKeyring();
  const userState = getUserState(env.USER_STATE, tenant) as unknown as { consumeWrite: () => Promise<{ allowed: true; remaining: number } | { allowed: false; retryAt: number }> };
  const checkWriteLimit = userWriteLimit(() => userState.consumeWrite());
  registerOrderWidgets(server);
  registerSalesTools(server, tenant, databaseUrl, {
    viaHyperdrive: database.viaHyperdrive,
    envDb: env.AUTH_DB,
    orderIntegrityKeyring,
    getActiveMembership: async () => {
      const membership = await env.AUTH_DB.prepare("SELECT role FROM member WHERE userId = ?1 AND organizationId = ?2")
        .bind(tenant.userId, tenant.orgId).first<{ role: string }>();
      return membership?.role === "member" || membership?.role === "admin";
    },
    userState: userState as never,
  });
  registerImportTools(server, tenant, database, env as Env & { ENTERPRISE_HYPERDRIVE?: Hyperdrive });
  registerCompanyTools(server, tenant, databaseUrl, database.viaHyperdrive, checkWriteLimit);
  attachSkills(server, tenant, database);
  const retrievalContext = { connectionString: databaseUrl, orgId: tenant.orgId, viaHyperdrive: database.viaHyperdrive, onError: () => {} };
  const embedder = selectEmbedder(env.EMBEDDING_BACKEND, env.DATABASE_MODE === "development", (text) => env.AI.run(modelId, { text }));
  const verifyPolicy: PolicyEvidence = embedder.id === testModelId
    ? async (_, rows) => rows.filter((row) => row.similarity >= 0.5)
    : workersAiPolicyEvidence((request) => env.AI.run(evidenceModel, request));
  const demoCompany = env.RETRIEVAL_DEMO_ORG_IDS.split(",").includes(tenant.orgId);
  registerRetrievalTools(server, retrievalContext, embedder, verifyPolicy,
    configuredCutoff(env.POLICY_SEARCH_CUTOFF) ?? (demoCompany ? configuredCutoff(env.RETRIEVAL_DEMO_POLICY_CUTOFF) : undefined),
    configuredCutoff(env.PRODUCT_SEARCH_CUTOFF) ?? (demoCompany ? configuredCutoff(env.RETRIEVAL_DEMO_PRODUCT_CUTOFF) : undefined));
  registerPolicyWriteTool(server, tenant, retrievalContext, embedder, approval, async () => {
    const membership = await env.AUTH_DB.prepare("SELECT role FROM member WHERE userId = ?1 AND organizationId = ?2")
      .bind(tenant.userId, tenant.orgId).first<{ role: string }>();
    return membership?.role === "admin";
  }, checkWriteLimit);

  server.registerTool("list_company_members", {
    title: "List company members",
    description: "List the members of the company selected for this connection. Available to company admins only.",
    inputSchema: z.strictObject({}),
    outputSchema: companyMembersOutput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async () => {
    if (tenant.role !== "admin") {
      return {
        isError: true,
        content: [{ type: "text", text: "403 Forbidden: list_company_members requires the admin role." }],
      };
    }

    const result = await env.AUTH_DB.prepare(
      "SELECT member.userId AS userId, user.name AS name, user.email AS email, member.role AS role FROM member INNER JOIN user ON user.id = member.userId WHERE member.organizationId = ?1 ORDER BY member.createdAt ASC",
    ).bind(tenant.orgId).all<{ userId: string; name: string; email: string; role: "member" | "admin" }>();
    const output = companyMembersOutput.parse({ members: result.results });
    return {
      content: [{ type: "text", text: `Found ${output.members.length} company member${output.members.length === 1 ? "" : "s"}.` }],
      structuredContent: output,
    };
  });

  server.registerTool("get_my_company", {
    title: "Get my selected company",
    description: "Show the company selected for this connection and your current role in it.",
    inputSchema: z.strictObject({}),
    outputSchema: companyContextOutput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async () => {
    const company = await env.AUTH_DB.prepare(
      "SELECT name FROM organization WHERE id = ?1 LIMIT 1",
    ).bind(tenant.orgId).first<{ name: string }>();
    if (!company) {
      return {
        isError: true,
        content: [{ type: "text", text: "The selected company could not be found." }],
      };
    }

    const output = companyContextOutput.parse({ companyName: company.name, role: tenant.role });
    return {
      content: [{ type: "text", text: `Selected company: ${output.companyName}\nYour role: ${output.role}` }],
      structuredContent: output,
    };
  });

  return server;
}

// Each authenticated request gets its own principal even when calls overlap on one Worker.
const mcpRequest = new AsyncLocalStorage<{ tenant: TenantContext; database: TenantDatabaseRoute }>();
const mcpHandler = createMcpHandler(() => {
  const scope = mcpRequest.getStore();
  if (!scope) throw new Error("Authenticated MCP request context required.");
  return createServer(scope.tenant, scope.database);
}, {
  route: "/mcp",
  legacy: "reject",
  corsOptions: false,
  allowedOriginHostnames: [
    ...[...mcpBrowserOrigins].map((origin) => new URL(origin).hostname),
    new URL(env.BETTER_AUTH_URL).hostname,
    "localhost", "127.0.0.1", "[::1]",
  ],
});

export default {
  async queue(batch, environment) {
    await consumeImportBatch(batch, environment as Env & { ENTERPRISE_HYPERDRIVE?: Hyperdrive });
  },
  async scheduled(_controller, environment) {
    await recoverImports(environment as Env & { ENTERPRISE_HYPERDRIVE?: Hyperdrive });
  },
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/") return homePage(request);
    if (url.pathname === "/sign-in" || url.pathname === "/consent") {
      if (request.method !== "GET") return new Response("Method not allowed.", { status: 405, headers: { Allow: "GET" } });
      return url.pathname === "/sign-in" ? signInPage(request) : consentPage(request);
    }
    if (url.pathname === "/select-company") return selectCompanyPage(request);
    if (url.pathname === "/sso/enterprise/activate") return activateSsoCompany(request);
    if (url.pathname === "/accept-invitation") return acceptInvitationPage(request);
    if (url.pathname === "/api/auth" || url.pathname.startsWith("/api/auth/") || url.pathname.startsWith("/.well-known/")) {
      return (await getAuth()).handler(request);
    }
    if (url.pathname !== "/mcp") return notFoundPage();

    if (request.method === "OPTIONS") {
      const origin = allowedMcpOrigin(request);
      if (!origin) return new Response(null, { status: 403 });
      return withMcpCors(new Response(null, { status: 204 }), request);
    }

    const protectedHandler = requireMcpAuth(await getAuth(), async (authenticatedRequest, claims) => {
      const tenant = await resolveTenant(claims, env.AUTH_DB, crypto.randomUUID());
      if (!tenant) {
        return Response.json({ error: "A valid token with an active company membership is required." }, { status: 403 });
      }
      const envWithEnterprise = env as Env & { ENTERPRISE_HYPERDRIVE?: Hyperdrive };
      const database = tenantDatabaseRoute(tenant, {
        shared: env.HYPERDRIVE,
        enterprise: envWithEnterprise.ENTERPRISE_HYPERDRIVE,
        viaHyperdrive: env.DATABASE_MODE === "production",
      });
      if (!database) return Response.json({ error: "The selected company's database route is unavailable." }, { status: 503 });
      return mcpRequest.run({ tenant, database }, () => mcpHandler.fetch(authenticatedRequest));
    }, { resource: new URL("/mcp", env.BETTER_AUTH_URL).href });

    return withMcpCors(await protectedHandler(request), request);
  },
} satisfies ExportedHandler<Env>;

