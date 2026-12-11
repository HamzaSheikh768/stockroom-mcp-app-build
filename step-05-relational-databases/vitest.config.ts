import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { testTimeout: 30_000 },
  plugins: [cloudflareTest({ config: true, miniflare: { bindings: { DATABASE_URL: "disabled-in-auth-tests" } } })],
});
