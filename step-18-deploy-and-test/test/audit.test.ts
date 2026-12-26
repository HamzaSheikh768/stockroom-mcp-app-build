import { afterEach, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { auditMcpCall, auditResult } from "../src/audit";
import { safeErrorDetail } from "../src/postgres";
import { logIntegrity } from "../src/order-integrity";
import { fetchWorker } from "./worker-fetch";

afterEach(() => vi.restoreAllMocks());

function loggedEntry(call: unknown[]): Record<string, unknown> {
  expect(typeof call[0]).toBe("string");
  return JSON.parse(String(call[0])) as Record<string, unknown>;
}

it("logs one structured JSON line with pseudonymous user, safe tool, time, duration, result and error type", () => {
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  const sentinel = "secret-person@example.test";
  auditMcpCall({ orgId: "company", userId: sentinel, requestId: "00000000-0000-4000-8000-000000000001", toolName: "create_order", result: "tool_error", durationMs: 12.6 });
  const logged = JSON.stringify(info.mock.calls);
  const entry = loggedEntry(info.mock.calls[0] ?? []);
  expect(info.mock.calls[0]).toHaveLength(1);
  expect(entry).toEqual(expect.objectContaining({
    event: "mcp_tool_audit", tool: "create_order", result: "tool_error", errorType: "tool_error",
    durationMs: 13, at: expect.any(String), user: expect.any(String), company: expect.any(String),
  }));
  expect(entry.errorType).toBe("tool_error");
  expect(logged).not.toContain(sentinel);
  expect(logged).not.toContain('"company":"company"');
  expect(logged).not.toContain("Authorization");
});

it("uses null error type for successful calls and clamps invalid durations", () => {
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  auditMcpCall({ orgId: "company", userId: "user", requestId: "00000000-0000-4000-8000-000000000002", toolName: "list_products", result: "ok" });
  const entry = loggedEntry(info.mock.calls[0] ?? []);
  expect(entry.errorType).toBeNull();
  expect(entry.durationMs).toBe(0);
});

it("does not print attacker-controlled tool names or raw exception text", () => {
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const sentinel = "secret-value-in-a-database-error";
  auditMcpCall({ orgId: "company", userId: "user", requestId: sentinel, toolName: "secret_shaped_like_a_tool_name", result: "denied", durationMs: Number.NaN });
  logIntegrity({ event: "token_rejected", orgId: "company", requestId: "safe-request", token: sentinel, reason: sentinel });
  expect(safeErrorDetail(new Error(`postgres://user:${sentinel}@host/db`))).toBe("database_operation_failed");
  const entry = loggedEntry(info.mock.calls[0] ?? []);
  expect(entry).toEqual(expect.objectContaining({ tool: "invalid_or_missing", requestId: "invalid", errorType: "auth", durationMs: 0 }));
  expect(JSON.stringify([...info.mock.calls, ...warn.mock.calls])).not.toContain(sentinel);
  expect(JSON.stringify(info.mock.calls)).not.toContain("secret_shaped_like_a_tool_name");
});

it("classifies tool-level failures and confirmation results carried by HTTP 200", async () => {
  expect(await auditResult(Response.json({ jsonrpc: "2.0", result: { isError: true } }))).toBe("tool_error");
  expect(await auditResult(Response.json({ jsonrpc: "2.0", result: { resultType: "input_required" } }))).toBe("confirmation_required");
  expect(await auditResult(Response.json({ jsonrpc: "2.0", result: { structuredContent: { code: "RATE_LIMITED" } } }))).toBe("rate_limited");
  expect(await auditResult(new Response(null, { status: 403 }))).toBe("denied");
  expect(await auditResult(new Response(null, { status: 429 }))).toBe("rate_limited");
  expect(await auditResult(Response.json({ result: { structuredContent: { status: "error" } } }))).toBe("tool_error");
});

it("audits a rejected unauthenticated tool attempt once without logging the token or payload", async () => {
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  const token = "synthetic-do-not-log-this-token";
  const email = "private-sentinel@example.test";
  const response = await fetchWorker(new Request(new URL("/mcp", env.BETTER_AUTH_URL), {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "Mcp-Method": "tools/call", "Mcp-Name": "create_customer" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "create_customer", arguments: { email } } }),
  }));
  expect(response.status).toBe(401);
  const calls = info.mock.calls.filter(([message]) => typeof message === "string" && message.includes("mcp_tool_audit"));
  expect(calls).toHaveLength(1);
  expect(loggedEntry(calls[0])).toMatchObject({ result: "denied", errorType: "auth", user: "unknown", company: "unknown" });
  expect(JSON.stringify(calls)).not.toContain(token);
  expect(JSON.stringify(calls)).not.toContain(email);
});
