import { bindings, defineConfig } from "cf/config";

export default defineConfig({
	worker: {
		name: "learn-mcp-step-04",
		compatibilityDate: "2026-12-09",
		compatibilityFlags: [
			"global_fetch_strictly_public",
		],
		entrypoint: "src/index.ts",
		observability: {
			enabled: true,
		},
		env: {
			BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-04.learn-mcp-step-01sheikhhamzaworkersdev.workers.dev/"),
			BETTER_AUTH_SECRET: bindings.secret(),
			AUTH_DB: bindings.d1({
				name: "stockroom-mcp",
				id: "33fe3657-b518-44c6-bcf1-a07cecc8dc01",
			}),
			NOTES: bindings.kv({
				id: "51930d8ce9e4460e972e13014df27e46",
			}),
		},
	},
});
