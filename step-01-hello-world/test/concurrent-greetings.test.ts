import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

it("keeps 20 concurrent greeting responses paired with their requests", async () => {
  const names = Array.from({ length: 20 }, (_, index) => `Customer-${index + 1}`);

  const responses = await Promise.all(names.map(async (name, index) => {
    const request = new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Host: "localhost",
        "MCP-Protocol-Version": "2026-07-28",
        "Mcp-Method": "tools/call",
        "Mcp-Name": "greet",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: index + 1,
        method: "tools/call",
        params: {
          name: "greet",
          arguments: { name },
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
    });
    const response = await exports.default.fetch(request);
    expect(response.status, await response.clone().text()).toBe(200);
    return response.json() as Promise<{
      id: number;
      result: {
        isError?: boolean;
        content: Array<{ type: string; text: string }>;
        structuredContent: { greeting: string };
      };
    }>;
  }));

  responses.forEach((response, index) => {
    const greeting = `Hello, ${names[index]}! It's lovely to meet you.`;
    expect(response.id).toBe(index + 1);
    expect(response.result.isError).not.toBe(true);
    expect(response.result.structuredContent.greeting).toBe(greeting);
    expect(response.result.content).toContainEqual({ type: "text", text: greeting });
  });
});
