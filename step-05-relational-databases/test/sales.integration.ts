import { expect, inject, it } from "vitest";
import type { z } from "zod";
import { answerReport, compareDesigns, type reportInput } from "../src/sales";

type Question = z.infer<typeof reportInput>["question"];
const url = inject("postgresReaderUrl");
const onError = () => {};
const jan = { start: "2026-01-01", end: "2026-02-01" };
const report = (question: Question, org = "test-company-a", dates = jan) => answerReport(url, org, { question, ...dates }, onError);

it.each([
  ["monthly_revenue", [["2026-01", "51.50"]]],
  ["top_products", [["P1", "27.75"], ["P2", "15.75"], ["P3", "8.00"]]],
  ["top_customers", [["customer-3", "22.25"], ["customer-1", "18.00"], ["customer-2", "11.25"]]],
  ["revenue_by_category", [["Shipping", "43.50"], ["Retail", "8.00"]]],
  ["revenue_by_city", [["Karachi", "40.25"], ["Islamabad", "11.25"]]],
  ["order_count", [["total", "4"]]],
  ["average_order_value", [["average", "12.88"]]],
  ["units_sold", [["total", "21"]]],
  ["repeat_customers", [["customer-3", "2"]]],
  ["recent_orders", [["order-1-4", "14.25"], ["order-1-3", "8.00"], ["order-1-2", "11.25"], ["order-1-1", "18.00"]]],
] as const)("%s returns independently checked January results", async (question, expected) => {
  const result = await report(question);
  expect(result.rows.map(({ id, value }) => [id, value])).toEqual(expected);
});

it("isolates reports and sheet comparisons for overlapping tenant IDs", async () => {
  expect((await report("monthly_revenue", "test-company-b")).rows[0]?.value).toBe("21.00");
  expect((await compareDesigns(url, "test-company-a", onError)).rows).toMatchObject([
    { customerId: "customer-1", stagingCities: ["Karachi", "Lahore"], normalizedCity: "Karachi" },
  ]);
  expect((await compareDesigns(url, "test-company-b", onError)).rows).toEqual([]);
});

it("orders UTC months, uses deterministic ties, and caps results", async () => {
  const dates = { start: "2026-01-01", end: "2026-03-01" };
  expect((await report("monthly_revenue", "test-company-c", dates)).rows.map(({ id }) => id)).toEqual(["2026-01", "2026-02"]);
  expect((await report("top_products", "test-company-c", dates)).rows.map(({ id }) => id)).toEqual(["p1", "p2"]);
  const recent = (await report("recent_orders", "test-company-c", dates)).rows;
  expect(recent).toHaveLength(50);
  expect(recent[0]?.id).toBe("055");
  expect(recent[49]?.id).toBe("006");
});

it("returns null for empty average and enforces 366-day range limit", async () => {
  expect((await report("average_order_value", "missing-company")).rows[0]?.value).toBeNull();
  await expect(report("monthly_revenue", "test-company-a", { start: "2026-01-01", end: "2027-01-02" })).resolves.toBeDefined();
  await expect(report("monthly_revenue", "test-company-a", { start: "2026-01-01", end: "2027-01-03" })).rejects.toThrow("Invalid report date range");
});
