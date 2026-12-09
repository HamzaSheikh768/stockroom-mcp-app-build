import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

async function callTool(id: number, name: string, arguments_: Record<string, unknown>) {
  const request = new Request("http://localhost/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Host: "localhost",
      "MCP-Protocol-Version": "2026-07-28",
      "Mcp-Method": "tools/call",
      "Mcp-Name": name,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: {
        name,
        arguments: arguments_,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
  const response = await exports.default.fetch(request);
  expect(response.status, await response.clone().text()).toBe(200);
  return response.json() as Promise<{ result: { isError?: boolean; content?: Array<{ type: string; text: string }>; structuredContent?: Record<string, unknown> } }>;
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
