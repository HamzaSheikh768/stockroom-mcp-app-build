import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

// Manual client evaluation: this script records observations, never sends a prompt to a model.
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const casePath = resolve(root, "evals/dashboard-intents.json");
const observationsPath = resolve(root, "evals/dashboard-observations.json");
const reportPath = resolve(root, "evals/dashboard-manual-pass.md");
const connectorPath = resolve(root, "evals/dashboard-chatgpt-connector-observations.json");
const widgetUri = "ui://stockroom/sales-dashboard-v1.html";
const views = ["overview", "compare", "forecast", "products", "customers", "cities", "orders", "draft", "imports", "reports"];
const kinds = ["kpi", "chart", "table", "form", "progress", "report", "note"];
const emptySections = { draft: ["note", "note"], imports: ["note"], reports: ["note"] };
const caseSchema = z.strictObject({
  id: z.string().regex(/^[a-z]+-[12]$/), prompt: z.string().min(20),
  expectedTool: z.literal("show_sales_dashboard"), expectedWidget: z.literal(widgetUri),
  view: z.enum(views), tools: z.array(z.string().min(1)).min(1),
  sections: z.array(z.enum(kinds)).min(1),
});
const observationSchema = z.strictObject({
  client: z.enum(["claude", "chatgpt"]), id: z.string(),
  tool: z.string(), view: z.string(), widget: z.string().nullable(),
  sections: z.array(z.string()), dataState: z.enum(["populated", "empty"]),
  blocked: z.string(), notes: z.string(), evidence: z.string(), at: z.iso.datetime(),
});
const resultsSchema = z.strictObject({ version: z.literal(1), observations: z.array(observationSchema) });
const connectorSchema = z.strictObject({ version: z.literal(1), source: z.string(), at: z.iso.datetime(), observations: z.array(z.strictObject({
  id: z.string(), tool: z.string(), view: z.string(), sections: z.array(z.string()),
  dataState: z.enum(["populated", "empty"]), status: z.enum(["PASS", "FAIL"]), notes: z.string(),
})) });

function assert(condition, message) { if (!condition) throw new Error(message); }
function sameKinds(actual, expected) { return new Set(actual).size === new Set(expected).size && actual.every((kind) => expected.includes(kind)) && expected.every((kind) => actual.includes(kind)); }
function verdict(item, observation) {
  if (!observation) return "PENDING";
  if (observation.blocked) return "BLOCKED";
  const allowed = observation.dataState === "empty" && emptySections[item.view]
    ? sameKinds(observation.sections, emptySections[item.view]) : sameKinds(observation.sections, item.sections);
  return observation.tool === item.expectedTool && observation.view === item.view && observation.widget === item.expectedWidget && allowed ? "PASS" : "FAIL";
}
function cell(value) { return String(value ?? "").replaceAll("|", "\\|").replaceAll("\n", " "); }

async function cases() {
  const entries = z.array(caseSchema).length(20).parse(JSON.parse(await readFile(casePath, "utf8")));
  assert(new Set(entries.map((item) => item.id)).size === 20, "Case IDs must be unique.");
  for (const view of views) assert(entries.filter((item) => item.view === view).length === 2, `${view} needs exactly two prompts.`);
  for (const item of entries) assert(item.tools[0] === item.expectedTool, `${item.id}: expected tool must be first in tools.`);
  return entries;
}
async function results() {
  try { return resultsSchema.parse(JSON.parse(await readFile(observationsPath, "utf8"))); }
  catch (error) {
    if (error?.code === "ENOENT") return { version: 1, observations: [] };
    throw error;
  }
}
async function saveResults(data) { await writeFile(observationsPath, JSON.stringify(data, null, 2) + "\n", "utf8"); }
async function connectorResults() {
  try { return connectorSchema.parse(JSON.parse(await readFile(connectorPath, "utf8"))); }
  catch (error) {
    if (error?.code === "ENOENT") return { observations: [] };
    throw error;
  }
}

function connectorVerdict(item, observation) {
  if (!observation) return "PENDING";
  const expected = observation.dataState === "empty" && emptySections[item.view] ? emptySections[item.view] : item.sections;
  return observation.status === "PASS" && observation.tool === item.expectedTool && observation.view === item.view && sameKinds(observation.sections, expected) ? "PASS" : "FAIL";
}

async function report(entries, data) {
  const byKey = new Map(data.observations.map((item) => [`${item.client}:${item.id}`, item]));
  const connector = await connectorResults();
  const connectorById = new Map(connector.observations.map((item) => [item.id, item]));
  assert(connectorById.size === connector.observations.length, "Connector case IDs must be unique.");
  const counts = Object.fromEntries(["claude", "chatgpt"].map((client) => [client, Object.fromEntries(["PASS", "FAIL", "BLOCKED", "PENDING"].map((status) => [status, entries.filter((item) => verdict(item, byKey.get(`${client}:${item.id}`)) === status).length]))]));
  const connectorCounts = Object.fromEntries(["PASS", "FAIL", "PENDING"].map((status) => [status, entries.filter((item) => connectorVerdict(item, connectorById.get(item.id)) === status).length]));
  const lines = ["# Step 20 dashboard client evaluation", "", "`sections` lists kinds; several KPI cards may appear. Claude manual screenshots are attributed to Claude by the user; some frames show “Ask ChatGPT”, so the client identity is not independently verified. ChatGPT manual observations include one prompt-driven case and 19 direct tool calls in this ChatGPT session. For those direct calls the evaluator supplied the view, and section kinds came from structured results; they do not prove automatic model selection or visual inspection of every section. App panel sessions opened. For draft, import, and report cases, a note-only empty state also passes the connector contract when this user has no owned record.", "", `Claude manual: ${Object.entries(counts.claude).map(([key, value]) => `${key} ${value}`).join(" · ")}`, `ChatGPT manual: ${Object.entries(counts.chatgpt).map(([key, value]) => `${key} ${value}`).join(" · ")}`, `ChatGPT connector: ${Object.entries(connectorCounts).map(([key, value]) => `${key} ${value}`).join(" · ")}`, "", "| ID | Prompt | Expected tool | Expected widget | View | Sections | Claude manual | ChatGPT manual | ChatGPT connector |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |"];
  for (const item of entries) lines.push(`| ${item.id} | ${cell(item.prompt)} | \`${item.expectedTool}\` | \`${item.expectedWidget}\` | \`${item.view}\` | ${item.sections.join(", ")} | ${verdict(item, byKey.get(`claude:${item.id}`))} | ${verdict(item, byKey.get(`chatgpt:${item.id}`))} | ${connectorVerdict(item, connectorById.get(item.id))} |`);
  lines.push("", "Connector call arguments, returned section kinds, data states and empty-state notes: [ChatGPT connector checks](dashboard-chatgpt-connector.md). The app opened panel sessions in this chat. The [screenshot review](dashboard-screenshot-review.md) records the user-reported Claude manual run, including the post-deploy correction to `overview-1`.", "", "## Recorded observations", "");
  for (const observation of data.observations) {
    const item = entries.find((candidate) => candidate.id === observation.id);
    assert(item, `Recorded observation has unknown case ${observation.id}.`);
    const evidence = observation.evidence?.startsWith("screenshots/") ? `[Screenshot](${observation.evidence})` : cell(observation.evidence || "—");
    lines.push(`### ${observation.client} · ${observation.id} · ${verdict(item, observation)}`, "", `Observed: tool \`${cell(observation.tool || "none")}\`, view \`${cell(observation.view || "none")}\`, widget \`${cell(observation.widget || "none")}\`, sections \`${cell(observation.sections.join(", ") || "none")}\`. Data: ${observation.dataState}.`, "", `Notes: ${cell(observation.blocked || observation.notes || "—")}`, `Evidence: ${evidence}`, "");
  }
  await writeFile(reportPath, lines.join("\n") + "\n", "utf8");
  return { ...counts, chatgptConnector: connectorCounts };
}

function options(args) {
  const parsed = {};
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index];
    assert(key?.startsWith("--") && args[index + 1] !== undefined, `Expected --name value, got ${key ?? "end of command"}.`);
    assert(!(key.slice(2) in parsed), `Duplicate option ${key}.`);
    parsed[key.slice(2)] = args[index + 1];
  }
  return parsed;
}
async function askMissing(values) {
  if (values.blocked || (values.tool !== undefined && values.view !== undefined && values.widget !== undefined && values.sections !== undefined)) return values;
  assert(process.stdin.isTTY, "For a noninteractive record, supply --tool, --view, --widget, and --sections (or --blocked reason).");
  const { createInterface } = await import("node:readline/promises");
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    for (const [key, label] of [["tool", "Observed tool name"], ["view", "Observed view argument"], ["widget", "Widget rendered? yes, no, or URI"], ["sections", "Visible section kinds, comma separated"], ["data", "Data state: populated or empty"], ["notes", "Notes"], ["evidence", "Screenshot path or conversation link (optional)"]]) {
      if (values[key] === undefined) values[key] = await prompt.question(`${label}: `);
    }
  } finally { prompt.close(); }
  return values;
}

async function main() {
  const entries = await cases();
  const command = process.argv[2] ?? "prepare";
  if (command === "check") { console.log(`PASS: ${entries.length} prompts, two per view, with an expected tool and widget.`); return; }
  if (command === "prepare") {
    const data = await results();
    if (!(await readFile(observationsPath, "utf8").then(() => true).catch((error) => { if (error.code === "ENOENT") return false; throw error; }))) await saveResults(data);
    await report(entries, data);
    console.log(`Prepared ${reportPath}. Existing observations were preserved.`);
    return;
  }
  if (command === "report") {
    const counts = await report(entries, await results());
    console.log(JSON.stringify(counts, null, 2));
    console.log(reportPath);
    return;
  }
  if (command === "next") {
    const client = process.argv[3];
    assert(client === "claude" || client === "chatgpt", "Use next claude or next chatgpt.");
    const data = await results();
    const next = entries.find((item) => !data.observations.some((entry) => entry.client === client && entry.id === item.id));
    if (!next) { console.log(`All ${entries.length} ${client} cases have observations.`); return; }
    console.log(`${next.id} · ${client}\nPrompt: ${next.prompt}\nExpected tool: ${next.expectedTool}\nExpected view: ${next.view}\nExpected widget: ${next.expectedWidget}\nExpected section kinds: ${next.sections.join(", ")}\nRecord: npm run eval:dashboard -- record ${client} ${next.id}`);
    return;
  }
  if (command === "record") {
    const client = process.argv[3];
    const id = process.argv[4];
    assert(client === "claude" || client === "chatgpt", "Use record claude <id> or record chatgpt <id>.");
    const item = entries.find((entry) => entry.id === id);
    assert(item, `Unknown case: ${id ?? "none"}.`);
    const data = await results();
    const prior = data.observations.findIndex((entry) => entry.client === client && entry.id === id);
    const values = await askMissing(options(process.argv.slice(5)));
    assert(prior < 0 || values.replace === "yes" || values["dry-run"] === "yes", "Observation already exists. Add --replace yes to overwrite it.");
    const allowedOptions = new Set(["tool", "view", "widget", "sections", "data", "blocked", "notes", "evidence", "replace", "dry-run"]);
    for (const key of Object.keys(values)) assert(allowedOptions.has(key), `Unknown option --${key}.`);
    const widget = values.widget === "yes" ? item.expectedWidget : values.widget === "no" || values.widget === "none" || !values.widget ? null : values.widget;
    const dataState = values.data || "populated";
    assert(dataState === "populated" || dataState === "empty", "--data must be populated or empty.");
    const sections = (values.sections ?? "").split(",").map((part) => part.trim()).filter(Boolean);
    for (const section of sections) assert(kinds.includes(section), `Unknown section kind: ${section}.`);
    const observation = observationSchema.parse({ client, id, tool: values.tool ?? "", view: values.view ?? "", widget, sections, dataState,
      blocked: values.blocked ?? "", notes: values.notes ?? "", evidence: values.evidence ?? "", at: new Date().toISOString() });
    if (values["dry-run"] === "yes") { console.log(`${client} ${id}: ${verdict(item, observation)} (dry run; nothing saved).`); return; }
    if (prior >= 0) data.observations[prior] = observation;
    else data.observations.push(observation);
    await saveResults(data);
    await report(entries, data);
    console.log(`${client} ${id}: ${verdict(item, observation)}. Saved to ${reportPath}`);
    return;
  }
  throw new Error("Use check, prepare, next <client>, record <client> <id>, or report.");
}

main().catch((error) => { console.error(error instanceof Error ? error.message : "Dashboard evaluation failed."); process.exitCode = 1; });
