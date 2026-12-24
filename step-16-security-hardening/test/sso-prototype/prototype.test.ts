import { expect, it } from "vitest";
import { env } from "cloudflare:workers";

it("runs the injected TypeScript bundle as a local auxiliary Worker", async () => {
  const response = await env.PROTOTYPE.fetch("https://prototype.local/health");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ source: "typescript-worker-bundle", path: "/health" });
});
