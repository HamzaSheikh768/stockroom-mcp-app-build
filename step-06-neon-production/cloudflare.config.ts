import { bindings, defineConfig } from "cf/config";

export default defineConfig(({ mode }) => {
	const isLocal = mode === "development" || mode === "test";
	const localConnectionString = mode === "test" ? process.env.TEST_DATABASE_URL : process.env.DATABASE_URL;
	if (isLocal && !localConnectionString) {
		throw new Error(`Set ${mode === "test" ? "TEST_DATABASE_URL" : "DATABASE_URL"} for the local Hyperdrive connection.`);
	}
	return ({
		worker: {
		name: "learn-mcp-step-06",
		compatibilityDate: "2026-12-11",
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
				: "https://learn-mcp-step-06.learn-mcp-step-01sheikhhamzaworkersdev.workers.dev/"),
			BETTER_AUTH_SECRET: bindings.secret(),
			AUTH_DB: bindings.d1({
				name: "step-06-auth-db",
				id: "bcaf635f-b30d-4d5b-9f9d-520447ee07c2",
			}),
			...(isLocal ? { DATABASE_URL: bindings.secret() } : {}),
			DATABASE_MODE: bindings.text(mode === "development" || mode === "test" ? "development" : "production"),
			HYPERDRIVE: bindings.hyperdrive({
				id: "e2ce5b1d2031469984130487591790bd",
				...(isLocal && localConnectionString ? { dev: { connectionString: localConnectionString } } : {}),
			}),
		},
		},
	});
});
