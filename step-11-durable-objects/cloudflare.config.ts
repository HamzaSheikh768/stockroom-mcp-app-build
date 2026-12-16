import { bindings, defineConfig, exports } from "cf/config";
import { productionAuthDatabase } from "./src/sso-provider-config.ts";
import { embeddingBackend } from "./src/embeddings.ts";

export default defineConfig(({ mode }) => {
	const isLocal = mode === "development" || mode === "test";
	const embedder = embeddingBackend(process.env.STEP11_EMBEDDER ?? (mode === "test" ? "deterministic" : undefined), isLocal);
	const localConnectionString = mode === "test" ? process.env.TEST_DATABASE_URL : process.env.LOCAL_HYPERDRIVE_URL;
	const enterpriseHyperdriveId = process.env.STEP11_ENTERPRISE_HYPERDRIVE_ID?.trim();
	const localEnterpriseConnectionString = process.env.LOCAL_ENTERPRISE_HYPERDRIVE_URL;
	const policyCutoff = mode === "development"
		? process.env.STEP11_POLICY_PREVIEW_CUTOFF ?? process.env.STEP11_POLICY_SEARCH_CUTOFF
		: process.env.STEP11_POLICY_SEARCH_CUTOFF;
	const productCutoff = mode === "development"
		? process.env.STEP11_PRODUCT_PREVIEW_CUTOFF ?? process.env.STEP11_PRODUCT_SEARCH_CUTOFF
		: process.env.STEP11_PRODUCT_SEARCH_CUTOFF;
	return ({
		worker: {
		name: "learn-mcp-step-11",
		compatibilityDate: "2026-12-16",
		compatibilityFlags: [
			"global_fetch_strictly_public",
		],
		entrypoint: "src/index.ts",
			exports: {
				UserState: exports.durableObject({ storage: "sqlite" }),
			},
		observability: {
			enabled: true,
		},
		env: {
			BETTER_AUTH_URL: bindings.text(mode === "development" || mode === "test"
				? "http://localhost:5173"
				: process.env.STEP11_WORKER_URL?.trim() || "https://learn-mcp-step-11.example.invalid/"),
			BETTER_AUTH_SECRET: bindings.secret(),
			SSO_ENCRYPTION_KEYRING: bindings.secret(),
			ORDER_INTEGRITY_KEYRING: bindings.secret(),
			AUTH_DB: bindings.d1({
				name: productionAuthDatabase.name,
				id: productionAuthDatabase.id,
			}),
			SETTINGS_KV: bindings.kv({ id: process.env.STEP11_SETTINGS_KV_ID?.trim() || "00000000000000000000000000000000" }),
			USER_STATE: bindings.durableObject({ worker: "learn-mcp-step-11", exportName: "UserState" }),
			DATABASE_MODE: bindings.text(mode === "development" || mode === "test" ? "development" : "production"),
			AI: bindings.ai(),
			EMBEDDING_BACKEND: bindings.text(embedder),
			POLICY_SEARCH_CUTOFF: bindings.text(policyCutoff ?? ""),
			PRODUCT_SEARCH_CUTOFF: bindings.text(productCutoff ?? ""),
			RETRIEVAL_DEMO_ORG_IDS: bindings.text(isLocal ? "" : process.env.STEP11_RETRIEVAL_DEMO_ORG_IDS ?? ""),
			RETRIEVAL_DEMO_POLICY_CUTOFF: bindings.text(process.env.STEP11_RETRIEVAL_DEMO_POLICY_CUTOFF ?? ""),
			RETRIEVAL_DEMO_PRODUCT_CUTOFF: bindings.text(process.env.STEP11_RETRIEVAL_DEMO_PRODUCT_CUTOFF ?? ""),
			HYPERDRIVE: bindings.hyperdrive({
				id: process.env.STEP11_HYPERDRIVE_ID?.trim() || "00000000000000000000000000000000",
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

