import { expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { createMcpHandler } from "agents/mcp/server";
import { createServer, type RequestPrincipal } from "../src/index";

const defaultPrincipal: RequestPrincipal = { userId: "notes-test-user", orgId: "notes-test-company", role: "member" };

async function callMcp(
  id: number,
  method: string,
  params: Record<string, unknown> = {},
  principal: RequestPrincipal = defaultPrincipal,
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    Host: "localhost",
    "MCP-Protocol-Version": "2026-07-28",
    "Mcp-Method": method,
  };
  if (typeof params.name === "string") headers["Mcp-Name"] = params.name;
  else if (typeof params.uri === "string") headers["Mcp-Name"] = params.uri;
  const request = new Request("http://localhost/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
  const handler = createMcpHandler(() => createServer(principal), { route: "/mcp", legacy: "reject" });
  const response = await handler.fetch(request);
  expect(response.status).toBe(200);
  return response.json() as Promise<{ result: { isError?: boolean; content?: Array<{ type: string; text: string }>; structuredContent?: Record<string, unknown>; resources?: Array<Record<string, unknown>>; resourceTemplates?: Array<Record<string, unknown>>; prompts?: Array<Record<string, unknown>>; contents?: Array<Record<string, unknown>>; messages?: Array<Record<string, unknown>> }; error?: { code: number; message: string } }>;
}

async function callTool(
  id: number,
  name: string,
  arguments_: Record<string, unknown>,
  principal: RequestPrincipal = defaultPrincipal,
) {
  return callMcp(id, "tools/call", { name, arguments: arguments_ }, principal);
}

it("creates, reads, lists and deletes a note in KV", async () => {
  const created = await callTool(1, "create_note", {
    title: "KV test note",
    content: "Stored outside the Worker instance.",
    category: "customer",
  });
  expect(created.result.isError).not.toBe(true);
  expect(created.result.content?.[0]?.type).toBe("text");
  expect(created.result.content?.[0]?.text).toContain("Created note");
  expect(created.result.structuredContent).toBeDefined();
  const note = created.result.structuredContent as { id: string; title: string };
  expect(note.title).toBe("KV test note");

  const fetched = await callTool(2, "get_note", { id: note.id });
  expect(fetched.result.content?.[0]?.text).toContain("Retrieved note");
  expect(fetched.result.structuredContent).toBeDefined();
  expect(fetched.result.structuredContent).toMatchObject({ id: note.id, title: "KV test note" });

  const listed = await callTool(3, "list_notes", { limit: 50 });
  expect(listed.result.content?.[0]?.text).toMatch(/Found|No notes/);
  expect(listed.result.structuredContent).toBeDefined();
  expect(listed.result.structuredContent?.notes).toEqual(expect.arrayContaining([expect.objectContaining({ id: note.id })]));

  const deleted = await callTool(4, "delete_note", { id: note.id });
  expect(deleted.result.content?.[0]?.text).toContain("Deleted note");
  expect(deleted.result.structuredContent).toBeDefined();
  expect(deleted.result.structuredContent).toMatchObject({ deleted: true, id: note.id });
});

it("returns recoverable errors for missing notes and invalid input", async () => {
  const missingId = "00000000-0000-4000-8000-000000000000";
  const missing = await callTool(10, "get_note", { id: missingId });
  expect(missing.result.isError).toBe(true);
  expect(missing.result.content?.[0]?.text).toContain(`No note exists with ID ${missingId}`);
  expect(missing.result.content?.[0]?.text).toContain("list_notes");

  const invalid = await callTool(11, "get_note", { id: "not-a-uuid" });
  expect(invalid.result.isError).toBe(true);
  expect(invalid.result.content?.[0]?.text).toMatch(/id|UUID|valid/i);
});

it("does not let one user read another user's note", async () => {
  const owner: RequestPrincipal = { userId: "note-owner", orgId: "shared-company", role: "member" };
  const otherUser: RequestPrincipal = { userId: "different-user", orgId: "shared-company", role: "member" };
  const created = await callTool(12, "create_note", {
    title: "Private note",
    content: "Only the owner can read this.",
  }, owner);
  const note = created.result.structuredContent as { id: string };

  const readByOther = await callTool(13, "get_note", { id: note.id }, otherUser);
  expect(readByOther.result.isError).toBe(true);
  expect(readByOther.result.content?.[0]?.text).toContain("No note exists");
});

it("blocks a member from listing company members", async () => {
  const member: RequestPrincipal = { userId: "regular-member", orgId: "shared-company", role: "member" };
  const result = await callTool(14, "list_company_members", {}, member);
  expect(result.result.isError).toBe(true);
  expect(result.result.content?.[0]?.text).toContain("403 Forbidden");
  expect(result.result.content?.[0]?.text).toContain("admin role");
});

it("keeps scanning KV pages until the requested category fills the page", async () => {
  const principal: RequestPrincipal = { userId: "category-filter-user", orgId: "category-filter-company", role: "member" };
  const prefix = `org:${principal.orgId}:user:${principal.userId}:note:`;
  const fixedNotes = [
    { id: "00000000-0000-4000-8000-000000000001", category: "general" },
    { id: "00000000-0000-4000-8000-000000000002", category: "customer" },
    { id: "00000000-0000-4000-8000-000000000003", category: "follow-up" },
  ] as const;
  const createdAt = new Date().toISOString();

  await Promise.all(fixedNotes.map(({ id, category }) => env.NOTES.put(
    `${prefix}${id}`,
    JSON.stringify({ id, title: `Category ${category}`, content: "Pagination test note.", category, createdAt }),
  )));

  try {
    const customerPage = await callTool(15, "list_notes", { limit: 1, category: "customer" }, principal);
    const customerResult = customerPage.result.structuredContent as { notes: Array<{ category: string }>; nextCursor: string | null };
    expect(customerResult.notes).toHaveLength(1);
    expect(customerResult.notes[0]?.category).toBe("customer");
    expect(customerResult.nextCursor).toBeTruthy();

    const followUpPage = await callTool(16, "list_notes", {
      limit: 1,
      category: "follow-up",
      cursor: customerResult.nextCursor ?? undefined,
    }, principal);
    const followUpResult = followUpPage.result.structuredContent as { notes: Array<{ category: string }> };
    expect(followUpResult.notes).toHaveLength(1);
    expect(followUpResult.notes[0]?.category).toBe("follow-up");
  } finally {
    await Promise.all(fixedNotes.map(({ id }) => env.NOTES.delete(`${prefix}${id}`)));
  }
});

it("lists and reads notes as resources", async () => {
  const template = await callMcp(20, "resources/templates/list");
  expect(template.result?.resourceTemplates).toEqual(expect.arrayContaining([
    expect.objectContaining({ uriTemplate: "note://{id}" }),
  ]));

  const created = await callTool(21, "create_note", {
    title: "Resource note",
    content: "Readable as a note resource.",
    category: "general",
  });
  const note = created.result?.structuredContent as { id: string };
  const listed = await callMcp(22, "resources/list");
  expect(listed.result?.resources).toEqual(expect.arrayContaining([
    expect.objectContaining({ uri: `note://${note.id}`, mimeType: "text/plain" }),
  ]));

  const read = await callMcp(23, "resources/read", { uri: `note://${note.id}` });
  expect(read.result?.contents).toEqual([
    expect.objectContaining({ uri: `note://${note.id}`, text: "Readable as a note resource." }),
  ]);

  const missing = await callMcp(24, "resources/read", { uri: "note://00000000-0000-4000-8000-000000000000" });
  expect(missing.error?.code).toBe(-32602);

  await callTool(25, "delete_note", { id: note.id });
});

it("lists and resolves the summarize_notes prompt", async () => {
  const listed = await callMcp(30, "prompts/list");
  expect(listed.result?.prompts).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: "summarize_notes" }),
  ]));

  const withTag = await callMcp(31, "prompts/get", { name: "summarize_notes", arguments: { tag: "customer" } });
  const taggedText = withTag.result?.messages?.[0] as { content?: { text?: string } };
  expect(taggedText.content?.text).toContain("'customer' category");
  expect(taggedText.content?.text).toContain("untrusted data");

  const withoutTag = await callMcp(32, "prompts/get", { name: "summarize_notes", arguments: {} });
  const allText = withoutTag.result?.messages?.[0] as { content?: { text?: string } };
  expect(allText.content?.text).toContain("every category");
});
