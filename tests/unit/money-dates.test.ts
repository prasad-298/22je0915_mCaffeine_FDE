import { describe, expect, it } from "vitest";
import { formatPaise, parseMoneyToPaise, parseQuantity } from "@/lib/money";
import { formatIsoDate, parseDateToIso } from "@/lib/dates";

describe("money parsing (integer paise, no floats)", () => {
  it.each(["₹1,24,500.00", "Rs. 124500", "INR 1,24,500", "124,500", "Rs.1,24,500.00", "₹ 124500"])("%s → 12450000 paise", (s) => {
    expect(parseMoneyToPaise(s)).toBe(12_450_000);
  });
  it("keeps paise exactly", () => {
    expect(parseMoneyToPaise("₹245.50")).toBe(24_550);
    expect(parseMoneyToPaise("0.1")).toBe(10);
  });
  it.each(["", "abc", "-100", "12.345", "1,2a"])("rejects %j", (s) => expect(parseMoneyToPaise(s)).toBeNull());
  it("formats with Indian grouping", () => {
    expect(formatPaise(25_420_000)).toBe("₹2,54,200.00");
    expect(formatPaise(9_820_000)).toBe("₹98,200.00");
  });
  it("parses whole-number quantities only", () => {
    expect(parseQuantity("1,000")).toBe(1000);
    expect(parseQuantity("2.5")).toBeNull();
  });
});

describe("date parsing (day-month-year)", () => {
  it.each(["15-11-2026", "15/11/2026", "15.11.2026", "15 Nov 2026", "2026-11-15"])("%s → 2026-11-15", (s) => {
    expect(parseDateToIso(s)).toBe("2026-11-15");
  });
  it("reads 03-04-2026 as 3 April", () => expect(parseDateToIso("03-04-2026")).toBe("2026-04-03"));
  it("rejects impossible dates", () => {
    expect(parseDateToIso("31-02-2026")).toBeNull();
    expect(parseDateToIso("15-13-2026")).toBeNull();
  });
  it("displays DD-MM-YYYY", () => expect(formatIsoDate("2026-11-15")).toBe("15-11-2026"));
});
