/// <reference lib="dom" />
import "./styles.css";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useMcpApp, formatUtc, type ToolResult } from "./use-mcp-app";
import { WidgetIcon } from "./icons";
import { SafeText } from "./safe-text";

type OrderRow = { orderId: string; customerId: string; customerName: string; city: string; soldAt: string; lineCount: number; units: number; total: string };
type OrdersResult = { rows?: OrderRow[]; totalMatching?: number; page?: number; nextCursor?: string | null };

function asOrders(result: ToolResult | null): OrdersResult | null {
  const sc = result?.structuredContent as OrdersResult | undefined;
  if (sc && Array.isArray(sc.rows)) return sc;
  return null;
}

function OrdersTable() {
  const { connected, error, toolResult, toolInput, callTool } = useMcpApp("orders-table");
  const [data, setData] = useState<OrdersResult | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [filters, setFilters] = useState({ start: "", end: "", customerId: "", productId: "" });
  const statusRef = useRef<HTMLDivElement>(null);

  useEffect(() => { const d = asOrders(toolResult); if (d) { setData(d); setErr(null); } }, [toolResult]);
  useEffect(() => {
    const input = toolInput as Record<string, unknown> | null;
    if (!input) return;
    setFilters((f) => ({
      start: typeof input.start === "string" ? input.start : f.start,
      end: typeof input.end === "string" ? input.end : f.end,
      customerId: typeof input.customerId === "string" ? input.customerId : f.customerId,
      productId: typeof input.productId === "string" ? input.productId : f.productId,
    }));
  }, [toolInput]);

  async function load(next?: { cursor?: string | null; reset?: boolean }) {
    setBusy(true); setErr(null); setStatus("Loading orders…");
    try {
      const args: Record<string, unknown> = {};
      if (filters.start) args.start = filters.start;
      if (filters.end) args.end = filters.end;
      if (filters.customerId) args.customerId = filters.customerId;
      if (filters.productId) args.productId = filters.productId;
      if (!next?.reset && next?.cursor) args.cursor = next.cursor;
      const res = await callTool<ToolResult>("list_orders", args);
      const d = asOrders(res);
      if (d) { setData(d); setStatus(`Loaded page ${d.page ?? 1}.`); }
      else { setStatus("No order data returned."); }
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setStatus("Could not load orders.");
    } finally {
      setBusy(false);
      setTimeout(() => statusRef.current?.focus(), 0);
    }
  }

  const rows = data?.rows ?? [];
  return (
    <main className="stack" aria-label="Orders table">
      <div className="row space-between">
        <div className="widget-title">
          <span className="widget-title-icon is-active"><WidgetIcon name="cart" size={22} /></span>
          <div>
            <h1>Orders</h1>
            <p className="muted" style={{ margin: "2px 0 0" }}>Company orders. Dates shown in UTC.</p>
          </div>
        </div>
        <span className="pill">{data?.totalMatching ?? 0} matching</span>
      </div>

      <div className="toolbar" aria-label="Filters">
        <div className="field">
          <label htmlFor="start">Start (UTC, inclusive)</label>
          <input id="start" type="date" value={filters.start} onChange={(e) => setFilters({ ...filters, start: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor="end">End (UTC, exclusive)</label>
          <input id="end" type="date" value={filters.end} onChange={(e) => setFilters({ ...filters, end: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor="customerId">Customer ID</label>
          <input id="customerId" type="text" value={filters.customerId} onChange={(e) => setFilters({ ...filters, customerId: e.target.value })} placeholder="optional" />
        </div>
        <div className="field">
          <label htmlFor="productId">Product ID</label>
          <input id="productId" type="text" value={filters.productId} onChange={(e) => setFilters({ ...filters, productId: e.target.value })} placeholder="optional" />
        </div>
        <div>
          <button className="primary" onClick={() => load({ reset: true })} disabled={!connected || busy}>Confirm and apply</button>
        </div>
      </div>

      {error ? <div className="error" role="alert">Widget connection error: {error}</div> : null}
      {err ? <div className="error" role="alert">{err}</div> : null}
      <div className="status" aria-live="polite" aria-busy={busy} tabIndex={-1} ref={statusRef}>{status}</div>

      <div className="table-wrap card">
        <table>
          <caption className="sr-only">Orders list</caption>
          <thead>
            <tr>
              <th>Order</th>
              <th>Date (UTC)</th>
              <th>Customer</th>
              <th>City</th>
              <th className="num">Lines</th>
              <th className="num">Units</th>
              <th className="num">Total (USD)</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={7} className="muted">{busy ? "Loading…" : "No orders to show."}</td></tr>
            ) : rows.map((r) => (
              <tr key={r.orderId}>
                <td><span className="mono">{r.orderId}</span></td>
                <td>{formatUtc(r.soldAt)}</td>
                <td><SafeText value={r.customerName} /><div className="muted" style={{ fontSize: 11 }}><SafeText value={r.customerId} /></div></td>
                <td><SafeText value={r.city} /></td>
                <td className="num">{r.lineCount}</td>
                <td className="num">{r.units}</td>
                <td className="num">${r.total}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="row space-between">
        <span className="muted">Page {data?.page ?? 1}{data?.nextCursor ? " · more available" : " · end of results"}</span>
        <div className="row">
          <button onClick={() => load({ reset: true })} disabled={!connected || busy}>Confirm and refresh</button>
          <button onClick={() => load({ cursor: data?.nextCursor ?? undefined })} disabled={!connected || busy || !data?.nextCursor}>Next page</button>
        </div>
      </div>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<OrdersTable />);
