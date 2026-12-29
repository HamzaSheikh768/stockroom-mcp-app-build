/// <reference lib="dom" />
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { DashboardOutput, DashboardSection } from "../dashboard-data";
import { ChartCard, FormCard, KpiCard, NoteCard, ProgressCard, ReportCard, TableCard } from "./library/components";
import { useMcpApp } from "./use-mcp-app";
import "./dashboard.css";

function isDashboard(value: unknown): value is DashboardOutput {
  return !!value && typeof value === "object" && Array.isArray((value as DashboardOutput).sections) && typeof (value as DashboardOutput).title === "string";
}

function Section({ section, onNext, busy }: { section: DashboardSection; onNext: (offset: number) => void; busy: boolean }) {
  switch (section.kind) {
    case "kpi": return <KpiCard title={section.title} data={{ value: section.value, detail: section.detail }} />;
    case "chart": return <ChartCard title={section.title} data={{ unit: section.unit, points: section.points }} />;
    case "table": return <TableCard title={section.title} data={{ columns: section.columns, rows: section.rows, totalMatching: section.totalMatching, nextOffset: section.nextOffset }} action={section.nextOffset == null ? null : <button type="button" onClick={() => onNext(section.nextOffset!)} disabled={busy}>{section.nextLabel ?? "Next page"}</button>} />;
    case "form": return <FormCard title={section.title} data={{ customerId: section.customerId, items: section.items }} />;
    case "report": return <ReportCard title={section.title} data={section} />;
    case "progress": return <ProgressCard title={section.title} data={section} />;
    case "note": return <NoteCard title={section.title} data={{ text: section.text, source: section.source }} />;
  }
}

function Dashboard() {
  const { app, connected, error, toolResult, toolInput, hostContext, callTool } = useMcpApp("stockroom-sales-dashboard");
  const [page, setPage] = useState<DashboardOutput | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const requestedWideView = useRef(false);
  const output = page ?? (isDashboard(toolResult?.structuredContent) ? toolResult.structuredContent : null);

  useEffect(() => {
    if (!connected || !app || requestedWideView.current) return;
    // The iframe can be narrow even on desktop, so use the device screen rather than its viewport.
    if (Math.min(window.screen.width, window.screen.height) < 600) return;
    const modes = hostContext?.availableDisplayModes;
    if (!Array.isArray(modes) || !modes.includes("fullscreen")) return;
    requestedWideView.current = true;
    if (hostContext?.displayMode !== "fullscreen") {
      void app.requestDisplayMode({ mode: "fullscreen" }).catch(() => {
        // The host decides where the app appears; the inline card remains usable.
      });
    }
  }, [app, connected, hostContext]);

  async function refresh(offset?: number) {
    if (!toolInput) return;
    setBusy(true);
    setActionError("");
    try {
      const result = await callTool<{ structuredContent?: unknown }>("show_sales_dashboard", { ...toolInput, ...(offset === undefined ? {} : { offset }) });
      if (isDashboard(result.structuredContent)) setPage(result.structuredContent);
      else setActionError("The dashboard did not return data.");
    } catch { setActionError("Could not refresh this dashboard."); }
    finally { setBusy(false); }
  }

  return <main className="dash"><header className="dash-top"><div><div className="dash-eyebrow">STOCKROOM / SALES INTELLIGENCE</div><h1>{output?.title ?? "Sales dashboard"}</h1><p>{output?.message ?? (error || "Waiting for the dashboard data…")}</p></div>{connected && output && toolInput && <button type="button" onClick={() => refresh()} disabled={busy}>Refresh</button>}</header>{output?.start && output.end && <div className="dash-period">{output.start} to {output.end} · UTC</div>}{actionError && <p role="alert" className="dash-error">{actionError}</p>}{output && <div className="dash-grid">{output.sections.map((section, index) => <Section key={`${section.kind}-${index}`} section={section} onNext={(offset) => refresh(offset)} busy={busy} />)}</div>}</main>;
}

createRoot(document.getElementById("root")!).render(<Dashboard />);
