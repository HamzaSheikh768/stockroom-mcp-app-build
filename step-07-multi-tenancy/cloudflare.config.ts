import { bindings, defineConfig } from "cf/config";
import { productionAuthDatabase } from "./src/sso-provider-config.ts";

export default defineConfig(({ mode }) => {
	const isLocal = mode === "development" || mode === "test";
	const localConnectionString = mode === "test" ? process.env.TEST_DATABASE_URL : process.env.LOCAL_HYPERDRIVE_URL;
	const enterpriseHyperdriveId = process.env.STEP07_ENTERPRISE_HYPERDRIVE_ID?.trim();
	const localEnterpriseConnectionString = process.env.LOCAL_ENTERPRISE_HYPERDRIVE_URL;
	return ({
		worker: {
		name: "learn-mcp-step-07",
		compatibilityDate: "2026-12-12",
		compatibilityFlags: [
			"global_fetch_strictly_public",
		],
		entrypoint: "src/index.ts",
		observability: {
			enabled: true,
		},
		env: {
			BETTER_AUTH_URL: bindings.text(mode === "development" || mode === "test"
				? "http://localhost:5173"
				: "https://learn-mcp-step-07.sheikhhamza.workers.dev/"),
			BETTER_AUTH_SECRET: bindings.secret(),
			SSO_ENCRYPTION_KEYRING: bindings.secret(),
			AUTH_DB: bindings.d1({
				name: productionAuthDatabase.name,
				id: productionAuthDatabase.id,
			}),
			SETTINGS_KV: bindings.kv({ id: "0595117b175b4a74b41adb9d68cec39a" }),
			DATABASE_MODE: bindings.text(mode === "development" || mode === "test" ? "development" : "production"),
			HYPERDRIVE: bindings.hyperdrive({
				id: "d655ac8f16a54e968e5cc3975234d25d",
				...(isLocal && localConnectionString ? { dev: { connectionString: localConnectionString } } : {}),
			}),
			...(enterpriseHyperdriveId ? {
				ENTERPRISE_HYPERDRIVE: bindings.hyperdrive({
					id: enterpriseHyperdriveId,
					...(isLocal && localEnterpriseConnectionString ? { dev: { connectionString: localEnterpriseConnectionString } } : {}),
				}),
			} : {}),
		},
		},
	});
});
