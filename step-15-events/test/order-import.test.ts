import { describe, expect, it } from "vitest";
import { parseImportCsv } from "../src/order-import";

const header = "customer_id,product_id,quantity,unit_price,sold_at\n";

describe("bulk import CSV structure", () => {
  it("parses quoted commas, quotes and line breaks", () => {
    expect(parseImportCsv(header + '"customer,one","product""one",2,12.30,2026-12-16T10:00:00+05:00\n')).toEqual([
      ["customer,one", 'product"one', "2", "12.30", "2026-12-16T10:00:00+05:00"],
    ]);
  });
  it("rejects malformed structure before saving", () => {
    expect(() => parseImportCsv("bad\n1,2,3,4,5")).toThrow("exact header");
    expect(() => parseImportCsv(header + '"broken,2,3,4,5')).toThrow("Unclosed");
    expect(() => parseImportCsv(header + "1,2,3,4")).toThrow("exactly five");
    expect(() => parseImportCsv(header)).toThrow("at least one");
  });
  it("enforces both size and row limits", () => {
    expect(() => parseImportCsv(header + "a,b,1,1,2026-12-16T00:00:00Z\n".repeat(501))).toThrow("500");
    expect(() => parseImportCsv(header + "x".repeat(65_536))).toThrow("64 KiB");
  });
});
