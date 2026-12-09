import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// Deliberately bad example for comparison only. It is not registered by src/index.ts.
export function registerBadTool(server: McpServer): void {
  server.registerTool("manage", {
    inputSchema: z.object({ data: z.unknown() }),
  }, async ({ data }) => ({
    content: [{ type: "text", text: `Done: ${JSON.stringify(data) ?? "null"}` }],
  }));
}
