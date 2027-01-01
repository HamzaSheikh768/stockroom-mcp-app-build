import { env } from "cloudflare:workers";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { expect, it } from "vitest";
import { createServer } from "../src/index";
import { toolUiUri } from "../src/tool-ui-config";

it("lists neutral usage without billing tools or payment resources in the listing Worker", async () => {
  expect(env.PUBLIC_LISTING_MODE).toBe("chatgpt");
  const server = createServer({ orgId: "listing-test-company", userId: "listing-test-user", role: "admin",
    tier: "shared", requestId: "listing-test-request" },
  { connectionString: "postgres://unused:unused@localhost:5432/unused", viaHyperdrive: false },
  env.SALES_REPORT_WORKFLOW);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "listing-test-client", version: "1" });
  try {
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    const tools = await client.listTools();
    expect(tools.tools.some((tool) => tool.name === "get_my_usage")).toBe(true);
    expect(tools.tools.some((tool) => tool.name === "get_my_plan" || tool.name === "request_upgrade")).toBe(false);
    const resources = await client.listResources();
    expect(resources.resources.some((resource) => resource.uri === toolUiUri("get_my_usage"))).toBe(true);
    expect(resources.resources.some((resource) => resource.uri === toolUiUri("get_my_plan"))).toBe(false);
    const resource = await client.readResource({ uri: toolUiUri("get_my_usage") });
    const html = resource.contents[0] && "text" in resource.contents[0] ? resource.contents[0].text : "";
    expect(html).toContain("Company usage");
    expect(html).not.toMatch(/View plans|Stripe|Checkout|upgradeUrl|monthlyPriceUsd/);
  } finally {
    await client.close().catch(() => {});
    await server.close().catch(() => {});
  }
});
