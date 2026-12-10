import { escapeHtml, htmlResponse } from "./html";

export function homePage(request: Request): Response {
  const mcpUrl = escapeHtml(new URL("/mcp", request.url).href);
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Stockroom MCP</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:48rem;margin:4rem auto;padding:0 1.25rem;color:#18212b}code{background:#f1f4f7;padding:.2rem .4rem;border-radius:.25rem}</style></head><body><main><h1>Stockroom MCP server</h1><p>The server is online. Add this remote MCP endpoint to your MCP client:</p><p><code>${mcpUrl}</code></p><p>OAuth sign-in and company selection happen when your client connects.</p></main></body></html>`;
  return htmlResponse(body);
}
