import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { z } from "zod";
import { resolveDeploymentEnvironment } from "../src/deployment-environment.ts";

// Why: The eval set is the regression check for tool descriptions and widget
// metadata. Tests prove the server obeys a call; only a real model shows it
// picks the right tool for a realistic request.
// Kyun: Eval set tool descriptions aur widget metadata ka regression check hai.
// Tests server ka call obey karna prove karte hain; asli model hi batata hai ke
// wo realistic request par sahi tool chunta hai.
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const evalCaseSchema = z.strictObject({
  id: z.string().regex(/^[a-z]+-\d{2}$/u),
  persona: z.string().min(1),
  prompt: z.string().min(1),
  expectedTool: z.string().regex(/^[a-z][a-z0-9_]*$/u),
  expectedArgs: z.record(z.string(), z.unknown()),
  expectedWidget: z.string().nullable(),
  connectorSafe: z.boolean(),
});
type EvalCase = z.infer<typeof evalCaseSchema>;

const mcpToolSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  inputSchema: z.record(z.string(), z.unknown()),
  annotations: z.object({
    readOnlyHint: z.boolean().optional(),
    destructiveHint: z.boolean().optional(),
  }).passthrough().optional(),
  _meta: z.record(z.string(), z.unknown()).optional(),
}).passthrough();
type McpTool = z.infer<typeof mcpToolSchema>;

const contentBlockSchema = z.object({
  type: z.string(),
  name: z.string().optional(),
  input: z.record(z.string(), z.unknown()).optional(),
  is_error: z.boolean().optional(),
}).passthrough();
type ContentBlock = z.infer<typeof contentBlockSchema>;

const anthropicMessageSchema = z.object({
  content: z.array(contentBlockSchema),
  usage: z.object({
    input_tokens: z.number().optional(),
    output_tokens: z.number().optional(),
  }).passthrough().optional(),
}).passthrough();
type AnthropicMessage = z.infer<typeof anthropicMessageSchema>;

type ChosenTool = { name: string; input: Record<string, unknown> };

type Observation = {
  mode: "choice" | "connector";
  evalCase: EvalCase;
  chosen: ChosenTool[];
  toolMatch: boolean;
  argsMatch: boolean;
  widgetMatch: boolean | null;
  declaredWidget: string | null;
  toolResultError: boolean | null;
  passed: boolean;
  usage: { inputTokens: number; outputTokens: number };
};

function envFileError(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

async function loadEnvironment(environment: "staging" | "production"): Promise<void> {
  // Explicit shell variables win; these files are git-ignored local setup.
  const files = [".env.evals", ".dev.vars", ".env.cloudflare", ...(environment === "production" ? [".env.production"] : [])];
  for (const file of files) {
    try {
      process.loadEnvFile(resolve(root, file));
    } catch (error) {
      if (!envFileError(error)) throw error;
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertPublicUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("The eval server URL is not a valid URL.");
  }
  if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
    throw new Error("The eval server URL must use HTTPS.");
  }
  url.hash = "";
  url.search = "";
  return url;
}

function parseJsonRpcPayload(text: string, contentType: string | null): unknown {
  const trimmed = text.trim();
  if (!trimmed) throw new Error("The server returned an empty MCP response.");
  const body = contentType?.includes("text/event-stream") || trimmed.startsWith("event:") || trimmed.startsWith("data:")
    ? trimmed.split(/\r?\n/u).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("")
    : trimmed;
  try {
    return JSON.parse(body);
  } catch {
    throw new Error("The server returned a response that was not JSON-RPC.");
  }
}

async function fetchMcpTools(mcpUrl: string, token: string, environment: string): Promise<McpTool[]> {
  let response: Response;
  try {
    response = await fetch(mcpUrl, {
      method: "POST",
      headers: {
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        "MCP-Protocol-Version": "2026-07-28",
        "Mcp-Method": "tools/list",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: crypto.randomUUID(),
        method: "tools/list",
        params: {
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
    });
  } catch {
    throw new Error(`Could not reach the ${environment} MCP server; check the worker URL and network access.`);
  }
  const payload = parseJsonRpcPayload(await response.text(), response.headers.get("content-type"));
  if (!response.ok) {
    throw new Error(`The ${environment} server refused tools/list with HTTP ${response.status}. Check the eval token and that the token's company is active.`);
  }
  if (isRecord(payload) && isRecord(payload.error)) {
    const code = typeof payload.error.code === "number" ? payload.error.code : "unknown";
    throw new Error(`The ${environment} server returned a JSON-RPC error (${code}) for tools/list. Check the access token's scopes.`);
  }
  const result = z.object({ result: z.object({ tools: z.array(mcpToolSchema) }) }).passthrough().safeParse(payload);
  if (!result.success) throw new Error(`The ${environment} server's tools/list response did not contain a tool array.`);
  return result.data.result.tools;
}

function declaredWidget(tool: McpTool): string | null {
  const meta = tool._meta;
  const ui = meta && isRecord(meta.ui) ? meta.ui : undefined;
  const uri = ui && typeof ui.resourceUri === "string" ? ui.resourceUri : null;
  return uri;
}

function isReadOnly(tool: McpTool): boolean {
  return tool.annotations?.readOnlyHint === true;
}

async function anthropicRequest(
  apiKey: string,
  body: Record<string, unknown>,
  beta?: string,
): Promise<AnthropicMessage> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "x-api-key": apiKey,
    "anthropic-version": "2026-10-21",
  };
  if (beta) headers["anthropic-beta"] = beta;
  let response: Response;
  try {
    response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("Could not reach the Anthropic API; check network access.");
  }
  if (!response.ok) {
    // Never print the response body or request; either could echo the key or prompt.
    const errorKind = await response.json().then((value: unknown) => {
      if (!isRecord(value) || !isRecord(value.error)) return "unknown";
      return typeof value.error.type === "string" ? value.error.type : "unknown";
    }).catch(() => "unreadable");
    throw new Error(`The Anthropic API request failed with HTTP ${response.status} (${errorKind}). Check ANTHROPIC_API_KEY, model access and STEP18_EVAL_MODEL.`);
  }
  const parsed = anthropicMessageSchema.safeParse(await response.json());
  if (!parsed.success) throw new Error("The Anthropic API returned an unexpected message shape.");
  return parsed.data;
}

/**
 * Recursively checks that the expected arguments are a subset of the model's
 * arguments. Extra optional arguments are allowed; arrays are compared by
 * position and length, so a different order or extra item fails.
 */
export function expectedArgsMatch(expected: unknown, actual: unknown): boolean {
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && expected.length === actual.length &&
      expected.every((item, index) => expectedArgsMatch(item, actual[index]));
  }
  if (isRecord(expected)) {
    if (!isRecord(actual)) return false;
    return Object.entries(expected).every(([key, value]) =>
      Object.prototype.hasOwnProperty.call(actual, key) && expectedArgsMatch(value, actual[key]));
  }
  return expected === actual;
}

function toolCallsFrom(content: ContentBlock[], blockType: "tool_use" | "mcp_tool_use"): ChosenTool[] {
  return content
    .filter((block) => block.type === blockType && typeof block.name === "string")
    .map((block) => ({ name: String(block.name), input: block.input ?? {} }));
}

function scoreObservation(
  mode: "choice" | "connector",
  evalCase: EvalCase,
  content: ContentBlock[],
  tools: McpTool[],
  usage: { input_tokens?: number; output_tokens?: number } | undefined,
): Observation {
  const chosen = toolCallsFrom(content, mode === "choice" ? "tool_use" : "mcp_tool_use");
  const expectedToolDefinition = tools.find((tool) => tool.name === evalCase.expectedTool);
  const declared = expectedToolDefinition ? declaredWidget(expectedToolDefinition) : null;
  const toolMatch = chosen.length === 1 && chosen[0]?.name === evalCase.expectedTool;
  const argsMatch = chosen.length === 1 && expectedArgsMatch(evalCase.expectedArgs, chosen[0]?.input ?? {});
  // Choice-only never executes a tool, so the widget check verifies the
  // tools/list metadata a client receives. The manual pass checks rendering.
  const widgetMatch = mode === "choice" ? declared === evalCase.expectedWidget : null;
  const toolResultError = mode === "connector"
    ? content.some((block) => block.type === "mcp_tool_result" && block.is_error === true)
    : null;
  return {
    mode,
    evalCase,
    chosen,
    toolMatch,
    argsMatch,
    widgetMatch,
    declaredWidget: declared,
    toolResultError,
    passed: toolMatch && argsMatch && (widgetMatch === null || widgetMatch),
    usage: {
      inputTokens: usage?.input_tokens ?? 0,
      outputTokens: usage?.output_tokens ?? 0,
    },
  };
}

async function runChoiceEvals(
  apiKey: string,
  model: string,
  tools: McpTool[],
  cases: EvalCase[],
): Promise<Observation[]> {
  const apiTools = tools.map((tool) => ({
    name: tool.name,
    description: tool.description ?? "",
    input_schema: tool.inputSchema,
  }));
  const observations: Observation[] = [];
  for (const [index, evalCase] of cases.entries()) {
    const message = await anthropicRequest(apiKey, {
      model,
      max_tokens: 512,
      system: "You are the selected company's sales assistant. Choose one tool to answer the user's request, with the arguments the tool needs. Do not answer from general knowledge when a tool is the right way to act.",
      messages: [{ role: "user", content: evalCase.prompt }],
      tools: apiTools,
      tool_choice: { type: "auto" },
    });
    observations.push(scoreObservation("choice", evalCase, message.content, tools, message.usage));
    console.error(`choice ${index + 1}/${cases.length}: ${evalCase.id} ${observations[observations.length - 1]?.passed ? "pass" : "FAIL"}`);
  }
  return observations;
}

async function runConnectorEvals(
  apiKey: string,
  model: string,
  mcpUrl: string,
  token: string,
  tools: McpTool[],
  cases: EvalCase[],
  limit: number,
): Promise<Observation[]> {
  const readOnlyConfigs: Record<string, { enabled: true }> = {};
  for (const tool of tools) {
    if (isReadOnly(tool)) readOnlyConfigs[tool.name] = { enabled: true };
  }
  const selected = (limit === 0 ? cases : cases.slice(0, limit)).filter((evalCase) => {
    if (!evalCase.connectorSafe) return false;
    if (!readOnlyConfigs[evalCase.expectedTool]) {
      throw new Error(`Eval case ${evalCase.id} is marked connectorSafe but its expected tool is not read-only in tools/list.`);
    }
    return true;
  });
  const observations: Observation[] = [];
  for (const [index, evalCase] of selected.entries()) {
    const message = await anthropicRequest(apiKey, {
      model,
      max_tokens: 512,
      system: "You are the selected company's sales assistant. Use the connected Stockroom MCP tools to answer. Only read-only tools are enabled for this run.",
      messages: [{ role: "user", content: evalCase.prompt }],
      mcp_servers: [{
        type: "url",
        url: mcpUrl,
        name: "stockroom",
        authorization_token: token,
      }],
      tools: [{
        type: "mcp_toolset",
        mcp_server_name: "stockroom",
        default_config: { enabled: false },
        configs: readOnlyConfigs,
      }],
    }, "mcp-client-2026-11-21");
    observations.push(scoreObservation("connector", evalCase, message.content, tools, message.usage));
    console.error(`connector ${index + 1}/${selected.length}: ${evalCase.id} ${observations[observations.length - 1]?.passed ? "pass" : "FAIL"}`);
  }
  return observations;
}

function escapeCell(value: string): string {
  return value.replace(/\|/gu, "\\|").replace(/\r?\n/gu, "<br>");
}

function compact(value: unknown, max = 180): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function chosenCell(observation: Observation): string {
  if (!observation.chosen.length) return "_(no tool call)_";
  return observation.chosen.map((call) => `${call.name}(${compact(call.input)})`).join("; ");
}

function observationRow(observation: Observation): string {
  const item = observation.evalCase;
  const widget = observation.mode === "choice"
    ? (observation.widgetMatch ? "pass" : `FAIL (declared ${observation.declaredWidget ?? "none"})`)
    : "n/a (manual pass)";
  const note = observation.passed
    ? (observation.toolResultError ? "tool returned is_error (not scored)" : "")
    : [
      !observation.toolMatch ? `tool: expected ${item.expectedTool}` : "",
      !observation.argsMatch ? `args: expected subset ${JSON.stringify(item.expectedArgs)}` : "",
      observation.mode === "choice" && !observation.widgetMatch ? `widget: expected ${item.expectedWidget ?? "none"}` : "",
    ].filter(Boolean).join("; ");
  return `| ${item.id} | ${escapeCell(item.persona)} | ${escapeCell(item.prompt)} | \`${item.expectedTool}\` | ${escapeCell(chosenCell(observation))} | ${observation.toolMatch ? "pass" : "FAIL"} | ${observation.argsMatch ? "pass" : "FAIL"} | ${widget} | ${observation.passed ? "PASS" : "FAIL"} | ${escapeCell(note)} |`;
}

function resultsMarkdown(observations: Observation[], context: { model: string; mcpUrl: string; toolCount: number; readOnlyCount: number; minPassRate: number }): string {
  const header = "| ID | Persona | Prompt | Expected tool | Chosen tool (arguments) | Tool | Args | Widget | Result | Notes |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |";
  const byMode = (mode: "choice" | "connector") => observations.filter((observation) => observation.mode === mode);
  const choice = byMode("choice");
  const connector = byMode("connector");
  const passedCount = observations.filter((observation) => observation.passed).length;
  const passRate = observations.length ? (passedCount / observations.length) * 100 : 0;
  const summary = (name: string, items: Observation[]) => {
    const passed = items.filter((item) => item.passed).length;
    const input = items.reduce((sum, item) => sum + item.usage.inputTokens, 0);
    const output = items.reduce((sum, item) => sum + item.usage.outputTokens, 0);
    return `- **${name}:** ${passed}/${items.length} passed${items.length ? ` (API usage: ${input} input, ${output} output tokens)` : ""}`;
  };
  const sections: string[] = [
    "# Stockroom tool-selection eval results",
    "",
    `Run at ${new Date().toISOString()} against \`${context.mcpUrl}\` using \`${context.model}\` (${context.toolCount} tools listed, ${context.readOnlyCount} read-only).`,
    "",
    `**Overall pass rate:** ${passedCount}/${observations.length} passed (${passRate.toFixed(1)}%). Required minimum: ${context.minPassRate}%.`,
    "",
    "Generated by `npm run evals`; re-run it after changing a tool description, schema or widget link. Do not edit this table by hand.",
    "",
    ...(choice.length ? [summary("Choice-only (Claude API, tools from tools/list, no execution)", choice)] : []),
    ...(connector.length ? [summary("Connector read-only run (Claude API MCP connector, tools really executed)", connector)] : []),
    "",
    "**How to read it.** Tool and args compare the model's single tool call with the case's expected tool and key arguments (extra optional arguments are allowed). In the choice-only run, Widget compares the declared `tools/list` UI resource with the expected widget; it does not render the widget. The connector run executes read-only tools only and returns no widgets, so widgets are checked in `../manual-test-plan.md`. A connector `is_error` tool result is recorded in Notes but is not scored as a tool-choice failure.",
  ];
  if (choice.length) {
    sections.push("", "## Choice-only", "", header, ...choice.map(observationRow));
  }
  if (connector.length) {
    sections.push("", "## Connector read-only run", "", header, ...connector.map(observationRow));
  }
  if (!observations.length) sections.push("", "No cases ran in this mode.");
  return `${sections.join("\n")}\n`;
}

function numberOption(raw: string, name: string): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) throw new Error(`${name} must be a non-negative whole number.`);
  return value;
}

function passRateOption(raw: string): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 100) {
    throw new Error("STEP18_EVAL_MIN_PASS_RATE (or --min-pass-rate) must be a number from 0 to 100.");
  }
  return value;
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: {
    mode: { type: "string", default: "all" },
    environment: { type: "string", default: "staging" },
    "connector-limit": { type: "string", default: "8" },
    "min-pass-rate": { type: "string" },
    model: { type: "string" },
  } });
  const mode = z.enum(["all", "choice", "connector"]).parse(values.mode);
  if (values.environment !== "staging" && values.environment !== "production") {
    throw new Error("Pass --environment staging or --environment production.");
  }
  const environment = values.environment;
  const connectorLimit = numberOption(values["connector-limit"] ?? "8", "connector-limit");
  const minPassRate = passRateOption(
    values["min-pass-rate"]?.trim() || process.env.STEP18_EVAL_MIN_PASS_RATE?.trim() || "100",
  );
  await loadEnvironment(environment);

  const rawCases = JSON.parse(await readFile(resolve(root, "evals/tool-selection.json"), "utf8")) as unknown;
  const cases = z.array(evalCaseSchema).length(30).parse(rawCases);
  if (new Set(cases.map((item) => item.id)).size !== cases.length) throw new Error("Eval case IDs must be unique.");
  if (!cases.some((item) => item.connectorSafe)) throw new Error("The eval set needs at least one connector-safe case.");

  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) throw new Error("Set ANTHROPIC_API_KEY in this step's local .dev.vars (never commit it), then rerun npm run evals.");
  const tokenName = environment === "production" ? "STEP18_PRODUCTION_EVAL_MCP_TOKEN" : "STEP18_EVAL_MCP_TOKEN";
  const token = process.env[tokenName]?.trim();
  if (!token) throw new Error(`Set ${tokenName} to a ${environment} MCP access token in this step's local .dev.vars or environment, then rerun npm run evals.`);
  const deployment = resolveDeploymentEnvironment(environment, process.env);
  const workerUrl = process.env.STEP18_EVAL_MCP_URL?.trim() || deployment.origin;
  const mcpUrl = process.env.STEP18_EVAL_MCP_URL?.trim()
    ? assertPublicUrl(workerUrl).href
    : new URL("/mcp", assertPublicUrl(workerUrl)).href;
  const model = values.model?.trim() || process.env.STEP18_EVAL_MODEL?.trim() || "claude-sonnet-5-6";

  const tools = await fetchMcpTools(mcpUrl, token, environment);
  if (!tools.length) throw new Error(`The ${environment} server's tools/list returned no tools.`);
  const missing = [...new Set(cases.map((item) => item.expectedTool))].filter((name) => !tools.some((tool) => tool.name === name));
  if (missing.length) throw new Error(`The ${environment} server does not advertise expected tool(s): ${missing.join(", ")}. Check cutoffs and deploy the right step.`);
  const readOnlyCount = tools.filter(isReadOnly).length;

  const observations: Observation[] = [];
  if (mode === "all" || mode === "choice") {
    observations.push(...await runChoiceEvals(apiKey, model, tools, cases));
  }
  if (mode === "all" || mode === "connector") {
    observations.push(...await runConnectorEvals(apiKey, model, mcpUrl, token, tools, cases, connectorLimit));
  }

  const markdown = resultsMarkdown(observations, { model, mcpUrl, toolCount: tools.length, readOnlyCount, minPassRate });
  await mkdir(resolve(root, "evals"), { recursive: true });
  await writeFile(resolve(root, "evals/results.md"), markdown, "utf8");
  console.info(markdown);

  const passed = observations.filter((observation) => observation.passed).length;
  const passRate = observations.length ? (passed / observations.length) * 100 : 0;
  if (!observations.length || passRate < minPassRate) {
    console.error(`Eval pass-rate gate failed: ${passed}/${observations.length} passed (${passRate.toFixed(1)}%), required at least ${minPassRate}%.`);
    process.exitCode = 1;
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : "The eval run failed before results were written.");
  process.exitCode = 1;
}
