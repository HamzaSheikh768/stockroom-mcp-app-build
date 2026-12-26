/// <reference lib="dom" />
import "./styles.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useMcpApp, formatUtc, type ToolResult } from "./use-mcp-app";
import { WidgetIcon } from "./icons";

type OrderItem = { productId: string; quantity: number };
type PreparedLine = { productId: string; productName: string; quantity: number; unitPrice: string; lineTotal: string };
type Prepared = {
  status: "ready_for_confirmation";
  customerId: string;
  customerName: string;
  city: string;
  lines: PreparedLine[];
  reviewedTotal: string;
  idempotencyKey: string;
  integrityToken: string;
  tokenExpiresAt: string;
  message: string;
};
type OrderResult = {
  orderId?: string;
  soldAt?: string;
  customerName?: string;
  total?: string;
  status?: string;
  code?: string;
  message?: string;
  confirmationToken?: string;
};

function asPrepared(result: ToolResult | null): Prepared | null {
  const sc = result?.structuredContent as Prepared | undefined;
  if (sc && sc.status === "ready_for_confirmation" && typeof sc.integrityToken === "string") return sc;
  return null;
}
function asObject(result: unknown): Record<string, unknown> | null {
  if (typeof result === "object" && result !== null) return result as Record<string, unknown>;
  return null;
}

type CustomerRow = { customerId: string; name: string; email: string; city: string };

export function OrderForm() {
  const { app, connected, error, toolResult, toolInput, callTool } = useMcpApp("order-form");
  const [customerId, setCustomerId] = useState("");
  const [items, setItems] = useState<OrderItem[]>([{ productId: "", quantity: 1 }]);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState<"idle" | "preparing" | "submitting" | "searching">("idle");
  const [err, setErr] = useState<string | null>(null);
  const [authError, setAuthError] = useState(false);
  const [confirmed, setConfirmed] = useState<OrderResult | null>(null);
  const [approval, setApproval] = useState<{ reviewToken: string; token: string } | null>(null);
  const [confirmationWord, setConfirmationWord] = useState("");
  const [customerQuery, setCustomerQuery] = useState("");
  const [customerResults, setCustomerResults] = useState<CustomerRow[]>([]);
  const statusRef = useRef<HTMLDivElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const approvalInputRef = useRef<HTMLInputElement>(null);
  const searchSeq = useRef(0);

  useEffect(() => {
    const p = asPrepared(toolResult);
    if (p) {
      setPrepared(p);
      setCustomerId(p.customerId);
      setItems(p.lines.map(({ productId, quantity }) => ({ productId, quantity })));
      setConfirmed(null);
      setErr(null);
      setStatus("Review the server-priced total, then request confirmation.");
    }
  }, [toolResult]);

  useEffect(() => {
    const input = asObject(toolInput);
    if (!input) return;
    if (typeof input.customerId === "string") setCustomerId(input.customerId);
    const rawItems = Array.isArray(input.items) ? input.items : null;
    if (rawItems) {
      const mapped = rawItems.map((it) => {
        const o = asObject(it);
        return { productId: typeof o?.productId === "string" ? o.productId : "", quantity: typeof o?.quantity === "number" ? o.quantity : 1 };
      }).filter((it) => it.productId || it.quantity);
      if (mapped.length) setItems(mapped);
    }
  }, [toolInput]);

  useEffect(() => {
    if (prepared) setTimeout(() => confirmRef.current?.focus(), 0);
  }, [prepared?.integrityToken]);

  const activeApproval = prepared && approval?.reviewToken === prepared.integrityToken ? approval : null;
  useEffect(() => {
    if (activeApproval) approvalInputRef.current?.focus();
  }, [activeApproval]);

  const canEdit = busy === "idle";
  const draft = useMemo(() => ({ customerId: customerId.trim(), items: items.map((i) => ({ productId: i.productId.trim(), quantity: Number(i.quantity) })).filter((i) => i.productId) }), [customerId, items]);

  function updateItem(idx: number, patch: Partial<OrderItem>) {
    setItems((prev) => prev.map((it, i) => i === idx ? { ...it, ...patch } : it));
    setPrepared(null);
    setConfirmed(null);
  }
  function addItem() { setItems((prev) => [...prev, { productId: "", quantity: 1 }]); setPrepared(null); setConfirmed(null); }
  function removeItem(idx: number) { setItems((prev) => prev.length === 1 ? prev : prev.filter((_, i) => i !== idx)); setPrepared(null); setConfirmed(null); }

  async function searchCustomers() {
    const seq = ++searchSeq.current;
    setBusy("searching"); setErr(null); setStatus("Searching customers…");
    try {
      const res = await callTool<ToolResult>("list_customers", { search: customerQuery.trim() || undefined, limit: 10 });
      if (seq !== searchSeq.current) return; // stale
      const sc = asObject((res as ToolResult).structuredContent);
      const rows = Array.isArray(sc?.rows) ? sc.rows as CustomerRow[] : [];
      setCustomerResults(rows.map((r) => ({ customerId: String(r.customerId), name: String(r.name), email: String(r.email), city: String(r.city) })));
      setStatus(rows.length ? `Found ${rows.length} customers.` : "No customers found.");
    } catch (e) {
      if (seq !== searchSeq.current) return;
      setErr(e instanceof Error ? e.message : String(e));
      setStatus("Customer search failed.");
    } finally {
      if (seq === searchSeq.current) setBusy("idle");
      setTimeout(() => statusRef.current?.focus(), 0);
    }
  }

  async function prepare() {
    setApproval(null); setConfirmationWord("");
    setBusy("preparing"); setErr(null); setAuthError(false); setConfirmed(null); setStatus("Preparing server-priced review…");
    try {
      const res = await callTool<ToolResult>("prepare_order", draft);
      const p = asPrepared(res);
      if (!p) {
        const sc = asObject((res as ToolResult).structuredContent);
        throw new Error(typeof sc?.message === "string" ? sc.message : "Could not prepare the order.");
      }
      setPrepared(p);
      setStatus("Review ready. Check the total before requesting confirmation.");
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setErr(msg);
      if (/access|reconnect|membership|sign in/i.test(msg)) setAuthError(true);
      setStatus("Review could not be prepared.");
    } finally {
      setBusy("idle");
      setTimeout(() => statusRef.current?.focus(), 0);
    }
  }

  async function confirmOrder() {
    if (!prepared || !app || !connected || busy !== "idle" || confirmed?.orderId || (activeApproval && confirmationWord !== "CREATE")) return;
    setBusy("submitting"); setErr(null); setAuthError(false);
    setStatus(activeApproval ? "Submitting confirmed order…" : "Requesting order confirmation…");
    if (activeApproval) { setApproval(null); setConfirmationWord(""); }
    try {
      const res = await app.callServerTool({ name: "create_order", arguments: {
        customerId: prepared.customerId,
        items: prepared.lines.map(({ productId, quantity }) => ({ productId, quantity })),
        reviewedTotal: prepared.reviewedTotal,
        integrityToken: prepared.integrityToken,
        idempotencyKey: prepared.idempotencyKey,
        ...(activeApproval ? { __approvalToken: activeApproval.token, __approvalWord: confirmationWord } : {}),
      } }) as ToolResult;
      const sc = asObject((res as ToolResult).structuredContent) as OrderResult | null;
      if (sc?.status === "confirmation_required" && typeof sc.confirmationToken === "string") {
        setConfirmationWord("");
        setApproval({ reviewToken: prepared.integrityToken, token: sc.confirmationToken });
        setStatus("Type CREATE to confirm this reviewed order.");
        return;
      }
      if (sc?.status === "error") {
        if (sc.code === "expired_token") {
          setErr(sc.message ?? "The review expired. Refresh prices to get a new review.");
          setPrepared(null);
          setStatus("Review expired. Your entered values are still here. Refresh prices.");
          return;
        }
        if (sc.code === "price_changed" || sc.code === "token_mismatch" || sc.code === "invalid_token" || sc.code === "idempotency_conflict") {
          setErr(sc.message ?? "The review is no longer valid. Refresh prices.");
          if (sc.code !== "idempotency_conflict") setPrepared(null);
          setStatus("Review needs refresh.");
          return;
        }
        if (sc.code === "confirmation_required") {
          setErr(sc.message ?? "Confirmation is required. Prepare the order again.");
          setPrepared(null);
          return;
        }
        if (/access|reconnect|membership/i.test(sc.message ?? "")) setAuthError(true);
        throw new Error(sc.message ?? "Order could not be created.");
      }
      if (res.isError || !sc?.orderId) {
        throw new Error(res.content?.find((item) => item.type === "text")?.text ?? "The server did not return an order ID.");
      }
      setConfirmed(sc);
      setStatus(`Order ${sc.orderId} created.`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setErr(msg);
      if (/access|reconnect|membership|sign in|forbidden/i.test(msg)) setAuthError(true);
      // Keep prepared state so the same key can be replayed after an uncertain response.
      setStatus("No successful submission was confirmed. If the result is uncertain, keep this review and request confirmation again to reuse its key.");
    } finally {
      setBusy("idle");
      setTimeout(() => statusRef.current?.focus(), 0);
    }
  }

  return (
    <main className="stack" aria-label="Order form">
      <div className="row space-between">
        <div className="widget-title">
          <span className="widget-title-icon"><WidgetIcon name="plus" size={22} /></span>
          <div>
            <h1>Create order</h1>
            <p className="muted" style={{ margin: "2px 0 0" }}>Review server-priced totals before confirming. Dates/times shown in UTC.</p>
          </div>
        </div>
        <span className="pill">{items.length} line{items.length === 1 ? "" : "s"}</span>
      </div>

      {error ? <div className="error" role="alert">Widget connection error: {error}</div> : null}
      {err ? <div className="error" role="alert">{err}</div> : null}
      {authError ? <div className="banner error" role="alert">Your company access may have expired. Reconnect this MCP server in your host, then try again. Your entered values are still here.</div> : null}
      <div className="status" aria-live="polite" aria-busy={busy !== "idle"} tabIndex={-1} ref={statusRef}>{status}</div>

      <section className="card stack" aria-labelledby="customer-heading">
        <h2 id="customer-heading" className="section-title"><span className="section-title-icon"><WidgetIcon name="user" size={17} /></span>Customer</h2>
        <div className="toolbar">
          <div className="field">
            <label htmlFor="customer-search">Find customer</label>
            <input id="customer-search" type="text" value={customerQuery} onChange={(e) => setCustomerQuery(e.target.value)} placeholder="Search name, email, city" />
          </div>
          <div>
            <button onClick={searchCustomers} disabled={!connected || busy !== "idle"}>Search</button>
          </div>
        </div>
        {customerResults.length > 0 ? (
          <div className="table-wrap">
            <table>
              <caption className="sr-only">Customer search results</caption>
              <thead><tr><th>Name</th><th>Email</th><th>City</th><th>ID</th><th></th></tr></thead>
              <tbody>
                {customerResults.map((c) => (
                  <tr key={c.customerId}>
                    <td>{c.name}</td>
                    <td>{c.email}</td>
                    <td>{c.city}</td>
                    <td className="mono" style={{ fontSize: 11 }}>{c.customerId}</td>
                    <td><button onClick={() => { setCustomerId(c.customerId); setPrepared(null); setConfirmed(null); setStatus(`Selected ${c.name}.`); }} disabled={!canEdit}>Use</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        <div className="field">
          <label htmlFor="customerId">Customer ID</label>
          <input id="customerId" value={customerId} onChange={(e) => { setCustomerId(e.target.value); setPrepared(null); setConfirmed(null); }} placeholder="customer-..." />
        </div>
      </section>

      <section className="card stack" aria-labelledby="items-heading">
        <div className="row space-between">
          <h2 id="items-heading" className="section-title"><span className="section-title-icon"><WidgetIcon name="box" size={17} /></span>Items</h2>
          <button onClick={addItem} disabled={!canEdit}><WidgetIcon name="plus" size={15} />Add item</button>
        </div>
        <div className="items">
          {items.map((item, idx) => (
            <div className="item-row" key={idx}>
              <div>
                <label htmlFor={`product-${idx}`}>Product ID</label>
                <input id={`product-${idx}`} value={item.productId} onChange={(e) => updateItem(idx, { productId: e.target.value })} placeholder="product-..." />
              </div>
              <div>
                <label htmlFor={`qty-${idx}`}>Quantity</label>
                <input id={`qty-${idx}`} type="number" min={1} max={10000} value={item.quantity} onChange={(e) => updateItem(idx, { quantity: Number(e.target.value) })} />
              </div>
              <div className="remove">
                <button onClick={() => removeItem(idx)} disabled={!canEdit || items.length === 1} aria-label={`Remove item ${idx + 1}`}>Remove</button>
              </div>
            </div>
          ))}
        </div>
      </section>

      <div className="row">
        <button className="primary" onClick={prepare} disabled={!connected || busy !== "idle"}><WidgetIcon name="cart" size={17} />Review prices</button>
        <span className="muted">The server calculates prices. You’ll confirm before creating the order.</span>
      </div>

      {prepared ? (
        <section className="review stack" aria-labelledby="review-heading">
          <h2 id="review-heading">Review</h2>
          <p><strong>Customer:</strong> {prepared.customerName} ({prepared.customerId}) — {prepared.city}</p>
          <div className="table-wrap">
            <table>
              <caption className="sr-only">Reviewed order lines</caption>
              <thead><tr><th>Product</th><th>SKU</th><th className="num">Qty</th><th className="num">Unit (USD)</th><th className="num">Line (USD)</th></tr></thead>
              <tbody>
                {prepared.lines.map((l) => (
                  <tr key={l.productId}>
                    <td>{l.productName}</td>
                    <td className="mono" style={{ fontSize: 11 }}>{l.productId}</td>
                    <td className="num">{l.quantity}</td>
                    <td className="num">${l.unitPrice}</td>
                    <td className="num">${l.lineTotal}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {activeApproval ? <label className="field">Type CREATE to confirm<input ref={approvalInputRef} autoComplete="off"
            value={confirmationWord} onChange={(event) => setConfirmationWord(event.target.value)} /></label> : null}
          <div className="row space-between">
            <div>
              <div className="muted">Reviewed total</div>
              <div className="total">${prepared.reviewedTotal} USD</div>
              <div className="muted" style={{ fontSize: 12 }}>Review expires at {formatUtc(prepared.tokenExpiresAt)}. After explicit user confirmation, this same review can be retried if submission is uncertain.</div>
            </div>
            <div className="row">
              <button onClick={prepare} disabled={!connected || busy !== "idle"}>Refresh prices</button>
              <button ref={confirmRef} className="primary" onClick={confirmOrder}
                disabled={!connected || busy !== "idle" || Boolean(confirmed?.orderId) || Boolean(activeApproval && confirmationWord !== "CREATE")}>
                {activeApproval ? "Confirm order" : "Request confirmation"}
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {confirmed?.orderId ? (
        <section className="banner success" aria-live="polite">
          <strong>Order created.</strong> Order ID: <span className="mono">{confirmed.orderId}</span> · Total: ${confirmed.total} USD · {confirmed.soldAt ? formatUtc(confirmed.soldAt) : ""}
        </section>
      ) : null}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<OrderForm />);
