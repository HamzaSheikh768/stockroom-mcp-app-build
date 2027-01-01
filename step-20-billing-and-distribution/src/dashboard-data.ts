import { z } from "zod";
import { centsToDecimalString, totalCents } from "./order-integrity";
import { validReportRange } from "./sales";
import { dashboardViewGuide, widgetDescriptions } from "./dashboard-widget-catalog";

export const dashboardViews = ["overview", "compare", "forecast", "products", "customers", "cities", "orders", "draft", "imports", "reports"] as const;
export type DashboardView = (typeof dashboardViews)[number];

const date = z.iso.date();
export const dashboardInput = z.strictObject({
  view: z.enum(dashboardViews).describe(dashboardViewGuide),
  start: date.optional().describe("Inclusive UTC start date for sales and order views."),
  end: date.optional().describe("Exclusive UTC end date for sales and order views."),
  compareStart: date.optional(),
  compareEnd: date.optional(),
  customerId: z.string().trim().min(1).max(128).optional(),
  customerSearch: z.string().trim().min(1).max(128).optional(),
  productId: z.string().trim().min(1).max(128).optional(),
  importId: z.uuid().optional(),
  runId: z.uuid().optional(),
  offset: z.number().int().nonnegative().max(10_000).default(0),
}).superRefine((input, ctx) => {
  const dated = ["overview", "compare", "products", "customers", "cities"].includes(input.view);
  if (dated && (!input.start || !input.end)) ctx.addIssue({ code: "custom", path: ["start"], message: "This view needs start and end UTC dates." });
  if ((input.start === undefined) !== (input.end === undefined) ||
      (input.start && input.end && !validReportRange({ start: input.start, end: input.end }))) {
    ctx.addIssue({ code: "custom", path: ["end"], message: "Choose a positive UTC range of at most 366 days." });
  }
  if (input.view === "compare" && (!input.compareStart || !input.compareEnd ||
      !validReportRange({ start: input.compareStart ?? "", end: input.compareEnd ?? "" }))) {
    ctx.addIssue({ code: "custom", path: ["compareEnd"], message: "Comparison needs a positive UTC range of at most 366 days." });
  }
  if (input.view === "orders" && !input.customerId && !input.customerSearch && !input.productId) {
    ctx.addIssue({ code: "custom", path: ["customerId"], message: "Choose a customer or product to inspect." });
  }
});

const point = z.strictObject({ label: z.string(), value: z.string(), series: z.string().optional() });
const kpi = z.strictObject({ kind: z.literal("kpi"), title: z.string(), value: z.string(), detail: z.string().optional() }).describe(widgetDescriptions.kpi);
const chart = z.strictObject({ kind: z.literal("chart"), title: z.string(), unit: z.string(), points: z.array(point).max(50) }).describe(widgetDescriptions.chart);
const table = z.strictObject({ kind: z.literal("table"), title: z.string(), columns: z.array(z.string()).max(6), rows: z.array(z.array(z.string()).max(6)).max(50), totalMatching: z.number().int().nonnegative().optional(), nextOffset: z.number().int().nonnegative().nullable().optional(), nextLabel: z.string().max(40).optional() }).describe(widgetDescriptions.table);
const note = z.strictObject({ kind: z.literal("note"), title: z.string(), text: z.string(), source: z.string().optional() }).describe(widgetDescriptions.note);
const form = z.strictObject({ kind: z.literal("form"), title: z.string(), customerId: z.string(), items: z.array(z.strictObject({ productId: z.string(), quantity: z.number().int() })).max(100) }).describe(widgetDescriptions.form);
const progress = z.strictObject({ kind: z.literal("progress"), title: z.string(), total: z.number().int().nonnegative(), done: z.number().int().nonnegative(), failed: z.number().int().nonnegative(), pending: z.number().int().nonnegative() }).describe(widgetDescriptions.progress);
const report = z.strictObject({ kind: z.literal("report"), title: z.string(), runId: z.string(), year: z.number().int(), status: z.string(), stage: z.string(), revenueUsd: z.string().nullable() }).describe(widgetDescriptions.report);
export const dashboardSection = z.discriminatedUnion("kind", [kpi, chart, table, note, form, progress, report]);
export type DashboardSection = z.infer<typeof dashboardSection>;
export const dashboardOutput = z.strictObject({
  view: z.enum(dashboardViews), title: z.string(), message: z.string(),
  start: date.optional(), end: date.optional(), sections: z.array(dashboardSection).max(8),
});
export type DashboardOutput = z.infer<typeof dashboardOutput>;

export function nextPageOffset(offset: number, returned: number, totalMatching: number): number | null {
  return returned > 0 && offset + returned < totalMatching ? offset + returned : null;
}

export function forecastPeriods(now: Date) {
  const currentMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const baselineStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 3, 1));
  const nextQuarterMonth = Math.floor(now.getUTCMonth() / 3) * 3 + 3;
  const quarterStart = new Date(Date.UTC(now.getUTCFullYear(), nextQuarterMonth, 1));
  const iso = (dateValue: Date) => dateValue.toISOString().slice(0, 10);
  return {
    baselineStart: iso(baselineStart), baselineEnd: iso(currentMonth),
    baselineMonths: [0, 1, 2].map((n) => iso(new Date(Date.UTC(baselineStart.getUTCFullYear(), baselineStart.getUTCMonth() + n, 1))).slice(0, 7)),
    quarterStart: iso(quarterStart),
    quarterMonths: [0, 1, 2].map((n) => iso(new Date(Date.UTC(quarterStart.getUTCFullYear(), quarterStart.getUTCMonth() + n, 1))).slice(0, 7)),
  };
}

export const forecastOutput = z.strictObject({
  status: z.enum(["ready", "insufficient_data"]),
  baselineMonths: z.array(z.strictObject({ month: z.string(), revenueUsd: z.string() })).max(3),
  projectedMonths: z.array(z.strictObject({ month: z.string(), revenueUsd: z.string() })).max(3),
  quarterStart: date, forecastTotalUsd: z.string().nullable(),
  method: z.string(), message: z.string(),
});
export type ForecastOutput = z.infer<typeof forecastOutput>;

export function baselineForecast(rows: Array<{ id: string; value: string | null }>, now: Date): ForecastOutput {
  const periods = forecastPeriods(now);
  const byMonth = new Map(rows.map((row) => [row.id, row.value]));
  const baselineMonths = periods.baselineMonths.filter((month) => byMonth.get(month) !== undefined).map((month) => ({ month, revenueUsd: byMonth.get(month)! ?? "0.00" }));
  const method = "Baseline: mean revenue of the latest three completed UTC months, repeated for each month of the next UTC calendar quarter. This is an estimate, not a confidence interval.";
  if (baselineMonths.length !== 3) return forecastOutput.parse({
    status: "insufficient_data", baselineMonths, projectedMonths: [], quarterStart: periods.quarterStart,
    forecastTotalUsd: null, method, message: "Three completed months with recorded sales are needed before showing a numeric forecast.",
  });
  const cents = baselineMonths.reduce((sum, row) => sum + totalCents(row.revenueUsd), 0n);
  const average = (cents + 1n) / 3n;
  const revenueUsd = centsToDecimalString(average);
  return forecastOutput.parse({
    status: "ready", baselineMonths,
    projectedMonths: periods.quarterMonths.map((month) => ({ month, revenueUsd })),
    quarterStart: periods.quarterStart, forecastTotalUsd: centsToDecimalString(average * 3n),
    method, message: "The next quarter forecast is a simple three-month revenue baseline.",
  });
}

export function dashboardText(output: DashboardOutput): string {
  const lines = [`## ${output.title}`, output.message];
  for (const section of output.sections) {
    if (section.kind === "kpi") lines.push(`${section.title}: ${section.value}${section.detail ? ` (${section.detail})` : ""}`);
    if (section.kind === "chart") lines.push(`${section.title} (${section.unit}): ${section.points.slice(0, 12).map((item) => `${item.label} ${item.value}`).join("; ") || "No data"}`);
    if (section.kind === "table") lines.push(`${section.title}: ${section.rows.slice(0, 10).map((row) => row.join(" | ")).join("; ") || "No rows"}${section.totalMatching !== undefined ? `; ${section.totalMatching} matching` : ""}${section.nextOffset != null ? `; next offset ${section.nextOffset}` : ""}`);
    if (section.kind === "note") lines.push(`${section.title}: ${section.text}${section.source ? ` Source: ${section.source}` : ""}`);
    if (section.kind === "form") lines.push(`${section.title}: customer ${section.customerId}; ${section.items.length} items. No order was created.`);
    if (section.kind === "progress") lines.push(`${section.title}: ${section.done}/${section.total} done; ${section.failed} failed; ${section.pending} pending.`);
    if (section.kind === "report") lines.push(`${section.title}: ${section.status}; ${section.stage}; ${section.revenueUsd ?? "no revenue summary"} USD.`);
  }
  return lines.join("\n\n");
}
