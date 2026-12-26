import { bindings, defineConfig, exports, triggers } from "cf/config";
import { productionAuthDatabase } from "./src/sso-provider-config.ts";
import { embeddingBackend } from "./src/embeddings.ts";

export default defineConfig(({ mode }) => {
	const isLocal = mode === "development" || mode === "test";
	const embedder = embeddingBackend(process.env.STEP17_EMBEDDER ?? (mode === "test" ? "deterministic" : undefined), isLocal);
	const localConnectionString = mode === "test" ? process.env.TEST_DATABASE_URL : process.env.LOCAL_HYPERDRIVE_URL;
	const enterpriseHyperdriveId = process.env.STEP17_ENTERPRISE_HYPERDRIVE_ID?.trim();
	const localEnterpriseConnectionString = process.env.LOCAL_ENTERPRISE_HYPERDRIVE_URL;
	const policyCutoff = mode === "development"
		? process.env.STEP17_POLICY_PREVIEW_CUTOFF ?? process.env.STEP17_POLICY_SEARCH_CUTOFF
		: process.env.STEP17_POLICY_SEARCH_CUTOFF;
	const productCutoff = mode === "development"
		? process.env.STEP17_PRODUCT_PREVIEW_CUTOFF ?? process.env.STEP17_PRODUCT_SEARCH_CUTOFF
		: process.env.STEP17_PRODUCT_SEARCH_CUTOFF;
	return ({
		worker: {
		name: "learn-mcp-step-17",
		compatibilityDate: "2026-12-24",
		compatibilityFlags: [
			"global_fetch_strictly_public",
		],
		entrypoint: "src/index.ts",
		triggers: [
			triggers.queue({ name: "learn-mcp-step-17-order-imports", maxBatchSize: 2, maxBatchTimeout: 5, maxRetries: 3, deadLetterQueue: "learn-mcp-step-17-order-imports-dlq" }),
			triggers.queue({ name: "learn-mcp-step-17-order-imports-dlq", maxBatchSize: 2, maxBatchTimeout: 5 }),
			triggers.queue({ name: "learn-mcp-step-17-event-publish", maxBatchSize: 10, maxBatchTimeout: 5, maxRetries: 3, deadLetterQueue: "learn-mcp-step-17-event-publish-dlq" }),
			triggers.queue({ name: "learn-mcp-step-17-event-publish-dlq", maxBatchSize: 10, maxBatchTimeout: 5 }),
			triggers.queue({ name: "learn-mcp-step-17-event-webhook-retry", maxBatchSize: 10, maxBatchTimeout: 5, maxRetries: 3, deadLetterQueue: "learn-mcp-step-17-event-webhook-retry-dlq" }),
			triggers.queue({ name: "learn-mcp-step-17-event-webhook-retry-dlq", maxBatchSize: 10, maxBatchTimeout: 5 }),
			triggers.scheduled({ schedule: "*/5 * * * *" }),
		],
			exports: {
				UserState: exports.durableObject({ storage: "sqlite" }),
				// Why: One company-scoped Durable Object holds all event subscriptions and webhook secrets.
				// Kyun: Ek company-scoped Durable Object saari event subscriptions aur webhook secrets rakhta hai.
				// Does: Gives events one fan-out point per tenant without sharing state across companies.
				// Kya karta hai: Har tenant ke liye events ka ek fan-out point deta hai, company states alag rakhta hai.
				// If removed: Webhook subscriptions could not survive a Worker restart.
				// Agar hata dein: Webhook subscriptions Worker restart ke baad zinda na rehte.
				CompanyEvents: exports.durableObject({ storage: "sqlite" }),
				// Why: Cloudflare needs to register the durable sales-report class under this Worker.
				// Kyun: Cloudflare ko durable sales-report class is Worker ke naam se register karni hai.
				// Does: Declares the Workflow that runs one sales-report job per instance.
				// Kya karta hai: Har instance mein aik sales-report job chalane wala Workflow declare karta hai.
				// If removed: The Worker cannot deploy or run this Workflow class.
				// Agar hata dein: Worker is Workflow class ko deploy ya run nahi kar sakega.
				SalesReportWorkflow: exports.workflow({ name: "learn-mcp-step-17-sales-report" }),
			},
		observability: {
			enabled: true,
			redactQueryString: true,
			logs: { enabled: true, headSamplingRate: 1 },
			traces: { enabled: true, headSamplingRate: 1 },
		},
		env: {
			BETTER_AUTH_URL: bindings.text(mode === "development" || mode === "test"
				? "http://localhost:5173"
				: process.env.STEP17_WORKER_URL?.trim() || "https://learn-mcp-step-17.example.invalid/"),
			BETTER_AUTH_SECRET: bindings.secret(),
			// Why: Google OAuth credentials belong on the Worker, not in a visitor's browser form.
			// Kyun: Google OAuth credentials Worker par honi chahiye, visitor ke browser form mein nahi.
			// Does: Supplies Better Auth with the server-side Google client ID and secret.
			// Kya karta hai: Better Auth ko server-side Google client ID aur secret deta hai.
			// If removed: Google sign-in cannot safely start or verify its callback.
			// Agar hata dein: Google sign-in safe tareeqe se start ya callback verify nahi kar sakega.
			GOOGLE_CLIENT_ID: bindings.secret(),
			GOOGLE_CLIENT_SECRET: bindings.secret(),
			SSO_ENCRYPTION_KEYRING: bindings.secret(),
			ORDER_INTEGRITY_KEYRING: bindings.secret(),
			AUTH_DB: bindings.d1({
				name: productionAuthDatabase.name,
				id: productionAuthDatabase.id,
			}),
			SETTINGS_KV: bindings.kv({ id: process.env.STEP17_SETTINGS_KV_ID?.trim() || "00000000000000000000000000000000" }),
			USER_STATE: bindings.durableObject({ worker: "learn-mcp-step-17", exportName: "UserState" }),
			COMPANY_EVENTS: bindings.durableObject({ worker: "learn-mcp-step-17", exportName: "CompanyEvents" }),
			// Why: MCP tools need a named binding to start and inspect report instances.
			// Kyun: MCP tools ko report instances start aur inspect karne ke liye named binding chahiye.
			// Does: Connects this Worker to its exported SalesReportWorkflow class.
			// Kya karta hai: Is Worker ko apni exported SalesReportWorkflow class se jorta hai.
			// If removed: The report tools have no Workflow handle to create or check a run.
			// Agar hata dein: Report tools ke paas run create ya check karne ka Workflow handle nahi hoga.
			SALES_REPORT_WORKFLOW: bindings.workflow({
				name: "learn-mcp-step-17-sales-report",
				worker: "learn-mcp-step-17",
				exportName: "SalesReportWorkflow",
			}),
			ORDER_IMPORT_QUEUE: bindings.queue({ name: "learn-mcp-step-17-order-imports" }),
			EVENT_PUBLISH_QUEUE: bindings.queue({ name: "learn-mcp-step-17-event-publish" }),
			EVENT_WEBHOOK_RETRY_QUEUE: bindings.queue({ name: "learn-mcp-step-17-event-webhook-retry" }),
			DATABASE_MODE: bindings.text(mode === "development" || mode === "test" ? "development" : "production"),
			AI: bindings.ai(),
			EMBEDDING_BACKEND: bindings.text(embedder),
			POLICY_SEARCH_CUTOFF: bindings.text(policyCutoff ?? ""),
			PRODUCT_SEARCH_CUTOFF: bindings.text(productCutoff ?? ""),
			RETRIEVAL_DEMO_ORG_IDS: bindings.text(isLocal ? "" : process.env.STEP17_RETRIEVAL_DEMO_ORG_IDS ?? ""),
			RETRIEVAL_DEMO_POLICY_CUTOFF: bindings.text(process.env.STEP17_RETRIEVAL_DEMO_POLICY_CUTOFF ?? ""),
			RETRIEVAL_DEMO_PRODUCT_CUTOFF: bindings.text(process.env.STEP17_RETRIEVAL_DEMO_PRODUCT_CUTOFF ?? ""),
			HYPERDRIVE: bindings.hyperdrive({
				id: process.env.STEP17_HYPERDRIVE_ID?.trim() || "00000000000000000000000000000000",
				...(isLocal && localConnectionString ? { dev: { connectionString: localConnectionString } } : {}),
			}),
			...(enterpriseHyperdriveId || (isLocal && localEnterpriseConnectionString) ? {
				ENTERPRISE_HYPERDRIVE: bindings.hyperdrive({
					id: enterpriseHyperdriveId || "00000000000000000000000000000001",
					...(isLocal && localEnterpriseConnectionString ? { dev: { connectionString: localEnterpriseConnectionString } } : {}),
				}),
			} : {}),
		},
		},
	});
});

