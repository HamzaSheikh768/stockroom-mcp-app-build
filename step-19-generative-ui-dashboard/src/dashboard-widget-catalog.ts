import type { DashboardOutput, DashboardSection, DashboardView } from "./dashboard-data";

/** Tool-facing guidance: the model selects a view; the server chooses its sections. */
export const widgetDescriptions = {
  kpi: "KPI card: one headline value such as revenue, order count, or forecast with its unit and scope.",
  chart: "Chart: an ordered trend or comparison of grouped numeric values; use with a table for exact values.",
  table: "Table: exact rows, rankings, or order drilldowns with explicit limits and pagination.",
  form: "Form: review the current draft; editing or submitting needs the separate order confirmation flow.",
  report: "Report: show a saved year-end report's stage, publication state, and available results.",
  progress: "Progress: show completed, failed, and pending import rows.",
  note: "Note: cite evidence, explain limits, or state the next safe action.",
} as const;

export const dashboardViewDescriptions: Record<DashboardView, string> = {
  overview: "For a single-period review such as 'How did we do last quarter and what should we do next?', choose overview: KPIs, monthly chart, cited next-step note. Do not infer a comparison just because a review might discuss change.",
  compare: "Choose compare only when the user explicitly asks to compare two periods, asks whether one period was stronger, or requests a percent change: revenue and order KPIs, percent change, comparison chart.",
  forecast: "Estimate the next UTC quarter from three completed months: KPI, actual/projected chart, method note.",
  products: "Which products drove revenue: ranked product chart and table.",
  customers: "Who the top customers were: top-customer revenue KPI, ranked chart and table.",
  cities: "Where revenue came from: city chart and table.",
  orders: "Which individual orders back a customer or product result: filtered, paginated table.",
  draft: "What is in my saved draft order: read-only form summary.",
  imports: "How my latest order import is progressing: processed-row KPI, progress and failed-row table.",
  reports: "Where my year-end report is: status and saved monthly results.",
};

export const dashboardViewGuide = Object.entries(dashboardViewDescriptions)
  .map(([view, description]) => `${view}: ${description}`).join(" ");

type Kind = DashboardSection["kind"];
export const dashboardLayouts: Record<DashboardView, readonly Kind[]> = {
  overview: ["kpi", "kpi", "kpi", "chart", "note"],
  compare: ["kpi", "kpi", "kpi", "kpi", "kpi", "chart", "note"],
  forecast: ["kpi", "chart", "note"],
  products: ["chart", "table", "note"],
  customers: ["kpi", "chart", "table", "note"],
  cities: ["chart", "table", "note"],
  orders: ["table"],
  draft: ["form", "note"],
  imports: ["kpi", "progress", "table"],
  reports: ["report", "table", "note"],
};

const emptyLayouts: Partial<Record<DashboardView, readonly Kind[]>> = {
  draft: ["note", "note"], imports: ["note"], reports: ["note"],
};

export function matchesDashboardLayout(output: DashboardOutput): boolean {
  const actual = output.sections.map((section) => section.kind).join(",");
  return actual === dashboardLayouts[output.view].join(",") || actual === emptyLayouts[output.view]?.join(",");
}
