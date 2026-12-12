import { env } from "cloudflare:workers";
import { AsyncLocalStorage } from "node:async_hooks";
import { requireMcpAuth } from "@better-auth/mcp";
import type { JWTPayload } from "jose";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { auth } from "./auth";
import { consentPage } from "./pages/consent";
import { homePage } from "./pages/home";
import { notFoundPage } from "./pages/not-found";
import { selectCompanyPage } from "./pages/select-company";
import { signInPage } from "./pages/sign-in";
import { registerSalesTools } from "./sales";
import { z } from "zod";

export type RequestPrincipal = {
  userId: string;
  orgId: string;
  role: "member" | "admin";
};

async function resolvePrincipal(claims: JWTPayload): Promise<RequestPrincipal | null> {
  const userId = typeof claims.sub === "string" ? claims.sub : null;
  const orgClaim = claims.orgId ?? claims.organizationId;
  const orgId = typeof orgClaim === "string" ? orgClaim : null;
  if (!userId || !orgId) return null;

  const membership = await env.AUTH_DB.prepare(
    "SELECT role FROM member WHERE userId = ?1 AND organizationId = ?2 LIMIT 1",
  ).bind(userId, orgId).first<{ role: string }>();
  if (!membership || (membership.role !== "member" && membership.role !== "admin")) return null;
  return { userId, orgId, role: membership.role };
}

const mcpBrowserOrigins = new Set(["https://claude.ai", "https://chatgpt.com"]);
const companyMembersOutput = z.object({
  members: z.array(z.object({
    userId: z.string(),
    name: z.string(),
    email: z.string().email(),
    role: z.enum(["member", "admin"]),
  })),
});
const companyContextOutput = z.object({
  companyName: z.string(),
  role: z.enum(["member", "admin"]),
});

function allowedMcpOrigin(request: Request): string | null {
  const origin = request.headers.get("Origin");
  return origin && mcpBrowserOrigins.has(origin) ? origin : null;
}

function withMcpCors(response: Response, request: Request): Response {
  const origin = allowedMcpOrigin(request);
  if (!origin) return response;

  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Method, Mcp-Name");
  headers.set("Access-Control-Expose-Headers", "WWW-Authenticate");
  headers.set("Access-Control-Max-Age", "86400");
  const vary = new Set((headers.get("Vary") ?? "").split(",").map((value) => value.trim()).filter(Boolean));
  vary.add("Origin");
  headers.set("Vary", [...vary].join(", "));

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function createServer(principal: RequestPrincipal, requestId: string): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-06", version: "0.1.0" });
  const databaseUrl = env.DATABASE_MODE === "production" ? env.HYPERDRIVE.connectionString : env.DATABASE_URL;
  if (!databaseUrl) throw new Error("The local database connection is not configured.");
  registerSalesTools(server, principal.orgId, databaseUrl, requestId, env.DATABASE_MODE === "production");

  server.registerTool("list_company_members", {
    title: "List company members",
    description: "List the members of the company selected for this connection. Available to company admins only.",
    inputSchema: z.object({}),
    outputSchema: companyMembersOutput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async () => {
    if (principal.role !== "admin") {
      return {
        isError: true,
        content: [{ type: "text", text: "403 Forbidden: list_company_members requires the admin role." }],
      };
    }

    const result = await env.AUTH_DB.prepare(
      "SELECT member.userId AS userId, user.name AS name, user.email AS email, member.role AS role FROM member INNER JOIN user ON user.id = member.userId WHERE member.organizationId = ?1 ORDER BY member.createdAt ASC",
    ).bind(principal.orgId).all<{ userId: string; name: string; email: string; role: "member" | "admin" }>();
    const output = companyMembersOutput.parse({ members: result.results });
    return {
      content: [{ type: "text", text: `Found ${output.members.length} company member${output.members.length === 1 ? "" : "s"}.` }],
      structuredContent: output,
    };
  });

  server.registerTool("get_my_company", {
    title: "Get my selected company",
    description: "Show the company selected for this connection and your current role in it.",
    inputSchema: z.object({}),
    outputSchema: companyContextOutput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async () => {
    const company = await env.AUTH_DB.prepare(
      "SELECT name FROM organization WHERE id = ?1 LIMIT 1",
    ).bind(principal.orgId).first<{ name: string }>();
    if (!company) {
      return {
        isError: true,
        content: [{ type: "text", text: "The selected company could not be found." }],
      };
    }

    const output = companyContextOutput.parse({ companyName: company.name, role: principal.role });
    return {
      content: [{ type: "text", text: `Selected company: ${output.companyName}\nYour role: ${output.role}` }],
      structuredContent: output,
    };
  });

  return server;
}

// Each authenticated request gets its own principal even when calls overlap on one Worker.
const mcpRequest = new AsyncLocalStorage<{ principal: RequestPrincipal; requestId: string }>();
const mcpHandler = createMcpHandler(() => {
  const context = mcpRequest.getStore();
  if (!context) throw new Error("Authenticated MCP request context required.");
  return createServer(context.principal, context.requestId);
}, {
  route: "/mcp",
  legacy: "reject",
  corsOptions: false,
  allowedOriginHostnames: [
    ...[...mcpBrowserOrigins].map((origin) => new URL(origin).hostname),
    new URL(env.BETTER_AUTH_URL).hostname,
    "localhost", "127.0.0.1", "[::1]",
  ],
});

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/") return homePage(request);
    if (url.pathname === "/sign-in" || url.pathname === "/consent") {
      if (request.method !== "GET") return new Response("Method not allowed.", { status: 405, headers: { Allow: "GET" } });
      return url.pathname === "/sign-in" ? signInPage(request) : consentPage(request);
    }
    if (url.pathname === "/select-company") return selectCompanyPage(request);
    if (url.pathname === "/api/auth" || url.pathname.startsWith("/api/auth/") || url.pathname.startsWith("/.well-known/")) {
      return auth.handler(request);
    }
    if (url.pathname !== "/mcp") return notFoundPage();

    if (request.method === "OPTIONS") {
      const origin = allowedMcpOrigin(request);
      if (!origin) return new Response(null, { status: 403 });
      return withMcpCors(new Response(null, { status: 204 }), request);
    }

    const protectedHandler = requireMcpAuth(auth, async (authenticatedRequest, claims) => {
      const principal = await resolvePrincipal(claims);
      if (!principal) {
        return Response.json({ error: "A valid token with an active company membership is required." }, { status: 403 });
      }
      return mcpRequest.run({ principal, requestId: crypto.randomUUID() }, () => mcpHandler.fetch(authenticatedRequest));
    }, { resource: new URL("/mcp", env.BETTER_AUTH_URL).href });

    return withMcpCors(await protectedHandler(request), request);
  },
} satisfies ExportedHandler<Env>;
