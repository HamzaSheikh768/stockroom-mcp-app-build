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
import { registerDashboardTools } from "./dashboard";
import { registerOrderWidgets } from "./order-widgets";
import { registerTaskWidgets } from "./task-widgets";
import { attachToolUi, registerToolWidgets } from "./tool-widgets";
import { consumeImportBatch, isOrderImportDlq, isOrderImportQueue, parseImportCsv, recoverImports, registerImportTools } from "./order-import";
import { parseOrderIntegrityKeyring } from "./order-integrity";
import { modelId, selectEmbedder, testModelId } from "./embeddings";
import { evidenceModel, workersAiPolicyEvidence, type PolicyEvidence } from "./policy-evidence";
import { configuredCutoff, registerRetrievalTools } from "./retrieval";
import { getCompanyEvents, getUserState } from "./tenant";
import { policyApprovalArgsHash, policyApprovalCodec, registerPolicyWriteTool } from "./policy-tool";
import { userWriteLimit } from "./write-limit";
import { auditMcpCall, auditResult, auditToolName, type ToolDenialReason } from "./audit";
import { pseudonym, withSpan } from "./observability";
import { confirmDestructiveCall } from "./destructive-confirmation";
import { untrustedData } from "./untrusted-data";
import { forbiddenToolResponse, hasToolScopePolicy, insufficientScopeResponse, missingToolScope, requiresAdminRole, toolCallName } from "./tool-scopes";
import { registerSalesReportTools, type SalesReportWorkflowBinding } from "./sales-report";
import { makeTasksExtension } from "./tasks";
import { makeEventsExtension, registerEventFallbackTool } from "./events-extension";
import { billingPage, billingUrl, checkPlanForTool, checkPlatformBudget, createCheckout, quotaResponse, registerBillingTools } from "./billing";
import { usageBucket } from "./billing-plans";
import { plans } from "./billing-plans";
import { currentPlan } from "./billing";
import { handleStripeWebhook } from "./stripe-webhook";
import { mintUpgradeState, verifyUpgradeState } from "./upgrade-state";
import { getCompanyBilling } from "./tenant";
import {
  consumeEventBatch,
  isEventQueue,
  recoverEvents,
} from "./events-queue";
export { UserState } from "./user-state";
export { CompanyEvents } from "./company-events";
export { CompanyBilling } from "./company-billing";
export { SalesReportWorkflow } from "./sales-report";
import { resolveTenant, tenantDatabaseRoute, type TenantContext, type TenantDatabaseRoute } from "./tenant";
import { z } from "zod";

const mcpBrowserOrigins = new Set(["https://claude.ai", "https://chatgpt.com"]);
const publicListing = () => (env as Env & { PUBLIC_LISTING_MODE?: string }).PUBLIC_LISTING_MODE === "chatgpt";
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


export function createServer(tenant: TenantContext, database: TenantDatabaseRoute, salesReportWorkflow: SalesReportWorkflowBinding): McpServer {
  const listing = publicListing();
  const approval = policyApprovalCodec(env.BETTER_AUTH_SECRET ?? "", tenant, mcpRequest.getStore()?.approvalArgsHash ?? "");
  // Why: Tasks extension must be bound to the authenticated orgId per-request so that task ownership
  //      enforces the company membership matrix. Created inside createServer so each MCP request gets a fresh store.
  // Kyun: Tasks extension ko authenticated orgId se per-request bind karna chahiye taak task ownership
  //      company membership matrix enforce ho sake. createServer ke andar create karne se har MCP request ko fresh store milega.
  // Does: OrgId par basis par TasksExtension banata hai jo tasks/create, tasks/get, tasks/update, tasks/cancel handle karta hai.
  // If removed: generate_sales_report task create nahi kar payega; task ownership ambiguous rahega.
  const tasksExtension = makeTasksExtension(tenant, database, salesReportWorkflow);
  // Why: Events checks must read only the company from the verified token. The
  //      extension is built per MCP request, like Tasks, and uses the same route.
  // Kyun: Events check sirf verified token wali company parh sakta hai. Extension
  //      har MCP request ke liye Tasks ki tarah banayi jati hai.
  const eventsExtension = makeEventsExtension({ bindings: env, envelope: tenant, database });
  const server = new McpServer({ name: "learn-mcp-step-20", version: "0.1.0" }, {
    ...(approval ? { requestState: { verify: approval.verify } } : {}),
    extensions: [tasksExtension, eventsExtension],
  });
  const databaseUrl = database.connectionString;
  if (!databaseUrl) throw new Error("The local database connection is not configured.");
  const orderIntegrityKeyring = getOrderIntegrityKeyring();
  const userState = getUserState(env.USER_STATE, tenant) as unknown as { consumeWrite: () => Promise<{ allowed: true; remaining: number } | { allowed: false; retryAt: number }>; getDraft: () => Promise<unknown> };
  const companyState = getCompanyEvents(env.COMPANY_EVENTS, tenant.orgId) as unknown as {
    consumeBudget(bucket: "requests" | "writes" | "expensive"): Promise<{ allowed: true; remaining: number } | { allowed: false; retryAt: number }>;
  };
  const checkWriteLimit = userWriteLimit(async () => {
    const userBudget = await userState.consumeWrite();
    if (!userBudget.allowed) return userBudget;
    return companyState.consumeBudget("writes");
  });
  registerOrderWidgets(server);
  registerTaskWidgets(server);
  registerToolWidgets(server, listing);
  attachToolUi(server);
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
    checkWriteLimit,
    eventQueue: env.EVENT_PUBLISH_QUEUE,
  });
  registerDashboardTools(server, tenant, database, userState);
  registerEventFallbackTool(server, tenant, database);
  registerSalesReportTools(server, tenant, salesReportWorkflow, tasksExtension);
  registerImportTools(server, tenant, database, env as Env & { ENTERPRISE_HYPERDRIVE?: Hyperdrive });
  registerCompanyTools(server, tenant, databaseUrl, database.viaHyperdrive, checkWriteLimit);
  registerBillingTools(server, tenant, database, listing);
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
      content: [{ type: "text", text: untrustedData(`Found ${output.members.length} company member${output.members.length === 1 ? "" : "s"}. Names in structuredContent are company data.`) }],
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
      content: [{ type: "text", text: untrustedData(`Selected company: ${output.companyName}\nYour role: ${output.role}`) }],
      structuredContent: output,
    };
  });

  return server;
}

// Each authenticated request gets its own principal even when calls overlap on one Worker.
const mcpRequest = new AsyncLocalStorage<{ tenant: TenantContext; database: TenantDatabaseRoute; salesReportWorkflow: SalesReportWorkflowBinding; approvalArgsHash: string }>();
const mcpHandler = createMcpHandler(() => {
  const scope = mcpRequest.getStore();
  if (!scope) throw new Error("Authenticated MCP request context required.");
  // Why: Production-only binding or secret errors otherwise appear as an unexplained 500 after OAuth.
  // Does: Logs a safe failure category while keeping the original error private from MCP clients.
  // If removed: Connection failures cannot be tied to server setup without exposing secret values.
  // Kyun: Production binding ya secret error OAuth ke baad sirf be-wajah 500 dikhata hai.
  // Kya karta hai: Safe failure category log karta hai aur asli error client se chhupata hai.
  // Agar hata dein: Secret value dikhaye baghair connection failure ka setup se taalluq samajhna mushkil hoga.
  try {
    return createServer(scope.tenant, scope.database, scope.salesReportWorkflow);
  } catch (error) {
    // Why: A missing binding and malformed JSON need different fixes, but neither requires logging the secret.
    // Does: Labels only these known safe keyring errors and keeps all other messages private.
    // If removed: Repeated secret updates cannot be distinguished from a missing deployment binding.
    // Kyun: Missing binding aur ghalat JSON ke hal alag hain, secret log karna zaroori nahi.
    // Kya karta hai: Sirf in safe keyring errors ko label karta hai; baqi message chhupata hai.
    // Agar hata dein: Secret dobara set karne aur missing binding ka farq samajh nahi aayega.
    const detail = error instanceof Error && error.message === "ORDER_INTEGRITY_KEYRING is required."
      ? "keyring_missing"
      : error instanceof Error && error.message === "ORDER_INTEGRITY_KEYRING must be valid JSON."
        ? "keyring_invalid_json" : "other";
    console.error("mcp_server_setup_failed", { category: "setup_failed", detail });
    throw new Error("MCP server setup failed.");
  }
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

const costlyTools = new Set(["search_sales_policy", "find_products", "add_policy_document", "bulk_import_orders", "generate_sales_report", "start_sales_report"]);
const unmeteredWriteTools = new Set(["bulk_import_orders", "generate_sales_report", "start_sales_report", "approve_report"]);

function rateLimitedResponse(id: unknown, retryAt: number): Response {
  const retryAfter = Math.max(1, Math.ceil((retryAt - Date.now()) / 1000));
  return Response.json({ jsonrpc: "2.0", id,
    error: { code: -32029, message: "Per-user MCP rate limit reached. Retry later." } },
  { status: 429, headers: { "Retry-After": String(retryAfter) } });
}

export default {
  async queue(batch, environment) {
    // Why: One Worker consumes several queues in every environment, and each
    //      environment prefixes its queue names with its own Worker name.
    // Kyun: Ek Worker har environment mein kai queues consume karta hai, aur har
    //      environment apne queue names par apne Worker ka naam lagata hai.
    // Does: Routes batches by queue-name suffix instead of one staging name.
    // Kya karta hai: Batches ko ek staging naam ke bajaye queue-name suffix se route karta hai.
    // If removed: Production event or import batches would hit the wrong handler.
    // Agar hata dein: Production event ya import batches ghalat handler par jayenge.
    if (isEventQueue(batch.queue)) {
      await withSpan("queue.consume", {
        "messaging.system": "cloudflare-queues",
        "messaging.destination": batch.queue,
        "messaging.batch_size": batch.messages.length,
      }, () => consumeEventBatch(batch, environment as Env & { ENTERPRISE_HYPERDRIVE?: Hyperdrive }));
      return;
    }
    if (isOrderImportQueue(batch.queue) || isOrderImportDlq(batch.queue)) {
      await withSpan("queue.consume", {
        "messaging.system": "cloudflare-queues",
        "messaging.destination": batch.queue,
        "messaging.batch_size": batch.messages.length,
      }, () => consumeImportBatch(batch, environment as Env & { ENTERPRISE_HYPERDRIVE?: Hyperdrive }));
      return;
    }
    console.warn("queue_batch_unhandled", { queue: batch.queue, size: batch.messages.length });
  },
  async scheduled(_controller, environment) {
    const bindings = environment as Env & { ENTERPRISE_HYPERDRIVE?: Hyperdrive };
    // Scheduled service work receives only the bindings used for outbox and import recovery.
    const recoveryBindings = {
      AUTH_DB: bindings.AUTH_DB, HYPERDRIVE: bindings.HYPERDRIVE,
      ENTERPRISE_HYPERDRIVE: bindings.ENTERPRISE_HYPERDRIVE,
      DATABASE_MODE: bindings.DATABASE_MODE, SETTINGS_KV: bindings.SETTINGS_KV,
      ORDER_IMPORT_QUEUE: bindings.ORDER_IMPORT_QUEUE,
      COMPANY_EVENTS: bindings.COMPANY_EVENTS,
      EVENT_WEBHOOK_RETRY_QUEUE: bindings.EVENT_WEBHOOK_RETRY_QUEUE,
    };
    await withSpan("cron.order_import_recovery", {}, () => recoverImports(recoveryBindings));
    await withSpan("cron.event_outbox_recovery", {}, () => recoverEvents(recoveryBindings));
  },
  async fetch(request, _workerEnv, _executionContext: ExecutionContext) {
    const url = new URL(request.url);
    const listing = publicListing();
    if (url.pathname === "/stripe/webhook") {
      if (listing) return notFoundPage();
      return handleStripeWebhook(request, env as Env & { COMPANY_BILLING: DurableObjectNamespace });
    }
    if (url.pathname === "/billing/plans" || url.pathname === "/billing/return") {
      if (listing) return notFoundPage();
      if (request.method !== "GET") return new Response("Method not allowed", { status: 405 });
      return billingPage(url.pathname === "/billing/return");
    }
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

    const startedAt = performance.now();
    const requestId = crypto.randomUUID();
    let auditAttempt = request.method === "POST" && request.headers.get("Mcp-Method") === "tools/call";
    let auditUserId: string | undefined;
    let auditOrgId: string | undefined;
    let auditName: string | null = null;
    let auditedResponse: Response | undefined;
    let denialReason: ToolDenialReason | undefined;

    try {
      const protectedHandler = requireMcpAuth(await getAuth(), async (authenticatedRequest, claims) => {
        const call = await toolCallName(authenticatedRequest);
        auditAttempt ||= call !== null;
        auditName = call?.name ?? null;
        auditUserId = typeof claims.sub === "string" ? claims.sub : undefined;
        auditOrgId = typeof claims.orgId === "string" ? claims.orgId : undefined;
        const tenant = await withSpan("db.tenant_lookup", { "db.system": "cloudflare-d1" },
          () => resolveTenant(claims, env.AUTH_DB, requestId));
        if (!tenant) {
          denialReason = "inactive_membership";
          return Response.json({ error: "A valid token with an active company membership is required." }, { status: 403 });
        }
        if (listing && call && (call.name === "request_upgrade" || call.name === "get_my_plan"))
          return Response.json({ jsonrpc: "2.0", id: call.id, result: { isError: true,
            content: [{ type: "text", text: "Subscription purchases are unavailable in this plugin. Use get_my_usage to check current allowance." }] } });
        const state = getUserState(env.USER_STATE, tenant) as unknown as {
          consumeRequest(): Promise<{ allowed: true; remaining: number } | { allowed: false; retryAt: number }>;
          consumeWrite(): Promise<{ allowed: true; remaining: number } | { allowed: false; retryAt: number }>;
          consumeExpensive(): Promise<{ allowed: true; remaining: number } | { allowed: false; retryAt: number }>;
          claimConfirmation(nonce: string, expiresAt: number): Promise<boolean>;
        };
        const budget = await state.consumeRequest();
        if (!budget.allowed) return rateLimitedResponse(call?.id ?? null, budget.retryAt);
        const companyState = getCompanyEvents(env.COMPANY_EVENTS, tenant.orgId) as unknown as {
          consumeBudget(bucket: "requests" | "writes" | "expensive"): Promise<{ allowed: true; remaining: number } | { allowed: false; retryAt: number }>;
        };
        const companyBudget = await companyState.consumeBudget("requests");
        if (!companyBudget.allowed) return rateLimitedResponse(call?.id ?? null, companyBudget.retryAt);
        if (call) {
          if (!hasToolScopePolicy(call.name)) return forbiddenToolResponse(call.id, "tool has no scope policy.");
          const missing = missingToolScope(call.name, claims);
          if (missing) {
            denialReason = "missing_scope";
            return insufficientScopeResponse(call.id, missing, env.BETTER_AUTH_URL);
          }
        }
        if (call && requiresAdminRole(call.name) && tenant.role !== "admin") {
          denialReason = "admin_required";
          return forbiddenToolResponse(call.id, "current company admin role required.");
        }
        const envWithEnterprise = env as Env & { ENTERPRISE_HYPERDRIVE?: Hyperdrive };
        const database = tenantDatabaseRoute(tenant, {
          shared: env.HYPERDRIVE,
          enterprise: envWithEnterprise.ENTERPRISE_HYPERDRIVE,
          viaHyperdrive: env.DATABASE_MODE === "production",
        });
        if (!database) return Response.json({ error: "The selected company's database route is unavailable." }, { status: 503 });
        const reportLimit = call && (call.name === "start_sales_report" || call.name === "generate_sales_report")
          ? plans[await currentPlan(tenant, database)].reports : undefined;
        const reportMonthlyUsed = reportLimit ? (await getCompanyBilling(env.COMPANY_BILLING, tenant.orgId).usage()).reports : undefined;
        if (call && reportLimit === 0) return quotaResponse(call.id, "free", "reports", billingUrl(env.BETTER_AUTH_URL, "/billing/plans"), "reports", listing);
        if (call?.name === "request_upgrade") {
          const params = (await authenticatedRequest.clone().json() as { params?: { _meta?: Record<string, unknown>; requestState?: unknown } }).params;
          const meta = params?._meta;
          const capabilities = meta?.["io.modelcontextprotocol/clientCapabilities"] as { elicitation?: { url?: unknown } } | undefined;
          const plan = call.arguments.plan;
          if (plan !== "pro" && plan !== "team") return Response.json({ jsonrpc: "2.0", id: call.id,
            result: { isError: true, content: [{ type: "text", text: "Choose Pro or Team." }] } });
          if (params?.requestState !== undefined) {
            if (typeof params.requestState !== "string" || !await verifyUpgradeState(env.BETTER_AUTH_SECRET ?? "", tenant, plan, params.requestState))
              return forbiddenToolResponse(call.id, "Invalid or expired upgrade state.");
            return Response.json({ jsonrpc: "2.0", id: call.id, result: { content: [{ type: "text",
              text: "Stripe billing has been opened outside chat. Ask for get_my_plan to see the plan after Stripe confirms it." }] } });
          }
          if (capabilities?.elicitation && "url" in capabilities.elicitation) {
            let checkoutUrl: string;
            try { checkoutUrl = await createCheckout(tenant, plan); }
            catch { return Response.json({ jsonrpc: "2.0", id: call.id, result: { isError: true, content: [{ type: "text",
              text: "Stripe test-mode billing is unavailable. Check the configured plan and try again." }] } }); }
            return Response.json({ jsonrpc: "2.0", id: call.id, result: { resultType: "input_required",
              requestState: await mintUpgradeState(env.BETTER_AUTH_SECRET ?? "", tenant, plan),
              inputRequests: { checkout: { method: "elicitation/create", params: { mode: "url", url: checkoutUrl,
                message: "Continue on Stripe Checkout outside chat. The company plan changes after Stripe confirms payment." } } } } });
          }
        }
        const confirmed = await confirmDestructiveCall(authenticatedRequest, tenant, env.BETTER_AUTH_SECRET ?? "",
          (nonce, expiresAt) => state.claimConfirmation(nonce, expiresAt),
          (reason) => { denialReason = reason; }, reportLimit, reportMonthlyUsed);
        if (confirmed instanceof Response) return confirmed;
        if (call && unmeteredWriteTools.has(call.name)) {
          const writeBudget = await state.consumeWrite();
          if (!writeBudget.allowed) return rateLimitedResponse(call.id, writeBudget.retryAt);
          const companyWriteBudget = await companyState.consumeBudget("writes");
          if (!companyWriteBudget.allowed) return rateLimitedResponse(call.id, companyWriteBudget.retryAt);
        }
        if (call && costlyTools.has(call.name)) {
          const costlyBudget = await state.consumeExpensive();
          if (!costlyBudget.allowed) return rateLimitedResponse(call.id, costlyBudget.retryAt);
          const companyCostlyBudget = await companyState.consumeBudget("expensive");
          if (!companyCostlyBudget.allowed) return rateLimitedResponse(call.id, companyCostlyBudget.retryAt);
        }
        if (call) {
          const bucket = usageBucket(call.name);
          if (bucket) {
            const platformLimit = Number((env as Env & { PLATFORM_MONTHLY_CALLS?: string }).PLATFORM_MONTHLY_CALLS ?? "100000");
            if (!await checkPlatformBudget(Number.isSafeInteger(platformLimit) && platformLimit > 0 ? platformLimit : 100_000))
              return Response.json({ jsonrpc: "2.0", id: call.id, result: { isError: true, content: [{ type: "text", text: "The service-wide monthly safety budget is reached. Try again after the UTC month resets or contact Stockroom support." }] } });
            const idempotencyKey = typeof call.arguments.idempotencyKey === "string" ? `${tenant.userId}:${call.arguments.idempotencyKey}` : undefined;
            let projectedOrders = call.name === "submit_draft" && call.arguments.confirmation === "review" ? 0 : 1;
            if (call.name === "bulk_import_orders" && typeof call.arguments.csv === "string") {
              try { projectedOrders = parseImportCsv(call.arguments.csv).length; } catch { /* Input validation in the tool explains invalid CSV. */ }
            }
            const allowance = await checkPlanForTool(tenant, database, call.name, bucket, idempotencyKey, projectedOrders);
            if (!allowance.allowed) return "orderCapacityExceeded" in allowance
              ? Response.json({ jsonrpc: "2.0", id: call.id, result: { isError: true, content: [{ type: "text", text: listing
                ? "Your company's stored-order allowance is reached. No more orders can be stored until this allowance changes."
                : `The ${allowance.plan} plan's stored-order limit is reached. Ask an admin to upgrade at ${billingUrl(env.BETTER_AUTH_URL, "/billing/plans")}` }] } })
              : quotaResponse(call.id, allowance.plan, bucket, billingUrl(env.BETTER_AUTH_URL, "/billing/plans"), allowance.exhausted, listing);
          }
        }
        // Why: The report tools need the Workflow binding declared in cloudflare.config.ts.
        // Kyun: Report tools ko cloudflare.config.ts mein declared Workflow binding chahiye.
        // Does: Gives this authenticated request the bound report Workflow.
        // Kya karta hai: Is authenticated request ko bound report Workflow deta hai.
        // If removed: start_sales_report cannot create or check its durable run.
        // Agar hata dein: start_sales_report apna durable run create ya check nahi kar sakega.
        const reportWorkflow = (env as Env & { SALES_REPORT_WORKFLOW: SalesReportWorkflowBinding }).SALES_REPORT_WORKFLOW;
        const approvalArgsHash = call?.name === "add_policy_document" ? policyApprovalArgsHash(call.arguments) : "";
        const dispatch = () => mcpRequest.run({ tenant, database, salesReportWorkflow: reportWorkflow, approvalArgsHash }, () => mcpHandler.fetch(confirmed));
        return call ? withSpan("mcp.tool_call", {
          "mcp.tool": auditToolName(call.name),
          "mcp.request_id": requestId,
          "tenant": pseudonym(tenant.orgId),
        }, dispatch) : dispatch();
      }, { resource: new URL("/mcp", env.BETTER_AUTH_URL).href });

      auditedResponse = await withSpan("mcp.request", { "mcp.request_id": requestId }, () => protectedHandler(request));
      return withMcpCors(auditedResponse, request);
    } finally {
      if (auditAttempt) {
        const durationMs = performance.now() - startedAt;
        auditMcpCall({ orgId: auditOrgId, userId: auditUserId, requestId, toolName: auditName,
          result: auditedResponse ? await auditResult(auditedResponse) : "server_error", durationMs, denialReason });
      }
    }
  },
} satisfies ExportedHandler<Env>;

