import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

function createServer(): McpServer {
  // Each request owns its server and tool registrations.
  const server = new McpServer({ name: "learn-mcp-step-01", version: "0.1.0" });
  const greetingOutput = z.object({ greeting: z.string() });
  server.registerTool("greet", {
    title: "Friendly greeting",
    description: "Return a friendly greeting addressed to the supplied name. Use this to greet someone, not to look up the current time.",
    inputSchema: z.object({
      name: z.string().trim().min(1).max(100).describe("Name of the person to greet; 1–100 characters, excluding surrounding whitespace."),
    }),
    outputSchema: greetingOutput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ name }) => {
    const result = greetingOutput.parse({ greeting: `Hello, ${name}! It's lovely to meet you.` });
    return { content: [{ type: "text", text: result.greeting }], structuredContent: result };
  });

  const timeOutput = z.object({
    timezone: z.string(),
    utc: z.string(),
    localTime: z.string(),
  });
  server.registerTool("get_time", {
    title: "Current time",
    description: "Return the current date and time in an IANA timezone, together with the same instant in UTC. Defaults to UTC when timezone is omitted.",
    inputSchema: z.object({
      timezone: z.string().trim().min(1).max(100).optional().describe("IANA timezone such as Asia/Karachi or America/New_York. Omit for UTC."),
    }),
    outputSchema: timeOutput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async ({ timezone = "UTC" }) => {
    let formatter: Intl.DateTimeFormat;
    try {
      // Intl validates timezone identifiers against the runtime's timezone database.
      if (/^[+-]/.test(timezone)) throw new RangeError("Expected an IANA timezone");
      formatter = new Intl.DateTimeFormat("en-GB", {
        timeZone: timezone, dateStyle: "full", timeStyle: "long", hourCycle: "h23",
      });
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      return {
        isError: true,
        content: [{ type: "text", text: "Invalid timezone. Use an IANA timezone such as Asia/Karachi or America/New_York, or omit timezone for UTC." }],
      };
    }
    const now = new Date();
    const result = timeOutput.parse({
      timezone: formatter.resolvedOptions().timeZone,
      utc: now.toISOString(),
      localTime: formatter.format(now),
    });
    return {
      content: [{ type: "text", text: `Current time in ${result.timezone}: ${result.localTime}. UTC: ${result.utc}.` }],
      structuredContent: result,
    };
  });
  return server;
}

const handler = createMcpHandler(createServer, { route: "/mcp" });

export default {
  fetch(request, env, ctx) {
    return handler(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
