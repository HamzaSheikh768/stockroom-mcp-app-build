import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/sso-prototype/prototype.test.ts"],
    globalSetup: ["test/sso-prototype/setup.ts"],
    provide: { prototypeWorkerPath: "" },
    testTimeout: 30_000,
  },
  plugins: [cloudflareTest(({ inject }) => {
    const scriptPath = inject("prototypeWorkerPath");
    if (!scriptPath) throw new Error("Global setup did not provide the prototype bundle path");
    return {
      remoteBindings: false,
      miniflare: {
        serviceBindings: { PROTOTYPE: "prototype-aux" },
        workers: [{ name: "prototype-aux", modules: true, scriptPath }],
      },
    };
  })],
});
