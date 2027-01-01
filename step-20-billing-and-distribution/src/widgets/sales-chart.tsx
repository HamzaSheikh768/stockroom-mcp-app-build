/// <reference lib="dom" />
import "./styles.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useMcpApp, formatUsd, type ToolResult } from "./use-mcp-app";
import { WidgetIcon } from "./icons";
import { SafeText } from "./safe-text";
import { ChartCard, KpiCard, TableCard } from "./library/components";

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
  const total = useMemo(() => rows.reduce((s, r) => s + (Number(r.total) || 0), 0), [rows]);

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
        <KpiCard title="Rows" data={{ value: String(rows.length) }} />
        <KpiCard title="Visible total (USD)" data={{ value: formatUsd(total), detail: "Grouped rows may be truncated at 50." }} />
        <KpiCard title="Grouped by" data={{ value: data?.by ?? by }} />
      </div>
      <ChartCard title={`Sales by ${data?.by ?? by}`} data={{ unit: "USD", points: rows.map((row) => ({ label: row.label, value: row.total })) }} />
      <TableCard title="Sales summary data" data={{ columns: ["Label", "ID", "Total (USD)"], rows: rows.map((row) => [<SafeText value={row.label} />, <SafeText value={row.id} />, `$${row.total}`]) }} />
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<SalesChart />);
