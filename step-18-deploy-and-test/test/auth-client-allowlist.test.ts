import { afterEach, expect, it, vi } from "vitest";
import { allowedClientMetadataUrl, fetchAllowedClientMetadata } from "../src/auth-client-allowlist";

afterEach(() => vi.unstubAllGlobals());

it.each([
  "https://chatgpt.com/oauth/client.json",
  "https://claude.ai/oauth/client.json",
  "https://claude.ai/oauth/metadata/client.json",
])("allows an approved client metadata URL: %s", (url) => {
  expect(allowedClientMetadataUrl(url)).toBe(true);
});

it.each([
  "http://chatgpt.com/oauth/client.json",
  "https://chatgpt.com.evil.test/oauth/client.json",
  "https://evil.test/oauth/client.json",
  "https://chatgpt.com/other/client.json",
  "https://user:pass@chatgpt.com/oauth/client.json",
  "https://chatgpt.com:8443/oauth/client.json",
  "https://chatgpt.com/oauth/../private.json",
])("rejects a client metadata URL outside the allowlist: %s", (url) => {
  expect(allowedClientMetadataUrl(url)).toBe(false);
});

it("fetches approved metadata without following redirects", async () => {
  const fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    expect(init?.redirect).toBe("manual");
    expect(new Headers(init?.headers).get("user-agent")).toContain("learn-mcp-step-18");
    expect(init?.signal).toBeDefined();
    return new Response("metadata", { status: 200 });
  });
  vi.stubGlobal("fetch", fetch);

  const response = await fetchAllowedClientMetadata("https://chatgpt.com/oauth/client.json");

  expect(response.status).toBe(200);
  expect(fetch).toHaveBeenCalledOnce();
});

it("does not pass user credentials to a client metadata endpoint", async () => {
  const fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    expect(headers.has("Authorization")).toBe(false);
    expect(headers.has("Cookie")).toBe(false);
    return new Response("metadata");
  });
  vi.stubGlobal("fetch", fetch);
  await fetchAllowedClientMetadata("https://claude.ai/oauth/client.json", {
    headers: { Authorization: "Bearer user-token-sentinel", Cookie: "session=private" },
  });
  expect(fetch).toHaveBeenCalledOnce();
});

it("refuses disallowed URLs before making a network request", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);

  await expect(fetchAllowedClientMetadata("https://evil.test/oauth/client.json")).rejects.toThrow("host not allowed");
  expect(fetch).not.toHaveBeenCalled();
});

it("refuses redirect responses", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://evil.test/" } })));

  await expect(fetchAllowedClientMetadata("https://chatgpt.com/oauth/client.json")).rejects.toThrow("redirects are not followed");
});
