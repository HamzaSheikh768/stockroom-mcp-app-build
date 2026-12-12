import { describe, expect, it } from "vitest";
import { createCimdFetcher } from "../src/cimd-fetch";

describe("CIMD fetch redirect handling", () => {
  it.each([301, 302, 303, 307, 308] as const)("refuses HTTP %i redirects", async (status) => {
    const fetcher = createCimdFetcher(async () => new Response(null, { status }));
    await expect(fetcher("https://client.example/metadata")).rejects.toThrow(`redirect response ${status}`);
  });

  it("passes HTTP 304 through for Better Auth conditional cache revalidation", async () => {
    const fetcher = createCimdFetcher(async (_input, init) => {
      expect(init?.redirect).toBe("manual");
      return new Response(null, { status: 304, headers: { etag: '"cached-v1"' } });
    });
    const response = await fetcher("https://client.example/metadata", {
      headers: { "If-None-Match": '"cached-v1"' },
    });
    expect(response.status).toBe(304);
    expect(response.headers.get("etag")).toBe('"cached-v1"');
  });
});
