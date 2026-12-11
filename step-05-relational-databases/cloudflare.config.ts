import { bindings, defineConfig } from "cf/config";

export default defineConfig(({ mode }) => ({
	worker: {
		name: "learn-mcp-step-05",
		compatibilityDate: "2026-12-10",
		compatibilityFlags: [
			"nodejs_compat",
			"global_fetch_strictly_public",
		],
		entrypoint: "src/index.ts",
		observability: {
			enabled: true,
		},
		env: {
			BETTER_AUTH_URL: bindings.text(mode === "development" || mode === "test"
				? "http://localhost:5173"
				: "https://learn-mcp-step-05.learn-mcp-step-01sheikhhamzaworkersdev.workers.dev/"),
			BETTER_AUTH_SECRET: bindings.secret(),
			AUTH_DB: bindings.d1({
				name: "learn-mcp-step-05-auth",
				id: "27d6b91e-31f6-4d28-ac42-901da0478728",
			}),
			DATABASE_URL: bindings.secret(),
		},
	},
}));
