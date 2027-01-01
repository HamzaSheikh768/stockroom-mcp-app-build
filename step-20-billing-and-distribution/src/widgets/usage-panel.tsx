/// <reference lib="dom" />
import "./styles.css";
import { createRoot } from "react-dom/client";
import { useMcpApp } from "./use-mcp-app";

const fields = ["calls", "dailyCalls", "searches", "imports", "reports"] as const;
function UsagePanel() {
  const { toolResult, error } = useMcpApp("company-usage");
  const value = toolResult?.structuredContent as Record<string, unknown> | undefined;
  const limits = value?.limits as Record<string, number> | undefined;
  const usage = value?.usage as Record<string, number> | undefined;
  const remaining = value?.remaining as Record<string, number> | undefined;
  return <main className="stack"><header><h1>Company usage</h1><p className="muted">Current and remaining allowances for this company.</p></header>
    {error ? <p role="alert">{error}</p> : null}
    {limits && usage && remaining ? <section className="card stack">
      {fields.map((key) => <div className="tool-kv" key={key}><span>{key === "dailyCalls" ? "Calls today" : key}</span>
        <strong>{usage[key] ?? 0} / {limits[key] ?? 0} · {remaining[key] ?? 0} remaining</strong></div>)}
      <p className="muted">Daily reset: {String(value?.dailyResetUtc ?? "—")}</p>
      <p className="muted">Monthly reset: {String(value?.monthlyResetUtc ?? "—")}</p>
    </section> : <p className="muted">Usage is loading.</p>}
  </main>;
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<UsagePanel />);
