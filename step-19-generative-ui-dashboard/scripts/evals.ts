import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { resolveDeploymentEnvironment } from "../src/deployment-environment.ts";

// This is a deterministic live MCP contract gate. It never sends prompts to
// a model; model tool choice and widget rendering are recorded by dashboard-eval.mjs.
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
const dashboardCaseSchema = z.strictObject({
  id: z.string().min(1), prompt: z.string().min(20),
  expectedTool: z.literal("show_sales_dashboard"),
  expectedWidget: z.literal("ui://stockroom/sales-dashboard-v1.html"),
  view: z.enum(["overview", "compare", "forecast", "products", "customers", "cities", "orders", "draft", "imports", "reports"]),
  tools: z.array(z.string().min(1)).min(1),
  sections: z.array(z.enum(["kpi", "chart", "table", "form", "progress", "report", "note"])).min(1),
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
  catch { throw new Error("Live returned invalid JSON-RPC."); }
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
  const body = await response.text();
  if (response.status === 401) {
    throw new Error("The live Worker rejected the eval token (HTTP 401). Run npm run eval:token to sign in again, then rerun npm run evals. The local .dev.vars token is used when present; no API key is needed.");
  }
  const payload = parseRpc(body, response.headers.get("content-type"));
  if (!response.ok || !record(payload) || record(payload.error) || !record(payload.result)) {
    throw new Error(`${method} failed on live (HTTP ${response.status}). Check the token, scopes and live health.`);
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
  // The browser sign-in helper writes the current token here. A stale PowerShell
  // environment variable must not silently override that newly saved local token.
  try {
    const localVars = await readFile(resolve(root, ".dev.vars"), "utf8");
    const saved = localVars.split(/\r?\n/u).find((line) => line.startsWith("STEP19_EVAL_MCP_TOKEN="))?.slice("STEP19_EVAL_MCP_TOKEN=".length).trim();
    if (saved) process.env.STEP19_EVAL_MCP_TOKEN = saved;
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
}

function liveUrl(): string {
  const liveOrigin = new URL(resolveDeploymentEnvironment("", process.env).origin).origin;
  const raw = process.env.STEP19_EVAL_MCP_URL?.trim()
    || new URL("/mcp", liveOrigin).href;
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.origin !== liveOrigin || url.pathname !== "/mcp" || url.search || url.hash) {
    throw new Error("The live eval URL must match the configured live origin and use HTTPS /mcp without query or fragment.");
  }
  return url.href;
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function main(): Promise<void> {
  await loadLocalEnvironment();
  const token = process.env.STEP19_EVAL_MCP_TOKEN?.trim();
  assert(token, "Set STEP19_EVAL_MCP_TOKEN to a live test-user token (CI: LIVE_EVAL_MCP_TOKEN). No paid API key is needed.");
  const url = liveUrl();
  const cases = z.array(caseSchema).length(30).parse(JSON.parse(await readFile(resolve(root, "evals/tool-selection.json"), "utf8")) as unknown);
  const dashboardCases = z.array(dashboardCaseSchema).length(20).parse(JSON.parse(await readFile(resolve(root, "evals/dashboard-intents.json"), "utf8")) as unknown);
  assert(new Set(cases.map((item) => item.id)).size === 30, "The 30 manual case IDs must be unique.");
  assert(new Set(dashboardCases.map((item) => item.id)).size === 20, "The 20 dashboard case IDs must be unique.");
  for (const view of ["overview", "compare", "forecast", "products", "customers", "cities", "orders", "draft", "imports", "reports"]) {
    assert(dashboardCases.filter((item) => item.view === view).length === 2, `${view}: expected two dashboard prompts.`);
  }

  const listed = z.object({ tools: z.array(toolSchema) }).parse(await mcp(url, token, "tools/list"));
  const resources = z.object({ resources: z.array(resourceSchema) }).parse(await mcp(url, token, "resources/list"));
  const tools = new Map(listed.tools.map((tool) => [tool.name, tool]));
  const uris = new Set(resources.resources.map((resource) => resource.uri));
  assert(tools.size === 40 && listed.tools.length === 40, `Expected 40 unique live tools; found ${listed.tools.length}.`);
  assert(uris.size === 22 && resources.resources.length === 22, `Expected 22 unique live widget resources; found ${resources.resources.length}.`);
  assert([...uris].every((uri) => uri.startsWith("ui://stockroom/")), "Unexpected widget resource URI.");
  const dashboard = tools.get("show_sales_dashboard");
  assert(dashboard?.annotations?.readOnlyHint === true && widgetUri(dashboard) === "ui://stockroom/sales-dashboard-v1.html", "Dashboard tool or widget metadata is missing.");
  for (const item of dashboardCases) {
    assert(item.tools[0] === item.expectedTool, `${item.id}: dashboard must be the selected tool.`);
    assert(widgetUri(tools.get(item.expectedTool) as Tool) === item.expectedWidget && uris.has(item.expectedWidget), `${item.id}: expected widget is not linked.`);
    for (const name of item.tools) assert(tools.has(name), `${item.id}: supporting tool ${name} is missing.`);
  }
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

  // Fixed, read-only probes exercise the real live endpoint and date bounds.
  // The independent business oracle and live widget comparison remain separate
  // release evidence in verification/oracle.md and VERIFICATION.md.
  const probeIds = ["sum-01", "ord-01", "q-01", "q-02", "ord-02"];
  const probes: string[] = [];
  for (const id of probeIds) {
    const item = cases.find((candidate) => candidate.id === id) as EvalCase;
    const tool = tools.get(item.expectedTool) as Tool;
    assert(tool.annotations?.readOnlyHint === true, `${id}: refusing to call a tool without readOnlyHint.`);
    const result = await mcp(url, token, "tools/call", { name: item.expectedTool, arguments: item.expectedArgs });
    assert(record(result) && result.isError !== true && record(result.structuredContent), `${id}: read-only call failed or returned no structured content.`);
    const data = result.structuredContent;
    if (id === "ord-01") assert(data.totalMatching === 4 && Array.isArray(data.rows) && data.rows.length === 4, "ord-01: January order count differs from the seeded oracle (4).");
    if (id === "q-02") assert(data.question === "order_count" && data.unit === "orders" && Array.isArray(data.rows) && data.rows.some((row: unknown) => record(row) && row.value === "4"), "q-02: January count differs from the seeded oracle (4).");
    if (id === "ord-02") assert(data.status === "ready", "ord-02: order form did not report ready.");
    probes.push(id);
  }
  const dashboardResult = await mcp(url, token, "tools/call", { name: "show_sales_dashboard", arguments: { view: "draft" } });
  assert(record(dashboardResult) && dashboardResult.isError !== true && record(dashboardResult.structuredContent), "Dashboard draft read-only probe failed.");
  assert(dashboardResult.structuredContent.view === "draft" && Array.isArray(dashboardResult.structuredContent.sections), "Dashboard draft output has the wrong view or sections.");
  assert(Array.isArray(dashboardResult.content) && dashboardResult.content.some((part: unknown) => record(part) && typeof part.text === "string"), "Dashboard text fallback is missing.");
  probes.push("dashboard-draft");

  const report = [
    "# Deterministic live MCP gate",
    "",
    `Run: ${new Date().toISOString()}  `,
    `Endpoint: ${url}  `,
    `Result: PASS — ${listed.tools.length} tools, ${resources.resources.length} widget resources, ${cases.length + dashboardCases.length} case metadata checks, ${probes.length} read-only calls.`,
    "",
    `Read-only calls: ${probes.join(", ")}.`,
    "",
    "This gate checks MCP declarations and direct tool execution. It does not test model tool selection, argument choice from natural language, widget rendering, or client support. Record the 20 dashboard prompts separately in Claude and ChatGPT, using dashboard-intents.json as the expected views and sections.",
    "",
  ].join("\n");
  await writeFile(resolve(root, "evals/results.md"), report, "utf8");
  console.info(report);
}

try { await main(); }
catch (error) {
  console.error(error instanceof Error ? error.message : "Live gate failed.");
  process.exitCode = 1;
}
