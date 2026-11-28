import { describe, expect, it } from "vitest";
import { validatePo, type PoInput } from "@/lib/validation";

const base = (): PoInput => ({
  po_number: "PO-2026-001", po_date: "2026-11-15", vendor_name: "ABC Industries", document_total_paise: 12_450_000,
  line_items: [
    { sku: "MC-001", description: "Body Wash 200ml", quantity: 500, unit_price_paise: 12_000, line_total_paise: 6_000_000 },
    { sku: "MC-014", description: "Coffee Face Scrub 100g", quantity: 300, unit_price_paise: 9_500, line_total_paise: 2_850_000 },
    { sku: "HY-203", description: "Sunscreen SPF50 50ml", quantity: 200, unit_price_paise: 18_000, line_total_paise: 3_600_000 },
  ],
});

describe("validatePo", () => {
  it("passes a correct PO (correct totals pass)", () => {
    const r = validatePo(base());
    expect(r.valid).toBe(true);
    expect(r.totals_match).toBe(true);
    expect(r.calculated_total_paise).toBe(12_450_000);
  });
  it("check 1: required fields", () => {
    const r = validatePo({ ...base(), po_number: " ", po_date: null, vendor_name: null, document_total_paise: null });
    expect(r.issues.map((i) => i.field)).toEqual(expect.arrayContaining(["po_number", "po_date", "vendor_name", "document_total_paise"]));
  });
  it("check 2: quantity and unit price must be positive", () => {
    const po = base();
    po.line_items[0].quantity = 0;
    po.line_items[1].unit_price_paise = -5;
    const fields = validatePo(po).issues.map((i) => i.field);
    expect(fields).toContain("line_items.0.quantity");
    expect(fields).toContain("line_items.1.unit_price_paise");
  });
  it("check 3: line maths within ₹1", () => {
    const po = base();
    po.line_items[0].line_total_paise = 6_000_100; // off by exactly ₹1 → allowed
    po.document_total_paise = 12_450_100;
    expect(validatePo(po).valid).toBe(true);
    po.line_items[0].line_total_paise = 6_000_101; // ₹1.01 → fails
    expect(validatePo(po).issues.some((i) => i.field === "line_items.0.line_total_paise")).toBe(true);
  });
  it("check 4: incorrect PO total fails (sample 2 mismatch)", () => {
    const r = validatePo({ ...base(), document_total_paise: 14_250_000 });
    expect(r.valid).toBe(false);
    expect(r.totals_match).toBe(false);
    expect(r.issues.find((i) => i.field === "document_total_paise")?.message).toMatch(/₹1,42,500.00.*₹1,24,500.00/);
  });
  it("check 4: no line items → 'Line items not checked', not a silent pass", () => {
    const r = validatePo({ ...base(), line_items: [] });
    expect(r.line_items_checked).toBe(false);
    expect(r.totals_match).toBeNull();
    expect(r.notes).toContain("Line items not checked");
  });
});
