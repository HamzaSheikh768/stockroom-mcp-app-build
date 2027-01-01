export const plans = {
  free: { priceUsd: 0, calls: 100, dailyCalls: 10, searches: 10, imports: 0, reports: 0, orders: 2_000 },
  pro: { priceUsd: 49, calls: 3_000, dailyCalls: 150, searches: 250, imports: 10, reports: 5, orders: 25_000 },
  team: { priceUsd: 149, calls: 15_000, dailyCalls: 750, searches: 1_500, imports: 50, reports: 25, orders: 100_000 },
} as const;

export type PlanName = keyof typeof plans;
export type UsageBucket = "calls" | "searches" | "imports" | "reports";

export function canRunPaidJob(plan: PlanName): boolean { return plan === "pro" || plan === "team"; }

export function usageBucket(tool: string): UsageBucket | null {
  if (tool === "get_my_plan" || tool === "get_my_usage" || tool === "request_upgrade") return null;
  if (tool === "search_sales_policy" || tool === "find_products" || tool === "answer_business_question") return "searches";
  if (tool === "bulk_import_orders") return "imports";
  if (tool === "start_sales_report" || tool === "generate_sales_report") return "reports";
  return "calls";
}

export function isOrderWrite(tool: string): boolean {
  return tool === "create_order" || tool === "submit_draft" || tool === "bulk_import_orders";
}

export function utcPeriod(now: number): { month: string; day: string } {
  const date = new Date(now);
  return { month: date.toISOString().slice(0, 7), day: date.toISOString().slice(0, 10) };
}
