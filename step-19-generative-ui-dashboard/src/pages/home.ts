import { authLayout } from "./auth-layout";
import { escapeHtml } from "./html";

export function homePage(request: Request): Response {
  const mcpUrl = escapeHtml(new URL("/mcp", request.url).href);
  return authLayout("MCP server", `
    <h1>Stockroom MCP server</h1>
    <p class="intro">Sign in to find your company ID, or add this endpoint to your MCP client.</p>
    <p><code>${escapeHtml(mcpUrl)}</code></p>
    <p><a href="/sign-in">Sign in or create an account</a></p>
  `);
}

