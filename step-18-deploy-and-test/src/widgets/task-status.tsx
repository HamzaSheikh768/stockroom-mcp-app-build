/// <reference lib="dom" />
import "./styles.css";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useMcpApp, formatUsd, type ToolResult } from "./use-mcp-app";
import { WidgetIcon } from "./icons";
import { needsPollingFallback, pollingProposal, type ReportProposal } from "./report-fallback";

type ReportStatus = "queued" | "running" | "awaiting_approval" | "approval_delivery_pending" | "published"
  | "refused" | "approval_timed_out" | "failed" | "awaiting_input" | "cancelled";
type Dimension = "month" | "product" | "customer";
type ResultRow = { id: string; label: string; total: string };
type ReportResult = {
  runId: string;
  status: ReportStatus;
  currentStep: string;
  year: number;
  error: string | null;
  summary: { revenueUsd: string; monthCount: number; productCount: number; customerCount: number } | null;
  results?: ResultRow[];
  dimension?: Dimension | null;
  page?: number | null;
  nextPage?: number | null;
  message: string;
};

// Why: Only these states stop the poll; everything else may still move forward on the server.
const TERMINAL = new Set<ReportStatus>(["published", "refused", "approval_timed_out", "failed", "cancelled"]);
const POLL_MS = 5000;

// The Workflow's durable steps, in the order the report moves through them.
const STEPS = [
  { stage: "queued", label: "Queued" },
  { stage: "read-year-orders-in-pages", label: "Read orders" },
  { stage: "compute-month-product-customer-totals", label: "Compute totals" },
  { stage: "save-report-to-neon", label: "Save report" },
  { stage: "wait-for-report-approval", label: "Admin approval" },
  { stage: "publish-approved-report", label: "Publish" },
];

// Some report stages are aliases of a step, or happen before the first step runs.
const STAGE_ALIASES: Record<string, string> = {
  "wait-for-large-report-confirmation": "queued",
  approval_delivery_pending: "wait-for-report-approval",
  published: "publish-approved-report",
};

function asReport(result: ToolResult | null): ReportResult | null {
  const sc = result?.structuredContent as ReportResult | undefined;
  if (sc && typeof sc.status === "string" && typeof sc.runId === "string") return sc;
  return null;
}

// Why: A task tool returns { resultType: "task", taskId, status } rather than structuredContent.
// Does: Reads the task ID from either shape so the widget can poll the same report run.
function taskIdFrom(result: ToolResult | null): string | null {
  const raw = result as unknown as Record<string, unknown> | null;
  if (raw && typeof raw.taskId === "string") return raw.taskId;
  const sc = raw?.structuredContent as Record<string, unknown> | undefined;
  if (sc && typeof sc.taskId === "string") return sc.taskId;
  if (sc && typeof sc.runId === "string") return sc.runId;
  return null;
}

function stepIndex(status: ReportStatus, currentStep: string): number {
  if (status === "published") return STEPS.length;
  const stage = STAGE_ALIASES[currentStep] ?? currentStep;
  const index = STEPS.findIndex((step) => step.stage === stage);
  if (index >= 0) return index;
  // A report already computing or waiting to publish has passed the steps before its status.
  if (status === "awaiting_approval" || status === "approval_delivery_pending") return STEPS.length - 2;
  if (status === "running") return 1;
  return 0;
}

function statusLabel(status: ReportStatus): string {
  if (status === "published") return "Complete";
  if (status === "awaiting_input") return "Needs your input";
  if (status === "failed" || status === "refused" || status === "approval_timed_out" || status === "cancelled") return "Stopped";
  if (status === "awaiting_approval" || status === "approval_delivery_pending") return "Awaiting approval";
  return "Working";
}

function TaskStatus() {
  const { app, connected, error, toolResult, callTool } = useMcpApp("task-status");
  const [taskId, setTaskId] = useState<string | null>(null);
  const [report, setReport] = useState<ReportResult | null>(null);
  const [dimension, setDimension] = useState<Dimension>("month");
  const [page, setPage] = useState(1);
  const [err, setErr] = useState<string | null>(null);
  const [polling, setPolling] = useState(false);
  const [lastChecked, setLastChecked] = useState<string>("");
  const [confirmationWord, setConfirmationWord] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [fallbackProposal, setFallbackProposal] = useState<ReportProposal | null>(null);
  const [fallbackNotice, setFallbackNotice] = useState(false);
  const statusRef = useRef<HTMLDivElement>(null);
  // Why: useMcpApp builds a new callTool wrapper each render; a ref keeps the poll loop from restarting.
  const callToolRef = useRef(callTool);
  useEffect(() => { callToolRef.current = callTool; }, [callTool]);

  useEffect(() => {
    setFallbackProposal(null);
    setFallbackNotice(false);
    const id = taskIdFrom(toolResult);
    if (id) {
      setTaskId(id);
      setErr(null);
    } else if (toolResult?.isError) {
      setErr(toolResult.content?.find((item) => item.type === "text")?.text ?? "The report task could not be started.");
    } else if ((toolResult?.structuredContent as ReportProposal | undefined)?.status === "confirmation_required") {
      setErr(null);
    }
  }, [toolResult]);

  // Why: The widget cannot call tasks/get directly, so it polls the step 13 status tool with the task ID.
  // Does: Repeats every few seconds until the report is finished or stopped, then shows the saved report.
  useEffect(() => {
    if (!taskId || !connected) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = async () => {
      setPolling(true);
      try {
        const res = await callToolRef.current<ToolResult>("get_report_status", { runId: taskId, dimension, page });
        if (stopped) return;
        const data = asReport(res);
        if (!data) {
          setErr("The server returned an unexpected report status.");
          timer = setTimeout(() => { void tick(); }, POLL_MS * 2);
          return;
        }
        setReport(data);
        setErr(null);
        setLastChecked(new Date().toLocaleTimeString());
        if (!TERMINAL.has(data.status)) timer = setTimeout(() => { void tick(); }, POLL_MS);
      } catch (e) {
        if (stopped) return;
        setErr(e instanceof Error ? e.message : String(e));
        // A transient network failure should not stop a still-running task from being followed.
        timer = setTimeout(() => { void tick(); }, POLL_MS * 2);
      } finally {
        if (!stopped) setPolling(false);
      }
    };

    void tick();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [taskId, connected, dimension, page]);

  const currentIndex = report ? stepIndex(report.status, report.currentStep) : -1;
  const published = report?.status === "published";
  const stopped = report ? ["failed", "refused", "approval_timed_out", "cancelled"].includes(report.status) : false;
  const summary = report?.summary ?? null;
  const rows = published ? report?.results ?? [] : [];
  const proposal = (fallbackProposal ?? toolResult?.structuredContent) as ReportProposal | undefined;
  const awaitingConfirmation = !taskId && proposal?.status === "confirmation_required";
  const reviewed = awaitingConfirmation ? proposal?.reviewedReport : undefined;
  const canConfirm = Boolean(app && connected && !confirming && reviewed && proposal?.confirmationToken && confirmationWord === "GENERATE");

  async function confirmReport() {
    if (!canConfirm || !app || !reviewed || !proposal?.confirmationToken) return;
    if (reviewed.tool !== "generate_sales_report" && reviewed.tool !== "start_sales_report") return;
    setConfirming(true);
    setErr(null);
    try {
      const result = await app.callServerTool({ name: reviewed.tool, arguments: {
        year: reviewed.year, idempotencyKey: reviewed.idempotencyKey,
        __approvalToken: proposal.confirmationToken, __approvalWord: confirmationWord,
      } }) as ToolResult;
      const id = taskIdFrom(result);
      if (!result.isError && id) {
        setTaskId(id);
        setFallbackNotice(false);
      } else if (needsPollingFallback(result, reviewed.tool)) {
        // The first confirmation was consumed by the Tasks-only tool, which made no report.
        // Fetch a fresh, separately confirmed proposal for the portable polling tool.
        const next = await app.callServerTool({ name: "start_sales_report", arguments: {
          year: reviewed.year, idempotencyKey: reviewed.idempotencyKey,
        } }) as ToolResult;
        const fallback = pollingProposal(next, reviewed);
        if (fallback) {
          setFallbackProposal(fallback);
          setFallbackNotice(true);
        } else {
          setErr(next.content?.find((item) => item.type === "text")?.text ??
            "The polling report could not be prepared. Ask to use start_sales_report with the same idempotency key.");
        }
      } else setErr(result.content?.find((item) => item.type === "text")?.text ?? "The server did not return a report ID.");
    } catch (cause) {
      setErr(cause instanceof Error ? cause.message : "The report could not be started.");
    } finally {
      setConfirmationWord("");
      setConfirming(false);
    }
  }

  function changeDimension(next: Dimension) {
    setDimension(next);
    setPage(1);
  }

  return (
    <main className="stack" aria-label="Sales report task">
      <div className="row space-between">
        <div className="widget-title">
          <span className="widget-title-icon is-active"><WidgetIcon name="chart" size={22} /></span>
          <div>
            <h1>Sales report</h1>
            <p className="muted" style={{ margin: "2px 0 0" }}>
              This view checks report progress every few seconds.
            </p>
          </div>
        </div>
        <span className="pill">{report ? statusLabel(report.status) : taskId ? "Starting" : "Waiting"}</span>
      </div>

      {error ? <div className="error" role="alert">Widget connection error: {error}</div> : null}
      {err ? <div className="error" role="alert">{err}</div> : null}
      {fallbackNotice ? <p role="status">This client does not support MCP Tasks. Review the pollable report below and confirm it to start.</p> : null}

      <div className="status" aria-live="polite" aria-busy={polling} tabIndex={-1} ref={statusRef}>
        {report
          ? `${report.message}${report.currentStep ? ` Current step: ${report.currentStep}.` : ""}`
          : taskId
            ? "Waiting for the first status update…"
            : awaitingConfirmation ? "Review the report before starting it." : "Start a sales report to watch its progress here."}
      </div>

      {reviewed ? <section className="card stack" aria-label="Confirm report generation">
        <h2>{fallbackNotice ? "Confirm pollable report" : "Confirm report generation"}</h2>
        <p>Report year {reviewed.year} · Request key {reviewed.idempotencyKey}</p>
        <label className="field">Type GENERATE to confirm<input autoComplete="off" value={confirmationWord}
          onChange={(event) => setConfirmationWord(event.target.value)} /></label>
        <button className="primary" disabled={!canConfirm} onClick={() => { void confirmReport(); }}>
          {confirming ? "Starting…" : "Confirm and start report"}
        </button>
      </section> : awaitingConfirmation ? <p className="muted">The report proposal is incomplete. Ask for a fresh report proposal in this conversation.</p> : null}

      <section className="card" aria-label="Report progress">
        <div className="row space-between">
          <h2>Progress</h2>
          <span className="muted" style={{ fontSize: 12 }}>{lastChecked ? `Checked ${lastChecked}` : ""}</span>
        </div>
        <ol className="task-steps">
          {STEPS.map((step, index) => {
            const done = currentIndex > index || published;
            const current = currentIndex === index && !published;
            return (
              <li key={step.stage} className={`task-step${done ? " is-done" : ""}${current ? " is-current" : ""}`}>
                <span className="task-step-dot" aria-hidden="true">{done ? "✓" : index + 1}</span>
                <span>{step.label}</span>
                <span className="sr-only">{done ? " (done)" : current ? " (current step)" : " (pending)"}</span>
              </li>
            );
          })}
        </ol>
        {report ? (
          <p className="muted" style={{ margin: "8px 0 0", fontSize: 12 }}>
            Report year {report.year} · Run <span className="mono">{report.runId}</span>
          </p>
        ) : null}
      </section>

      {report?.status === "awaiting_input" ? (
        <div className="banner" role="status">
          This report is large, so the task is waiting in <strong>input_required</strong>. Confirming the form in the
          conversation lets it continue; declining or cancelling stops it.
        </div>
      ) : null}

      {report?.status === "awaiting_approval" || report?.status === "approval_delivery_pending" ? (
        <div className="banner" role="status">
          The report is ready and waits for a company admin to approve it with <span className="mono">approve_report</span>.
        </div>
      ) : null}

      {stopped ? (
        <div className="error" role="alert">
          {report?.error ?? report?.message ?? "The report stopped before it finished."}
        </div>
      ) : null}

      {published && summary ? (
        <>
          <div className="summary-grid">
            <div className="metric"><div className="label">Revenue (USD)</div><div className="value">{formatUsd(summary.revenueUsd)}</div></div>
            <div className="metric"><div className="label">Months</div><div className="value">{summary.monthCount}</div></div>
            <div className="metric"><div className="label">Products</div><div className="value">{summary.productCount}</div></div>
            <div className="metric"><div className="label">Customers</div><div className="value">{summary.customerCount}</div></div>
          </div>

          <div className="card">
            <div className="row space-between">
              <h2>Finished report</h2>
              <div className="row" role="group" aria-label="Report dimension">
                {(["month", "product", "customer"] as Dimension[]).map((option) => (
                  <button
                    key={option}
                    className={dimension === option ? "primary" : ""}
                    aria-pressed={dimension === option}
                    onClick={() => changeDimension(option)}
                  >
                    {option[0]!.toUpperCase() + option.slice(1)}
                  </button>
                ))}
              </div>
            </div>

            <div className="table-wrap" style={{ marginTop: 10 }}>
              <table>
                <caption className="sr-only">Sales report by {dimension}</caption>
                <thead>
                  <tr><th>Label</th><th>ID</th><th className="num">Total (USD)</th></tr>
                </thead>
                <tbody>
                  {rows.length === 0 ? (
                    <tr><td colSpan={3} className="muted">{polling ? "Loading…" : "No report rows."}</td></tr>
                  ) : rows.map((row) => (
                    <tr key={row.id}>
                      <td>{row.label}</td>
                      <td className="mono" style={{ fontSize: 11 }}>{row.id}</td>
                      <td className="num">${row.total}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="row space-between" style={{ marginTop: 10 }}>
              <span className="muted" style={{ fontSize: 12 }}>Page {report?.page ?? page}</span>
              <div className="row">
                <button onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={page <= 1}>Previous</button>
                <button onClick={() => setPage((value) => value + 1)} disabled={!report?.nextPage}>Next</button>
              </div>
            </div>
          </div>
        </>
      ) : null}

      {published && !summary ? (
        <div className="banner" role="status">
          The task finished, but the saved report summary was not available. Check <span className="mono">get_report_status</span>.
        </div>
      ) : null}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<TaskStatus />);
