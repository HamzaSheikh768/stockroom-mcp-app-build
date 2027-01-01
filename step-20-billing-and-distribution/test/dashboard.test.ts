import dashboardCases from "../evals/dashboard-intents.json";
import { expect, it } from "vitest";
import { baselineForecast, dashboardInput, dashboardOutput, dashboardText, nextPageOffset } from "../src/dashboard-data";
import { dashboardLayouts, matchesDashboardLayout } from "../src/dashboard-widget-catalog";

it("maps two realistic prompts to each approved dashboard view", () => {
  expect(dashboardCases).toHaveLength(20);
  const counts = new Map<string, number>();
  for (const entry of dashboardCases) {
    expect(entry.prompt.length).toBeGreaterThan(20);
    expect(entry.tools).toContain("show_sales_dashboard");
    expect(entry.expectedTool).toBe("show_sales_dashboard");
    expect(entry.expectedWidget).toBe("ui://stockroom/sales-dashboard-v1.html");
    expect(entry.sections.length).toBeGreaterThan(0);
    expect(new Set(dashboardLayouts[entry.view as keyof typeof dashboardLayouts])).toEqual(new Set(entry.sections));
    counts.set(entry.view, (counts.get(entry.view) ?? 0) + 1);
  }
  expect([...counts.values()]).toEqual(Array(10).fill(2));
});

it("enforces the intended widgets and explicit empty-data layouts", () => {
  const draft = dashboardOutput.parse({ view: "draft", title: "Draft", message: "", sections: [
    { kind: "note", title: "No draft", text: "No open draft" },
    { kind: "note", title: "Order safety", text: "No order created" },
  ] });
  expect(matchesDashboardLayout(draft)).toBe(true);
  expect(matchesDashboardLayout({ ...draft, sections: draft.sections.slice(0, 1) })).toBe(false);
  const customer = dashboardOutput.parse({ view: "customers", title: "Customers", message: "", sections: [
    { kind: "kpi", title: "Top customer revenue", value: "100.00 USD" },
    { kind: "chart", title: "Customers", unit: "USD", points: [] },
    { kind: "table", title: "Ranked results", columns: ["Name"], rows: [] },
    { kind: "note", title: "Coverage", text: "Top 50 only" },
  ] });
  expect(matchesDashboardLayout(customer)).toBe(true);
});

it("rejects tenant identifiers, missing filters, and invalid UTC ranges", () => {
  expect(dashboardInput.safeParse({ view: "overview", start: "2026-10-01", end: "2027-01-01" }).success).toBe(true);
  expect(dashboardInput.safeParse({ view: "overview", start: "2026-10-01", end: "2027-01-01", orgId: "other" }).success).toBe(false);
  expect(dashboardInput.safeParse({ view: "orders" }).success).toBe(false);
  expect(dashboardInput.safeParse({ view: "compare", start: "2026-10-01", end: "2027-01-01" }).success).toBe(false);
  expect(dashboardInput.safeParse({ view: "products", start: "2026-10-01", end: "2026-10-01" }).success).toBe(false);
});

it("forecasts the next UTC quarter from three completed months and abstains with only two", () => {
  const now = new Date("2026-12-28T23:30:00Z");
  const complete = [
    { id: "2026-09", value: "100.00" }, { id: "2026-10", value: "200.00" }, { id: "2026-11", value: "300.00" },
    { id: "2026-12", value: "9999.00" },
  ];
  const result = baselineForecast(complete, now);
  expect(result.quarterStart).toBe("2027-01-01");
  expect(result.baselineMonths.map((row) => row.month)).toEqual(["2026-09", "2026-10", "2026-11"]);
  expect(result.forecastTotalUsd).toBe("600.00");
  expect(result.projectedMonths.map((row) => row.revenueUsd)).toEqual(["200.00", "200.00", "200.00"]);
  expect(baselineForecast(complete.slice(1), now).forecastTotalUsd).toBeNull();
});

it("provides matching key figures in the text fallback", () => {
  const output = dashboardOutput.parse({ view: "overview", title: "Sales overview", message: "Live company data", sections: [
    { kind: "kpi", title: "Revenue", value: "600.00 USD" },
    { kind: "table", title: "Customers", columns: ["Name", "Revenue"], rows: [["Acme", "300.00"]], totalMatching: 1 },
  ] });
  expect(dashboardText(output)).toContain("600.00 USD");
  expect(dashboardText(output)).toContain("Acme | 300.00");
});

it("paginates order and import tables without repeating an empty page", () => {
  expect(nextPageOffset(0, 20, 45)).toBe(20);
  expect(nextPageOffset(20, 20, 45)).toBe(40);
  expect(nextPageOffset(40, 5, 45)).toBeNull();
  expect(nextPageOffset(20, 0, 45)).toBeNull();
  const page = dashboardOutput.parse({ view: "imports", title: "Import", message: "", sections: [
    { kind: "table", title: "Failed rows", columns: ["Row", "Reason"], rows: [["1", "invalid item"]], totalMatching: 12, nextOffset: 10, nextLabel: "Next 10 failed rows" },
  ] });
  expect(dashboardText(page)).toContain("next offset 10");
});
