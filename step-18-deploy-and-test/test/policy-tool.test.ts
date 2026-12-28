import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { beforeEach, expect, test, vi } from "vitest";
import { selectEmbedder } from "../src/embeddings.ts";
import { policyApprovalArgsHash, policyApprovalCodec, registerPolicyWriteTool } from "../src/policy-tool.ts";
import { policyRevision, PolicyRevisionConflict, writePolicy } from "../src/policy-storage.ts";
import type { TenantContext } from "../src/tenant.ts";

vi.mock("../src/policy-storage.ts", async (original) => ({
  ...await original<typeof import("../src/policy-storage.ts")>(),
  policyRevision: vi.fn(),
  writePolicy: vi.fn(),
}));

const admin: TenantContext = { orgId: "org-a", userId: "admin-a", role: "admin", tier: "shared", requestId: "unit" };
const draft = { documentId: "returns", title: "Returns", content: "1. Get a receipt.\n   Keep the original.\n2. Allow 30 days.", audience: "all_members" };
const embed = vi.fn(selectEmbedder("deterministic", true, async () => { throw Error("Remote Workers AI call."); }).embed);
const isCurrentAdmin = vi.fn(async () => true);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(policyRevision).mockResolvedValue(1);
  vi.mocked(writePolicy).mockResolvedValue(2);
  isCurrentAdmin.mockResolvedValue(true);
});

type Reply = {
  error?: unknown;
  result?: {
    resultType?: string;
    requestState?: string;
    isError?: boolean;
    _meta?: { reviewedPolicy?: typeof draft };
    structuredContent?: Record<string, unknown>;
  };
};

async function call(args: Record<string, unknown>, tenant = admin, options: {
  form?: boolean; requestState?: string; inputResponses?: Record<string, unknown>;
} = {}) {
  const approval = policyApprovalCodec("unit-test-only-policy-secret-at-least-32-bytes", tenant, policyApprovalArgsHash(args))!;
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: "test-policy", version: "1.0.0" }, { requestState: { verify: approval.verify } });
    registerPolicyWriteTool(server, tenant,
      { orgId: tenant.orgId, connectionString: "postgres://never-connect@localhost/unused", onError: () => {} },
      { id: "test-model", embed }, approval, isCurrentAdmin);
    return server;
  });
  const response = await handler.fetch(new Request("https://example.test/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/call", "Mcp-Name": "add_policy_document" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: {
      name: "add_policy_document", arguments: args, requestState: options.requestState, inputResponses: options.inputResponses,
      _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientCapabilities": options.form ? { elicitation: { form: {} } } : {} },
    } }),
  }));
  return await response.json() as Reply;
}

test("rejects members and oversized documents before database or AI work", async () => {
  const member = await call(draft, { ...admin, role: "member" });
  const oversized = await call({ ...draft, content: "x".repeat(20_001) });
  expect(member.result?.structuredContent?.code).toBe("admin_required");
  // The input schema now rejects oversized content before the tool callback runs.
  expect(oversized.error ?? oversized.result?.isError).toBeTruthy();
  expect(policyRevision).not.toHaveBeenCalled();
  expect(embed).not.toHaveBeenCalled();
  expect(writePolicy).not.toHaveBeenCalled();
});

test("checks fallback approval, binds it to the exact proposal and company, and rejects replay", async () => {
  const initial = await call({ ...draft, title: ` ${draft.title} ` });
  const confirmationToken = initial.result?.structuredContent?.confirmationToken;
  expect(initial.result?.structuredContent).toMatchObject({ status: "confirmation_required", revision: 1 });
  expect(typeof confirmationToken).toBe("string");
  expect(embed).not.toHaveBeenCalled();
  expect(initial.result?._meta?.reviewedPolicy).toEqual(draft);
  const approved = { ...initial.result?._meta?.reviewedPolicy, confirmationToken, confirmation: "PUBLISH" };

  const wrongCompany = await call(approved, { ...admin, orgId: "org-b" });
  const altered = await call({ ...approved, content: "1. Never allow returns." });
  const noApproval = await call({ ...approved, confirmation: undefined });
  expect([wrongCompany, altered, noApproval].map((reply) => reply.result?.structuredContent?.code))
    .toEqual(["invalid_confirmation", "invalid_confirmation", "invalid_confirmation"]);
  expect(embed).not.toHaveBeenCalled();

  const saved = await call(approved);
  expect(saved.result?.structuredContent).toMatchObject({ status: "saved", revision: 2, passageCount: 2 });
  expect(embed).toHaveBeenCalledWith(["Get a receipt.\nKeep the original.", "Allow 30 days."]);
  expect(writePolicy).toHaveBeenCalledWith(expect.objectContaining({ orgId: "org-a" }),
    expect.objectContaining({ documentId: "returns" }), "test-model", expect.any(Array), 1);

  vi.mocked(policyRevision).mockResolvedValue(2);
  expect((await call(approved)).result?.structuredContent?.code).toBe("revision_conflict");
  expect(writePolicy).toHaveBeenCalledTimes(1);
});

test("keeps PUBLISH in the policy widget when the host supports forms and refuses a demoted admin", async () => {
  const first = await call(draft, admin, { form: true });
  expect(first.result?.resultType).toBe("complete");
  expect(first.result?.structuredContent?.status).toBe("confirmation_required");
  const confirmationToken = first.result?.structuredContent?.confirmationToken;
  expect(typeof confirmationToken).toBe("string");
  const approved = { ...draft, confirmationToken, confirmation: "PUBLISH" };
  expect((await call({ ...draft, confirmation: "PUBLISH" }, admin, { form: true })).result?.structuredContent?.code)
    .toBe("invalid_confirmation");
  expect((await call(approved, { ...admin, orgId: "org-b" }, { form: true })).result?.structuredContent?.code)
    .toBe("invalid_confirmation");
  expect((await call({ ...approved, title: "Changed" }, admin, { form: true })).result?.structuredContent?.code)
    .toBe("invalid_confirmation");
  isCurrentAdmin.mockResolvedValue(false);
  expect((await call(approved, admin, { form: true })).result?.structuredContent?.code).toBe("admin_required");
  expect(writePolicy).not.toHaveBeenCalled();
  isCurrentAdmin.mockResolvedValue(true);
  vi.mocked(writePolicy).mockRejectedValue(new PolicyRevisionConflict());
  expect((await call(approved, admin, { form: true })).result?.structuredContent?.code).toBe("revision_conflict");
});
