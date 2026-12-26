import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { getAuth } from "../../src/auth";
import { applySsoMigrations } from "../sso/apply-migrations";
import { fetchWorker } from "../worker-fetch";
import { issueTestMcpToken } from "./oauth-client-fixture";

type Draft = { customerId: string; items: { productId: string; quantity: number }[] };

const endpoint = new URL("/mcp", env.BETTER_AUTH_URL);
const protocolVersion = "2026-07-28";

async function callTool<T>(token: string, name: string, args: Record<string, unknown> = {}): Promise<T> {
  const id = crypto.randomUUID();
  const response = await fetchWorker(new Request(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": protocolVersion,
      "Mcp-Method": "tools/call",
      "Mcp-Name": name,
      Host: endpoint.host,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: {
      name, arguments: args, _meta: {
        "io.modelcontextprotocol/protocolVersion": protocolVersion,
        "io.modelcontextprotocol/clientCapabilities": {},
      },
    } }),
  }));
  expect(response.status).toBe(200);
  const reply = await response.json() as {
    id: string; error?: unknown; result?: { resultType: string; isError?: boolean; structuredContent?: T };
  };
  expect(reply.id).toBe(id);
  expect(reply.error).toBeUndefined();
  expect(reply.result?.resultType).toBe("complete");
  expect(reply.result?.isError).not.toBe(true);
  if (reply.result?.structuredContent === undefined) throw new Error(`Missing structured result for ${name}.`);
  return reply.result.structuredContent;
}

it("keeps two members' drafts private through OAuth and the Worker MCP endpoint", async () => {
  await applySsoMigrations(env.AUTH_DB);
  const auth = await getAuth();
  const orgId = `draft-test-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  await env.AUTH_DB.prepare("INSERT INTO organization (id, name, slug, createdAt) VALUES (?1, ?2, ?1, ?3)")
    .bind(orgId, "Draft isolation test company", now).run();

  async function makeMember(name: string) {
    const signedUp = await auth.handler(new Request(`${endpoint.origin}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { Origin: endpoint.origin, "Content-Type": "application/json" },
      body: JSON.stringify({ name, email: `${crypto.randomUUID()}@example.test`, password: "Synthetic password 6789" }),
    }));
    expect(signedUp.status).toBe(200);
    const { user } = await signedUp.json() as { user: { id: string } };
    const cookie = signedUp.headers.getSetCookie().map((entry) => entry.split(";", 1)[0]).join("; ");
    expect(cookie).toBeTruthy();
    await env.AUTH_DB.prepare("INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?1, ?2, ?3, 'member', ?4)")
      .bind(crypto.randomUUID(), orgId, user.id, now).run();
    const token = await issueTestMcpToken(auth, env.AUTH_DB, endpoint.origin, cookie, orgId, "openid stockroom.read stockroom.write");
    return { id: user.id, token };
  }

  const first = await makeMember("Draft member A");
  const second = await makeMember("Draft member B");
  expect(first.id).not.toBe(second.id);
  expect(first.token === second.token).toBe(false);

  const firstInput = { customerId: "draft-a-customer", productId: "draft-a-product", quantity: 2 };
  const secondInput = { customerId: "draft-b-customer", productId: "draft-b-product", quantity: 3 };
  await callTool<Draft>(first.token, "add_to_draft", firstInput);
  await expect(callTool(second.token, "view_draft")).resolves.toEqual({ draft: null });
  await callTool<Draft>(second.token, "add_to_draft", secondInput);

  const firstView = await callTool<{ draft: Draft }>(first.token, "view_draft");
  const secondView = await callTool<{ draft: Draft }>(second.token, "view_draft");
  expect(firstView.draft).toMatchObject({ customerId: firstInput.customerId, items: [{ productId: firstInput.productId, quantity: 2 }] });
  expect(secondView.draft).toMatchObject({ customerId: secondInput.customerId, items: [{ productId: secondInput.productId, quantity: 3 }] });
  expect(JSON.stringify(firstView)).not.toContain("draft-b-");
  expect(JSON.stringify(secondView)).not.toContain("draft-a-");
}, 60_000);
