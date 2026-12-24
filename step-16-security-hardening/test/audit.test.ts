import { afterEach, expect, it, vi } from "vitest";
import { auditMcpCall, auditResult } from "../src/audit";
import { safeErrorDetail } from "../src/postgres";
import { logIntegrity } from "../src/order-integrity";

afterEach(() => vi.restoreAllMocks());

it("logs pseudonymous user, safe tool, time and result without secrets or personal data", () => {
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  const sentinel = "secret-person@example.test";
  auditMcpCall({ orgId: "company", userId: sentinel, requestId: "00000000-0000-4000-8000-000000000001", toolName: "create_order", result: "tool_error" });
  const logged = JSON.stringify(info.mock.calls);
  expect(info.mock.calls[0]?.[1]).toEqual(expect.objectContaining({ tool: "create_order", result: "tool_error", at: expect.any(String), user: expect.any(String) }));
  expect(logged).not.toContain(sentinel);
  expect(logged).not.toContain('"company":"company"');
  expect(logged).not.toContain("Authorization");
});

it("does not print attacker-controlled tool names or raw exception text", () => {
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const sentinel = "secret-value-in-a-database-error";
  auditMcpCall({ orgId: "company", userId: "user", requestId: sentinel, toolName: `secret\n${sentinel}`, result: "denied" });
  logIntegrity({ event: "token_rejected", orgId: "company", requestId: "safe-request", token: sentinel, reason: sentinel });
  expect(safeErrorDetail(new Error(`postgres://user:${sentinel}@host/db`))).toBe("database_operation_failed");
  expect(info.mock.calls[0]?.[1]).toEqual(expect.objectContaining({ tool: "invalid_or_missing", requestId: "invalid" }));
  expect(JSON.stringify([...info.mock.calls, ...warn.mock.calls])).not.toContain(sentinel);
});

it("classifies tool-level failures and confirmation results carried by HTTP 200", async () => {
  expect(await auditResult(Response.json({ jsonrpc: "2.0", result: { isError: true } }))).toBe("tool_error");
  expect(await auditResult(Response.json({ jsonrpc: "2.0", result: { resultType: "input_required" } }))).toBe("confirmation_required");
  expect(await auditResult(Response.json({ jsonrpc: "2.0", result: { structuredContent: { code: "RATE_LIMITED" } } }))).toBe("rate_limited");
  expect(await auditResult(new Response(null, { status: 403 }))).toBe("denied");
  expect(await auditResult(new Response(null, { status: 429 }))).toBe("rate_limited");
});
