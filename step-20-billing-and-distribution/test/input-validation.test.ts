import { expect, it } from "vitest";
import { approvalFields } from "../src/approval-fields";
import { recentEventsInputSchema } from "../src/events";
import { createOrderInputSchema, reportInput } from "../src/sales";

it("rejects malformed tool input before a business operation", () => {
  expect(reportInput.safeParse({ question: "monthly_revenue", start: "2026-01-01", end: "2027-02-01" }).success).toBe(false);
  expect(reportInput.safeParse({ question: "monthly_revenue", start: "2026-01-01", end: "2026-01-01" }).success).toBe(false);
  expect(createOrderInputSchema.safeParse({ customerId: "customer-1", items: [{ productId: "product-1", quantity: 0 }] }).success).toBe(false);
  expect(createOrderInputSchema.safeParse({ customerId: "customer-1", items: [{ productId: "product-1", quantity: 1 }], orgId: "other-company" }).success).toBe(false);
  expect(recentEventsInputSchema.safeParse({ limit: 51 }).success).toBe(false);
  expect(approvalFields.__approvalToken.safeParse("x".repeat(4097)).success).toBe(false);
});
