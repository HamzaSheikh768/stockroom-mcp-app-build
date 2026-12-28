/// <reference lib="dom" />
import "./styles.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useMcpApp, formatUsd, type ToolResult } from "./use-mcp-app";
import { WidgetIcon } from "./icons";
import { SafeText } from "./safe-text";

type SummaryRow = { id: string; label: string; total: string };
type SummaryResult = { by?: "month" | "product" | "customer"; rows?: SummaryRow[] };

function asSummary(result: ToolResult | null): SummaryResult | null {
  const sc = result?.structuredContent as SummaryResult | undefined;
  if (sc && Array.isArray(sc.rows)) return sc;
  return null;
}

function SalesChart() {
  const { connected, error, toolResult, toolInput, callTool } = useMcpApp("sales-chart");
  const [data, setData] = useState<SummaryResult | null>(null);
  const [by, setBy] = useState<"month" | "product" | "customer">("month");
  const [start, setStart] = useState("2026-12-01");
  const [end, setEnd] = useState("2027-01-01");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const statusRef = useRef<HTMLDivElement>(null);

  useEffect(() => { const d = asSummary(toolResult); if (d) { setData(d); if (d.by) setBy(d.by); } }, [toolResult]);
  useEffect(() => {
    const input = toolInput as Record<string, unknown> | null;
    if (!input) return;
    if (input.by === "month" || input.by === "product" || input.by === "customer") setBy(input.by);
    if (typeof input.start === "string") setStart(input.start);
    if (typeof input.end === "string") setEnd(input.end);
  }, [toolInput]);

  async function load() {
    setBusy(true); setErr(null); setStatus("Loading sales summary…");
    try {
      const res = await callTool<ToolResult>("get_sales_summary", { by, start, end });
      const d = asSummary(res);
      if (d) { setData(d); setStatus(`Loaded ${d.rows?.length ?? 0} rows.`); }
      else setStatus("No summary data returned.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setStatus("Could not load sales summary.");
    } finally {
      setBusy(false);
      setTimeout(() => statusRef.current?.focus(), 0);
    }
  }

  const rows = data?.rows ?? [];
  const max = useMemo(() => Math.max(0, ...rows.map((r) => Number(r.total) || 0)), [rows]);
  const total = useMemo(() => rows.reduce((s, r) => s + (Number(r.total) || 0), 0), [rows]);

  const chartW = 640;
  const chartH = 220;
  const pad = { top: 10, right: 12, bottom: 34, left: 56 };
  const innerW = chartW - pad.left - pad.right;
  const innerH = chartH - pad.top - pad.bottom;
  const barGap = 6;
  const barW = rows.length > 0 ? Math.max(8, (innerW - barGap * (rows.length - 1)) / rows.length) : innerW;

  return (
    <main className="stack" aria-label="Sales chart">
      <div className="row space-between">
        <div className="widget-title">
          <span className="widget-title-icon"><WidgetIcon name="chart" size={22} /></span>
          <div>
            <h1>Sales summary</h1>
            <p className="muted" style={{ margin: "2px 0 0" }}>Totals in USD for the selected company. Dates are UTC.</p>
          </div>
        </div>
        <span className="pill">{rows.length} rows</span>
      </div>

      <div className="toolbar" aria-label="Summary controls">
        <div className="field">
          <label htmlFor="by">Group by</label>
          <select id="by" value={by} onChange={(e) => setBy(e.target.value as typeof by)}>
            <option value="month">Month</option>
            <option value="product">Product</option>
            <option value="customer">Customer</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="start">Start (UTC, inclusive)</label>
          <input id="start" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="end">End (UTC, exclusive)</label>
          <input id="end" type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
        </div>
        <div>
          <button className="primary" onClick={load} disabled={!connected || busy}>Confirm and load summary</button>
        </div>
      </div>

      {error ? <div className="error" role="alert">Widget connection error: {error}</div> : null}
      {err ? <div className="error" role="alert">{err}</div> : null}
      <div className="status" aria-live="polite" aria-busy={busy} tabIndex={-1} ref={statusRef}>{status}</div>

      <div className="summary-grid">
        <div className="metric"><div className="label">Rows</div><div className="value">{rows.length}</div></div>
        <div className="metric"><div className="label">Total (USD)</div><div className="value">{formatUsd(total)}</div></div>
        <div className="metric"><div className="label">Grouped by</div><div className="value" style={{ fontSize: 16 }}>{data?.by ?? by}</div></div>
      </div>

      <div className="chart-wrap">
        <h2 style={{ marginBottom: 8 }}>Chart</h2>
        {rows.length === 0 ? <p className="muted">No data to chart.</p> : (
          <svg className="chart" viewBox={`0 0 ${chartW} ${chartH}`} role="img" aria-label={`Bar chart of sales totals by ${data?.by ?? by}`}>
            <title>Sales totals by {data?.by ?? by}</title>
            <line x1={pad.left} y1={pad.top} x2={pad.left} y2={pad.top + innerH} stroke="currentColor" strokeOpacity="0.25" />
            <line x1={pad.left} y1={pad.top + innerH} x2={pad.left + innerW} y2={pad.top + innerH} stroke="currentColor" strokeOpacity="0.25" />
            {max > 0 ? [0, 0.25, 0.5, 0.75, 1].map((t) => {
              const y = pad.top + innerH - t * innerH;
              const val = max * t;
              return (
                <g key={t}>
                  <line x1={pad.left} x2={pad.left + innerW} y1={y} y2={y} stroke="currentColor" strokeOpacity="0.08" />
                  <text x={pad.left - 6} y={y + 4} textAnchor="end" fontSize="10" fill="currentColor" opacity="0.7">{Math.round(val).toLocaleString("en-US")}</text>
                </g>
              );
            }) : null}
            {rows.map((r, i) => {
              const v = Number(r.total) || 0;
              const h = max > 0 ? (v / max) * innerH : 0;
              const x = pad.left + i * (barW + barGap);
              const y = pad.top + innerH - h;
              return (
                <g key={r.id + ":" + i}>
                  <rect x={x} y={y} width={Math.max(1, barW - 1)} height={h} rx="3" fill="var(--accent)" opacity="0.85">
                    <title>{r.label}: ${r.total}</title>
                  </rect>
                  {rows.length <= 12 ? (
                    <text x={x + Math.max(1, barW - 1) / 2} y={chartH - 8} textAnchor="middle" fontSize="9" fill="currentColor" opacity="0.75">
                      {r.label.slice(0, 8)}
                    </text>
                  ) : null}
                </g>
              );
            })}
          </svg>
        )}
      </div>

      <div className="table-wrap card">
        <h2 style={{ marginBottom: 8 }}>Data table</h2>
        <table>
          <caption className="sr-only">Sales summary data</caption>
          <thead>
            <tr><th>Label</th><th>ID</th><th className="num">Total (USD)</th></tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={3} className="muted">{busy ? "Loading…" : "No summary rows."}</td></tr>
            ) : rows.map((r) => (
              <tr key={r.id}><td><SafeText value={r.label} /></td><td className="mono" style={{ fontSize: 11 }}><SafeText value={r.id} /></td><td className="num">${r.total}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<SalesChart />);
