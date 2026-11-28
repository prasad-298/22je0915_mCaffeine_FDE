// Runs the real parser on the four sample PDFs supplied with the assignment.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { extractPo } from "@/lib/pdf/extract";
import { parsePoText } from "@/lib/pdf/parse";
import { validatePo } from "@/lib/validation";

const load = (f: string) => new Uint8Array(fs.readFileSync(path.resolve("samples", f)));

describe("sample PDFs", () => {
  it("sample_1_digital: header, 5 line items with wrapped description, totals match", async () => {
    const r = await extractPo(load("sample_1_digital.pdf"));
    expect(r.method).toBe("text_layer");
    expect(r.po_number).toBe("PO-2026-001");
    expect(r.po_date).toBe("2026-11-15");
    expect(r.vendor_name).toBe("ABC Industries");
    expect(r.document_total_paise).toBe(25_420_000);
    expect(r.line_items).toHaveLength(5);
    expect(r.line_items[3]).toEqual({
      sku: "MC-027", description: "Coffee Body Scrub with Arabica Extract and Walnut Shell 250g",
      quantity: 150, unit_price_paise: 21_000, line_total_paise: 3_150_000,
    });
    expect(r.line_items[4]).toMatchObject({ sku: "HY-118", quantity: 400, unit_price_paise: 24_550, line_total_paise: 9_820_000 });
    const v = validatePo(r);
    expect(v.valid).toBe(true);
    expect(v.calculated_total_paise).toBe(25_420_000);
  });

  it("sample_2_mismatch: P.O. # label, dotted date, INR amounts; total mismatch is flagged", async () => {
    const r = await extractPo(load("sample_2_mismatch.pdf"));
    expect(r.po_number).toBe("PO-2026-003");
    expect(r.po_date).toBe("2026-11-20");
    expect(r.vendor_name).toBe("XYZ Cosmetics LLP");
    expect(r.document_total_paise).toBe(14_250_000);
    expect(r.line_items).toHaveLength(3);
    const v = validatePo(r);
    expect(v.calculated_total_paise).toBe(12_450_000);
    expect(v.totals_match).toBe(false);
    expect(v.valid).toBe(false);
    expect(v.issues.map((i) => i.field)).toContain("document_total_paise");
  });

  it("sample_3_resent: same PO number as sample 1 (duplicate check happens in the DB)", async () => {
    const r = await extractPo(load("sample_3_resent.pdf"));
    expect(r.po_number).toBe("PO-2026-001");
    expect(r.po_date).toBe("2026-11-15"); // "15 Nov 2026"
    expect(r.line_items).toHaveLength(5);
    expect(validatePo(r).valid).toBe(true);
  });

  it("sample_4_garbled: text layer recognised as unusable, nothing filled in", async () => {
    const r = await extractPo(load("sample_4_garbled.pdf"));
    expect(r.usable).toBe(false);
    expect(r.method).toBe("manual");
    expect(r.reason).toMatch(/garbled/i);
    expect(r.po_number).toBeNull();
    expect(r.vendor_name).toBeNull();
    expect(r.document_total_paise).toBeNull();
    expect(r.line_items).toEqual([]);
  });
});

describe("malformed text is not treated as valid data", () => {
  it("rejects random symbols", () => {
    expect(parsePoText("×¸÷ ¿«°×¦¶ U«¿¦®¸÷¿°§¯ ×C±¿§¨°¤¤¦ ¶÷¯°·¨¨¸ «¬¬Y¶ ·A÷¤¶T¨© ¯±¶§® ´¸÷").usable).toBe(false);
  });
  it("rejects an empty text layer (scan)", () => expect(parsePoText("   \n ").usable).toBe(false));
  it("rejects readable text that is not a PO", () => {
    const r = parsePoText("Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.");
    expect(r.usable).toBe(false);
  });
  it("reads the sample-4 template if its text were clean (Sr. column, Rs., Grand Total)", () => {
    const text = [
      "PURCHASE ORDER",
      "Purchase Order No. : PEP/PO/2026/118   Order Date : 22/11/2026",
      "Supplier : Glow Packaging Pvt Ltd",
      "Sr. SKU Description Qty Rate Amount",
      "1 PK-501 Amber Glass Bottle 100ml 1,000 Rs. 18.50 Rs. 18,500.00",
      "2 PK-502 Pump Dispenser 1000 Rs. 6.00 Rs. 6,000.00",
      "Grand Total Rs. 24,500.00",
    ].join("\n");
    const r = parsePoText(text);
    expect(r.usable).toBe(true);
    expect(r.po_number).toBe("PEP/PO/2026/118");
    expect(r.po_date).toBe("2026-11-22");
    expect(r.vendor_name).toBe("Glow Packaging Pvt Ltd");
    expect(r.document_total_paise).toBe(2_450_000);
    expect(r.line_items).toHaveLength(2);
    expect(r.line_items[0]).toMatchObject({ sku: "PK-501", quantity: 1000, unit_price_paise: 1850 });
    expect(validatePo(r).valid).toBe(true);
  });
});
