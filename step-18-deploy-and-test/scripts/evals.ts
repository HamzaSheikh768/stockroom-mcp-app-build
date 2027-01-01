import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { resolveDeploymentEnvironment } from "../src/deployment-environment.ts";

// This is a deterministic staging MCP contract gate. It never sends prompts to
// a model; model tool choice and widget rendering are recorded in manual-pass.md.
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const caseSchema = z.strictObject({
  id: z.string().regex(/^[a-z]+-\d{2}$/u),
  persona: z.string().min(1),
  prompt: z.string().min(1),
  expectedTool: z.string().min(1),
  expectedArgs: z.record(z.string(), z.unknown()),
  expectedWidget: z.string().nullable(),
  connectorSafe: z.boolean(),
});
const toolSchema = z.object({
  name: z.string(),
  description: z.string().min(1),
  inputSchema: z.record(z.string(), z.unknown()),
  annotations: z.object({ readOnlyHint: z.boolean().optional() }).passthrough().optional(),
  _meta: z.record(z.string(), z.unknown()).optional(),
}).passthrough();
const resourceSchema = z.object({ uri: z.string() }).passthrough();
type Tool = z.infer<typeof toolSchema>;
type EvalCase = z.infer<typeof caseSchema>;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function widgetUri(tool: Tool): string | null {
  const ui = tool._meta?.ui;
  return record(ui) && typeof ui.resourceUri === "string" ? ui.resourceUri : null;
}

function parseRpc(body: string, contentType: string | null): unknown {
  const text = contentType?.includes("text/event-stream")
    ? body.split(/\r?\n/u).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("")
    : body;
  try { return JSON.parse(text); }
  catch { throw new Error("Staging returned invalid JSON-RPC."); }
}

async function mcp(url: string, token: string, method: string, params: Record<string, unknown> = {}): Promise<unknown> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      "MCP-Protocol-Version": "2026-07-28",
      "Mcp-Method": method,
      ...(method === "tools/call" && typeof params.name === "string" ? { "Mcp-Name": params.name } : {}),
    },
    body: JSON.stringify({
      jsonrpc: "2.0", id: crypto.randomUUID(), method,
      params: { ...params, _meta: {
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientCapabilities": {},
      } },
    }),
    signal: AbortSignal.timeout(20000),
  });
  const payload = parseRpc(await response.text(), response.headers.get("content-type"));
  if (!response.ok || !record(payload) || record(payload.error) || !record(payload.result)) {
    throw new Error(`${method} failed on staging (HTTP ${response.status}). Check the token, scopes and staging health.`);
  }
  return payload.result;
}

async function loadLocalEnvironment(): Promise<void> {
  for (const name of [".dev.vars", ".env.cloudflare"]) {
    try { process.loadEnvFile(resolve(root, name)); }
    catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    }
  }
}

function stagingUrl(): string {
  const stagingOrigin = new URL(resolveDeploymentEnvironment("staging", process.env).origin).origin;
  const raw = process.env.STEP18_EVAL_MCP_URL?.trim()
    || new URL("/mcp", stagingOrigin).href;
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.origin !== stagingOrigin || url.pathname !== "/mcp" || url.search || url.hash) {
    throw new Error("The staging eval URL must match the configured staging origin and use HTTPS /mcp without query or fragment.");
  }
  return url.href;
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function main(): Promise<void> {
  await loadLocalEnvironment();
  const token = process.env.STEP18_EVAL_MCP_TOKEN?.trim();
  assert(token, "Set STEP18_EVAL_MCP_TOKEN to a staging test-user token (CI: STAGING_EVAL_MCP_TOKEN). No paid API key is needed.");
  const url = stagingUrl();
  const cases = z.array(caseSchema).length(30).parse(JSON.parse(await readFile(resolve(root, "evals/tool-selection.json"), "utf8")) as unknown);
  assert(new Set(cases.map((item) => item.id)).size === 30, "The 30 manual case IDs must be unique.");

  const listed = z.object({ tools: z.array(toolSchema) }).parse(await mcp(url, token, "tools/list"));
  const resources = z.object({ resources: z.array(resourceSchema) }).parse(await mcp(url, token, "resources/list"));
  const tools = new Map(listed.tools.map((tool) => [tool.name, tool]));
  const uris = new Set(resources.resources.map((resource) => resource.uri));
  assert(tools.size === 36 && listed.tools.length === 36, `Expected 36 unique staging tools; found ${listed.tools.length}.`);
  assert(uris.size === 21 && resources.resources.length === 21, `Expected 21 unique staging widget resources; found ${resources.resources.length}.`);
  assert([...uris].every((uri) => uri.startsWith("ui://stockroom/")), "Unexpected widget resource URI.");
  for (const item of cases) {
    const tool = tools.get(item.expectedTool);
    assert(tool, `${item.id}: expected tool is missing from tools/list.`);
    assert(widgetUri(tool) === item.expectedWidget, `${item.id}: declared widget differs from the manual case.`);
    if (item.expectedWidget) assert(uris.has(item.expectedWidget), `${item.id}: declared widget is absent from resources/list.`);
    if (item.connectorSafe) assert(tool.annotations?.readOnlyHint === true, `${item.id}: connectorSafe tool is not marked read-only.`);
    for (const key of Object.keys(item.expectedArgs)) {
      const properties = tool.inputSchema.properties;
      assert(record(properties) && key in properties, `${item.id}: expected argument ${key} is absent from the tool schema.`);
    }
  }
  for (const tool of listed.tools) {
    const uri = widgetUri(tool);
    if (uri) assert(uris.has(uri), `${tool.name}: widget URI is absent from resources/list.`);
  }

  // Fixed, read-only probes exercise the real staging endpoint and date bounds.
  // The independent business oracle and live widget comparison remain separate
  // release evidence in verification/oracle.md and VERIFICATION.md.
  const probeIds = ["sum-01", "ord-01", "q-01", "q-02", "ord-02"];
  const probes: string[] = [];
  let januaryOrderCount: number | undefined;
  for (const id of probeIds) {
    const item = cases.find((candidate) => candidate.id === id) as EvalCase;
    const tool = tools.get(item.expectedTool) as Tool;
    assert(tool.annotations?.readOnlyHint === true, `${id}: refusing to call a tool without readOnlyHint.`);
    const result = await mcp(url, token, "tools/call", { name: item.expectedTool, arguments: item.expectedArgs });
    assert(record(result) && result.isError !== true && record(result.structuredContent), `${id}: read-only call failed or returned no structured content.`);
    const data = result.structuredContent;
    if (id === "ord-01") {
      assert(typeof data.totalMatching === "number" && Number.isSafeInteger(data.totalMatching) && data.totalMatching > 0,
        "ord-01: expected a positive January order count for the staging test company.");
      assert(data.page === 1 && Array.isArray(data.rows) && data.rows.length === Math.min(data.totalMatching, 20),
        "ord-01: first page does not match the default 20-row page size and total count.");
      assert((data.nextCursor === null || typeof data.nextCursor === "string") &&
        Boolean(data.nextCursor) === (data.totalMatching > 20),
      "ord-01: nextCursor does not match whether another page exists.");
      januaryOrderCount = data.totalMatching;
    }
    if (id === "q-02") {
      assert(januaryOrderCount !== undefined && data.question === "order_count" && data.unit === "orders" &&
        Array.isArray(data.rows) && data.rows.some((row: unknown) => record(row) && row.value === String(januaryOrderCount)),
      "q-02: January order count disagrees with list_orders for the same dates.");
    }
    if (id === "ord-02") assert(data.status === "ready", "ord-02: order form did not report ready.");
    probes.push(id);
  }

  const report = [
    "# Deterministic staging MCP gate",
    "",
    `Run: ${new Date().toISOString()}  `,
    `Endpoint: ${url}  `,
    `Result: PASS — ${listed.tools.length} tools, ${resources.resources.length} widget resources, ${cases.length} case metadata checks, ${probes.length} read-only calls.`,
    "",
    `Read-only calls: ${probes.join(", ")}.`,
    `January order count: ${januaryOrderCount} (list_orders first-page contract and answer_business_question agree).`,
    "",
    "This gate checks MCP declarations, direct tool execution and live cross-tool count consistency. It does not prove an independent business oracle, model tool selection, argument choice from natural language, widget rendering, or client support. Record those 30 cases separately in `manual-pass.md` for claude.ai, Claude Desktop and ChatGPT.",
    "",
  ].join("\n");
  await writeFile(resolve(root, "evals/results.md"), report, "utf8");
  console.info(report);
}

try { await main(); }
catch (error) {
  console.error(error instanceof Error ? error.message : "Staging gate failed.");
  process.exitCode = 1;
}
