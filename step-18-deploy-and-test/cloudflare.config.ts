import { bindings, defineConfig, exports, triggers } from "cf/config";
import { embeddingBackend } from "./src/embeddings.ts";
import { resolveDeploymentEnvironment } from "./src/deployment-environment.ts";

export default defineConfig(({ mode }) => {
	// Why: A missing or mistyped mode must stop the build instead of silently
	// picking local placeholders or another environment's live resource IDs.
	// Kyun: Missing ya ghalat mode build ko rokna chahiye, chupke se local
	// placeholders ya doosre environment ke live resource IDs na chune.
	// Does: Resolves a fail-closed environment descriptor for the selected mode.
	// Kya karta hai: Selected mode ke liye fail-closed environment descriptor banata hai.
	// If removed: Staging, production and local config could share bindings or secrets.
	// Agar hata dein: Staging, production aur local config bindings ya secrets share kar sakte hain.
	const deployment = resolveDeploymentEnvironment(mode ?? "");
	const isLocal = deployment.mode === "development" || deployment.mode === "test";
	const embedder = embeddingBackend(process.env.STEP18_EMBEDDER ?? (deployment.mode === "test" ? "deterministic" : undefined), isLocal);
	const localConnectionString = deployment.mode === "test" ? process.env.TEST_DATABASE_URL : process.env.LOCAL_HYPERDRIVE_URL;
	const localEnterpriseConnectionString = process.env.LOCAL_ENTERPRISE_HYPERDRIVE_URL;
	// Why: Retrieval cutoffs and demo company IDs are per-deployment settings, so
	// production must not read the staging values from .env.cloudflare.
	// Kyun: Retrieval cutoffs aur demo company IDs per-deployment settings hain,
	// is liye production ko .env.cloudflare ki staging values nahi parhni chahiye.
	// Does: Prefixes production retrieval settings with STEP18_PRODUCTION_.
	// Kya karta hai: Production retrieval settings par STEP18_PRODUCTION_ prefix lagata hai.
	// If removed: A copied staging setting could change production tool behavior.
	// Agar hata dein: Copy ki gayi staging setting production tool behavior badal sakti hai.
	const setting = (name: string) => deployment.mode === "production"
		? process.env[`STEP18_PRODUCTION_${name}`]
		: process.env[`STEP18_${name}`];
	const policyCutoff = deployment.mode === "development"
		? process.env.STEP18_POLICY_PREVIEW_CUTOFF ?? process.env.STEP18_POLICY_SEARCH_CUTOFF
		: setting("POLICY_SEARCH_CUTOFF");
	const productCutoff = deployment.mode === "development"
		? process.env.STEP18_PRODUCT_PREVIEW_CUTOFF ?? process.env.STEP18_PRODUCT_SEARCH_CUTOFF
		: setting("PRODUCT_SEARCH_CUTOFF");
	const queues = deployment.queues;
	const workflow = deployment.workflow;
	const enterpriseHyperdriveId = deployment.enterpriseHyperdriveId;

	return ({
		worker: {
			name: deployment.workerName,
			compatibilityDate: "2026-12-26",
			compatibilityFlags: [
				"global_fetch_strictly_public",
			],
			entrypoint: "src/index.ts",
			// Why: Production was approved to run on its workers.dev origin because
			// the account has no custom-domain zone (plan revision 2026-12-27).
			// Kyun: Production ko uske workers.dev origin par chalane ki approval mili
			// kyunke account mein custom-domain zone nahi (plan revision 2026-12-27).
			// Does: Declares worker.domains only when an environment supplies custom domains.
			// Kya karta hai: Sirf tab worker.domains declare karta hai jab environment custom domains de.
			// If removed: A future approved custom domain would not be attached by cf deploy.
			// Agar hata dein: Mustaqbil ka approved custom domain cf deploy attach nahi karega.
			...(deployment.customDomains.length ? { domains: [...deployment.customDomains] } : {}),
			triggers: [
				triggers.queue({ name: queues.orderImports, maxBatchSize: 2, maxBatchTimeout: 5, maxRetries: 3, deadLetterQueue: queues.orderImportsDlq }),
				triggers.queue({ name: queues.orderImportsDlq, maxBatchSize: 2, maxBatchTimeout: 5 }),
				triggers.queue({ name: queues.eventPublish, maxBatchSize: 10, maxBatchTimeout: 5, maxRetries: 3, deadLetterQueue: queues.eventPublishDlq }),
				triggers.queue({ name: queues.eventPublishDlq, maxBatchSize: 10, maxBatchTimeout: 5 }),
				triggers.queue({ name: queues.eventWebhookRetry, maxBatchSize: 10, maxBatchTimeout: 5, maxRetries: 3, deadLetterQueue: queues.eventWebhookRetryDlq }),
				triggers.queue({ name: queues.eventWebhookRetryDlq, maxBatchSize: 10, maxBatchTimeout: 5 }),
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
				SalesReportWorkflow: exports.workflow({ name: workflow.name }),
			},
			observability: {
				enabled: true,
				redactQueryString: true,
				logs: { enabled: true, headSamplingRate: 1 },
				traces: { enabled: true, headSamplingRate: 1 },
			},
			env: {
				BETTER_AUTH_URL: bindings.text(deployment.origin),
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
					name: deployment.authDatabase.name,
					id: deployment.authDatabase.id,
				}),
				SETTINGS_KV: bindings.kv({ id: deployment.settingsKv.id }),
				USER_STATE: bindings.durableObject({ worker: deployment.workerName, exportName: "UserState" }),
				COMPANY_EVENTS: bindings.durableObject({ worker: deployment.workerName, exportName: "CompanyEvents" }),
				// Why: MCP tools need a named binding to start and inspect report instances.
				// Kyun: MCP tools ko report instances start aur inspect karne ke liye named binding chahiye.
				// Does: Connects this Worker to its exported SalesReportWorkflow class.
				// Kya karta hai: Is Worker ko apni exported SalesReportWorkflow class se jorta hai.
				// If removed: The report tools have no Workflow handle to create or check a run.
				// Agar hata dein: Report tools ke paas run create ya check karne ka Workflow handle nahi hoga.
				SALES_REPORT_WORKFLOW: bindings.workflow({
					name: workflow.name,
					worker: deployment.workerName,
					exportName: workflow.exportName,
				}),
				ORDER_IMPORT_QUEUE: bindings.queue({ name: queues.orderImports }),
				EVENT_PUBLISH_QUEUE: bindings.queue({ name: queues.eventPublish }),
				EVENT_WEBHOOK_RETRY_QUEUE: bindings.queue({ name: queues.eventWebhookRetry }),
				DATABASE_MODE: bindings.text(deployment.databaseMode),
				AI: bindings.ai(),
				EMBEDDING_BACKEND: bindings.text(embedder),
				POLICY_SEARCH_CUTOFF: bindings.text(policyCutoff ?? ""),
				PRODUCT_SEARCH_CUTOFF: bindings.text(productCutoff ?? ""),
				RETRIEVAL_DEMO_ORG_IDS: bindings.text(isLocal ? "" : setting("RETRIEVAL_DEMO_ORG_IDS") ?? ""),
				RETRIEVAL_DEMO_POLICY_CUTOFF: bindings.text(setting("RETRIEVAL_DEMO_POLICY_CUTOFF") ?? ""),
				RETRIEVAL_DEMO_PRODUCT_CUTOFF: bindings.text(setting("RETRIEVAL_DEMO_PRODUCT_CUTOFF") ?? ""),
				HYPERDRIVE: bindings.hyperdrive({
					id: deployment.hyperdrive.id,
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
