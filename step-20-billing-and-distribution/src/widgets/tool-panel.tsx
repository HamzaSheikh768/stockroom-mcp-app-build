/// <reference lib="dom" />
import "./styles.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useMcpApp, type ToolResult } from "./use-mcp-app";
import { WidgetIcon } from "./icons";
import { SafeText } from "./safe-text";
import { toolUiConfigs, type ToolUiName } from "../tool-ui-config";

declare const __STOCKROOM_LISTING__: boolean;

type Field = { key: string; label: string; kind?: "text" | "number" | "email" | "date" | "textarea" | "select"; placeholder?: string; options?: readonly string[] };
type Config = { title: string; group: string; icon: "cart" | "chart" | "plus" | "user" | "box" | "document"; mode: "output" | "form" | "confirm"; fields: readonly Field[] };

// Why: Each added app needs to show structured MCP output safely, including arrays from every tool family.
// Kyun: Har naye app ko har tool family ki structured MCP output mehfooz tareeqay se dikhani chahiye.
// Does: Renders primitive values, nested data, and row arrays as readable text or tables using React escaping.
// Kya karta hai: Primitive values, nested data aur row arrays ko React escaping se parhne layak text ya table banata hai.
// If removed: Results may be unreadable or unsafe to insert as HTML.
// Agar hata dein: Results parhna mushkil ya HTML ke taur par insert karna unsafe ho sakta hai.
function ResultView({ value }: { value: unknown }) {
  if (value === null || value === undefined) return <p className="muted">No result yet.</p>;
  if (typeof value !== "object") return <p>{String(value)}</p>;
  if (Array.isArray(value)) {
    if (!value.length) return <p className="muted">No rows to show.</p>;
    if (value.every((item) => typeof item === "object" && item !== null && !Array.isArray(item))) {
      const rows = value as Record<string, unknown>[];
      const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))].slice(0, 8);
      return <div className="table-wrap"><table><thead><tr>{keys.map((key) => <th key={key}>{key}</th>)}</tr></thead><tbody>{rows.slice(0, 50).map((row, index) => <tr key={index}>{keys.map((key) => <td key={key}><ResultCell value={row[key]} /></td>)}</tr>)}</tbody></table></div>;
    }
    return <ul className="tool-list">{value.slice(0, 50).map((item, index) => <li key={index}><ResultView value={item} /></li>)}</ul>;
  }
  const entries = Object.entries(value as Record<string, unknown>);
  const rowList = entries.find(([key, item]) => /^(rows|members|companies|invitations|passages|products|results|tables|items|lines|failureSummary|failedRows)$/.test(key) && Array.isArray(item));
  return <div className="stack tool-result">{entries.filter(([key]) => key !== rowList?.[0]).map(([key, item]) => <div className="tool-kv" key={key}><span className="muted">{key.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`)}</span><strong><ResultCell value={item} /></strong></div>)}{rowList ? <section className="card stack"><h2>{rowList[0].replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`)}</h2><ResultView value={rowList[1]} /></section> : null}</div>;
}

function ResultCell({ value }: { value: unknown }) {
  if (value === null || value === undefined || value === "") return <span className="muted">—</span>;
  if (typeof value === "object") return <code className="tool-json">{JSON.stringify(value)}</code>;
  return <span><SafeText value={value} /></span>;
}

function PlanView({ value, openExternal }: { value: Record<string, unknown>; openExternal: (url: string) => Promise<void> }) {
  const limits = value.limits as Record<string, number> | undefined;
  const usage = value.usage as Record<string, number> | undefined;
  const upgradeUrl = typeof value.upgradeUrl === "string" ? value.upgradeUrl : "";
  return <div className="stack"><h2>{String(value.plan ?? "Unknown")} plan · ${String(value.monthlyPriceUsd ?? 0)}/month</h2>
    {limits && usage ? <div className="tool-result">{(["calls", "dailyCalls", "searches", "imports", "reports"] as const).map((key) =>
      <div className="tool-kv" key={key}><span>{key === "dailyCalls" ? "Calls today" : `${key} this UTC month`}</span>
        <strong>{usage[key] ?? 0} / {limits[key] ?? 0}</strong></div>)}</div> : null}
    <p className="muted">The selected company owns this usage. Only an admin can request an upgrade.</p>
    {upgradeUrl.startsWith("https://") ? <button className="primary" onClick={() => void openExternal(upgradeUrl)}>View plans outside chat</button> : null}
  </div>;
}

function parseField(field: Field, value: string): unknown {
  if (!value.trim()) return undefined;
  if (field.kind === "number") return Number(value);
  if (field.kind === "textarea" && (field.key === "items" || field.key === "signOffSteps")) {
    if (field.key === "signOffSteps") return value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
    return JSON.parse(value);
  }
  return value;
}

// Why: One MCP App renderer keeps the new tool screens on the existing order widgets' CSS and icons.
// Kyun: Aik MCP App renderer naye tool screens ko purane order widgets ke CSS aur icons jaisa rakhta hai.
// Does: Loads the matching server tool, reuses its incoming arguments, and renders a typed form plus result panel.
// Kya karta hai: Sahi server tool load karta, aane wale arguments dikhata aur typed form aur result panel banata hai.
// If removed: The new UI resources render blank and cannot call their server tools.
// Agar hata dein: Naye UI resources khaali rahenge aur server tools call nahi kar sakenge.
function ToolPanel({ name }: { name: ToolUiName }) {
  const config = toolUiConfigs[name] as Config;
  const { connected, error, toolResult, toolInput, callTool, openExternal } = useMcpApp(`tool-${name}`);
  const [values, setValues] = useState<Record<string, string>>({});
  const [result, setResult] = useState<ToolResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [callError, setCallError] = useState("");
  const [approved, setApproved] = useState(false);
  const [confirmationWord, setConfirmationWord] = useState("");
  const statusRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (toolInput && typeof toolInput === "object" && !Array.isArray(toolInput)) {
      const input = toolInput as Record<string, unknown>;
      setValues((current) => Object.fromEntries(config.fields.map((field) => {
        const incoming = input[field.key];
        const shown = incoming === undefined ? current[field.key] : field.key === "items" || field.key === "signOffSteps"
          ? Array.isArray(incoming) ? JSON.stringify(incoming, null, 2) : String(incoming)
          : String(incoming);
        return [field.key, shown ?? ""];
      })));
    }
  }, [toolInput, name]);
  useEffect(() => {
    if (!toolResult) return;
    setResult(toolResult);
    const proposal = toolResult.structuredContent as { reviewedCustomer?: Record<string, string> } | undefined;
    if (name === "create_customer" && proposal?.reviewedCustomer) setValues(proposal.reviewedCustomer);
    if (toolResult.isError) setCallError(toolResult.content?.find((item) => item.type === "text")?.text ?? "The server reported an error.");
    else setCallError("");
  }, [toolResult, name]);

  const input = useMemo(() => {
    const output: Record<string, unknown> = {};
    for (const field of config.fields) {
      try {
        const value = parseField(field, values[field.key] ?? "");
        if (value !== undefined) output[field.key] = value;
      } catch {
        // An invalid JSON field stays visible for the caller to correct before invoking the tool.
      }
    }
    if (name === "start_sales_report" && !output.idempotencyKey) output.idempotencyKey = crypto.randomUUID();
    return output;
  }, [config.fields, name, values]);
  const policyAwaitingConfirmation = name === "add_policy_document" &&
    (result?.structuredContent as { status?: string } | undefined)?.status === "confirmation_required";
  const awaitingConfirmation = (result?.structuredContent as { status?: string } | undefined)?.status === "confirmation_required";
  const confirmationToken = (result?.structuredContent as { confirmationToken?: string } | undefined)?.confirmationToken;
  const proposal = result?.structuredContent as {
    confirmationWord?: string; message?: string; reviewedApproval?: { runId?: unknown };
  } | undefined;
  const prompt = proposal?.message ?? result?.content?.map((item) => item.type === "text" ? item.text : "").join(" ");
  const requiredWord = proposal?.confirmationWord ?? prompt?.match(/\bType ([A-Z]{2,16}) to confirm\b/)?.[1] ?? "";
  const wordApprovalPending = awaitingConfirmation;
  const importProposal = name === "bulk_import_orders" && awaitingConfirmation
    ? result?._meta?.reviewedImport as { csv?: unknown; idempotencyKey?: unknown } | undefined : undefined;
  const reviewedImport = typeof importProposal?.csv === "string" && typeof importProposal.idempotencyKey === "string"
    ? { csv: importProposal.csv, idempotencyKey: importProposal.idempotencyKey } : undefined;
  const reviewedRunId = name === "approve_report" && awaitingConfirmation ? proposal?.reviewedApproval?.runId : undefined;
  const policyProposal = policyAwaitingConfirmation ? result?._meta?.reviewedPolicy as Record<string, unknown> | undefined : undefined;
  const reviewedPolicy = typeof policyProposal?.documentId === "string" && typeof policyProposal.title === "string" &&
    typeof policyProposal.content === "string" && policyProposal.audience === "all_members"
    ? { documentId: policyProposal.documentId, title: policyProposal.title, content: policyProposal.content, audience: policyProposal.audience }
    : undefined;
  const reviewedFields: Record<string, string> | undefined = typeof reviewedRunId === "string"
    ? { runId: reviewedRunId } : reviewedImport ?? reviewedPolicy;
  const importArgsReady = name !== "bulk_import_orders" || Boolean(reviewedImport ?? (input.csv && input.idempotencyKey));
  const policyArgsReady = !policyAwaitingConfirmation || Boolean(reviewedPolicy ?? (input.documentId && input.title && input.content && input.audience === "all_members"));
  const wordApprovalReady = Boolean(confirmationToken && requiredWord && confirmationWord === requiredWord && importArgsReady && policyArgsReady);

  async function run() {
    if (!connected || busy || (config.mode === "confirm" && !approved)) return;
    if (wordApprovalPending && !wordApprovalReady) return;
    setBusy(true); setMessage(`${config.title}…`);
    setCallError("");
    try {
      const args = policyAwaitingConfirmation
        ? { ...(reviewedPolicy ?? input), confirmationToken, confirmation: confirmationWord }
        : awaitingConfirmation
          ? { ...(reviewedFields ?? input), __approvalToken: confirmationToken, __approvalWord: confirmationWord }
          : input;
      const next = await callTool<ToolResult>(name, args);
      setResult(next);
      const nextStatus = (next.structuredContent as { status?: string } | undefined)?.status;
      const nextProposal = next.structuredContent as { confirmationWord?: string } | undefined;
      setMessage(nextStatus === "confirmation_required" ? `Review the server proposal, then type ${nextProposal?.confirmationWord || "the requested word"} below to confirm.` : "Done. The server response is shown below.");
      setApproved(false);
      setConfirmationWord("");
    } catch (cause) {
      const text = cause instanceof Error ? cause.message : "The tool call failed.";
      setCallError(text); setMessage("The server did not complete this action.");
    } finally {
      setBusy(false);
      setTimeout(() => statusRef.current?.focus(), 0);
    }
  }

  const buttonLabel = config.mode === "output" ? "Confirm and refresh" : config.mode === "confirm" ? "Confirm and continue" : "Confirm and run tool";
  const confirmationInput = awaitingConfirmation
    ? <label className="field">Type {requiredWord || "the requested confirmation word"} to confirm<input value={confirmationWord} onChange={(event) => setConfirmationWord(event.target.value)} autoComplete="off" /></label>
    : null;
  return <main className="stack tool-panel" aria-label={`${config.title} app`}>
    <div className="row space-between">
      <div className="widget-title"><span className="widget-title-icon is-active"><WidgetIcon name={config.icon} size={22} /></span><div><span className="tool-eyebrow">{config.group}</span><h1>{config.title}</h1><p className="muted" style={{ margin: "2px 0 0" }}>Selected company · server checks your access</p></div></div>
      <span className="pill">{connected ? "Connected" : "Connecting"}</span>
    </div>
    {error ? <div className="error" role="alert">Widget connection error: {error}</div> : null}
    <div className="status" aria-live="polite" aria-busy={busy} tabIndex={-1} ref={statusRef}>{message}</div>
    {config.fields.length ? <section className="card stack" aria-label="Tool inputs">
      <h2 className="section-title"><span className="section-title-icon"><WidgetIcon name="document" size={17} /></span>Inputs</h2>
      <div className="tool-fields">{config.fields.map((field) => {
        const reviewedValue = reviewedFields?.[field.key];
        const value = reviewedValue ?? values[field.key] ?? "";
        return <div className="field" key={field.key}>
        <label htmlFor={`tool-${field.key}`}>{field.label}</label>
        {field.kind === "textarea" ? <textarea id={`tool-${field.key}`} rows={field.key === "csv" || field.key === "content" ? 8 : 4} value={value} readOnly={reviewedValue !== undefined} placeholder={field.placeholder} onChange={(event) => setValues({ ...values, [field.key]: event.target.value })} />
          : field.kind === "select" ? <select id={`tool-${field.key}`} value={value} disabled={reviewedValue !== undefined} onChange={(event) => setValues({ ...values, [field.key]: event.target.value })}><option value="">Choose…</option>{field.options?.map((option) => <option key={option} value={option}>{option}</option>)}</select>
            : <input id={`tool-${field.key}`} type={field.kind === "number" ? "number" : field.kind === "email" ? "email" : field.kind === "date" ? "date" : "text"} value={value} readOnly={reviewedValue !== undefined} placeholder={field.placeholder} onChange={(event) => setValues({ ...values, [field.key]: event.target.value })} />}
        </div>;
      })}</div>
      {config.mode === "confirm"
        ? <label className="tool-confirm"><input type="checkbox" checked={approved} onChange={(event) => setApproved(event.target.checked)} /> I reviewed these inputs and explicitly approve this action.</label> : null}
      {confirmationInput}
      <div className="row"><button className="primary" onClick={run} disabled={!connected || busy || (config.mode === "confirm" && !approved) || (wordApprovalPending && !wordApprovalReady)}>{busy ? "Working…" : policyAwaitingConfirmation ? "Confirm and publish" : wordApprovalPending ? "Confirm and continue" : buttonLabel}</button>{name === "start_sales_report" ? <span className="muted">A retry uses the same generated request key.</span> : null}</div>
    </section> : <section className="card stack"><div className="row space-between"><div><h2>{config.mode === "confirm" ? "Confirm this action" : "Company scoped"}</h2><p className="muted">The server uses the company in your signed-in connection.</p></div></div>
      {confirmationInput}
      {config.mode === "confirm" ? <label className="tool-confirm"><input type="checkbox" checked={approved} onChange={(event) => setApproved(event.target.checked)} /> I reviewed this action and explicitly want to continue.</label> : null}
      <div><button className="primary" onClick={run} disabled={!connected || busy || (config.mode === "confirm" && !approved) || (wordApprovalPending && !wordApprovalReady)}>{busy ? "Working…" : awaitingConfirmation ? "Confirm action" : buttonLabel}</button></div>
    </section>}
    <section className="card stack" aria-label="Tool response"><div className="row space-between"><h2 className="section-title"><span className="section-title-icon"><WidgetIcon name="chart" size={17} /></span>Response</h2>{result?.isError ? <span className="pill">Needs attention</span> : result ? <span className="pill">Latest result</span> : null}</div>
      {callError ? <div className="error" role="alert">{callError}</div> : null}
      {awaitingConfirmation ? <p><SafeText value={prompt ?? "Review the inputs before confirming."} /></p> : !__STOCKROOM_LISTING__ && name === "get_my_plan" && result?.structuredContent && typeof result.structuredContent === "object" ? <PlanView value={result.structuredContent as Record<string, unknown>} openExternal={openExternal} /> : result?.structuredContent !== undefined ? <ResultView value={result.structuredContent} /> : result?.content?.length ? <ResultView value={result.content.filter((item) => item.type === "text").map((item) => item.text ?? "")} /> : <p className="muted">Tool output will appear here.</p>}
    </section>
  </main>;
}

const element = document.getElementById("root");
if (element) {
  const name = document.querySelector<HTMLMetaElement>('meta[name="stockroom-tool"]')?.content as ToolUiName | undefined;
  if (name && name in toolUiConfigs) createRoot(element).render(<ToolPanel name={name} />);
  else element.textContent = "Tool view is unavailable.";
}
