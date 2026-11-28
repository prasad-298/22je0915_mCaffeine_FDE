// The five compulsory PO checks. Pure function: used by the server on every
// save/submit (authoritative) and by the browser only to highlight fields early.

export const TOLERANCE_PAISE = 100; // ₹1

export interface LineItemInput {
  sku: string | null;
  description: string | null;
  quantity: number | null;
  unit_price_paise: number | null;
  line_total_paise: number | null;
}

export interface PoInput {
  po_number: string | null;
  po_date: string | null; // ISO
  vendor_name: string | null;
  document_total_paise: number | null;
  line_items: LineItemInput[];
}

export interface ValidationIssue {
  field: string; // e.g. "po_number", "document_total_paise", "line_items.2.quantity"
  message: string;
}

export interface ValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
  calculated_total_paise: number;
  line_items_checked: boolean;
  totals_match: boolean | null; // null when there are no line items
  notes: string[];
}

const isBlank = (v: string | null | undefined) => v == null || v.trim() === "";

export function validatePo(po: PoInput): ValidationResult {
  const issues: ValidationIssue[] = [];
  const notes: string[] = [];

  // Check 1: required fields.
  if (isBlank(po.po_number)) issues.push({ field: "po_number", message: "PO number is required." });
  if (isBlank(po.po_date)) issues.push({ field: "po_date", message: "PO date is required." });
  else if (!/^\d{4}-\d{2}-\d{2}$/.test(po.po_date!)) issues.push({ field: "po_date", message: "PO date is not a valid date." });
  if (isBlank(po.vendor_name)) issues.push({ field: "vendor_name", message: "Vendor name is required." });
  if (po.document_total_paise == null) issues.push({ field: "document_total_paise", message: "PO total is required." });
  else if (po.document_total_paise <= 0) issues.push({ field: "document_total_paise", message: "PO total must be greater than zero." });

  // Checks 2 & 3: valid numbers and line maths.
  let calculated = 0;
  po.line_items.forEach((li, i) => {
    const f = (k: string) => `line_items.${i}.${k}`;
    const row = `Line ${i + 1}`;
    if (isBlank(li.description) && isBlank(li.sku)) issues.push({ field: f("description"), message: `${row}: SKU or description is required.` });
    if (li.quantity == null || li.quantity <= 0) issues.push({ field: f("quantity"), message: `${row}: quantity must be a positive whole number.` });
    if (li.unit_price_paise == null || li.unit_price_paise <= 0) issues.push({ field: f("unit_price_paise"), message: `${row}: unit price must be positive.` });
    if (li.line_total_paise == null) issues.push({ field: f("line_total_paise"), message: `${row}: line total is required.` });
    else {
      calculated += li.line_total_paise;
      if (li.quantity != null && li.unit_price_paise != null) {
        const expected = li.quantity * li.unit_price_paise; // integer × integer: exact
        if (Math.abs(expected - li.line_total_paise) > TOLERANCE_PAISE) {
          issues.push({
            field: f("line_total_paise"),
            message: `${row}: quantity × unit price = ${fmt(expected)}, but line total is ${fmt(li.line_total_paise)}.`,
          });
        }
      }
    }
  });

  // Check 4: PO maths.
  let totalsMatch: boolean | null = null;
  const lineItemsChecked = po.line_items.length > 0;
  if (!lineItemsChecked) {
    notes.push("Line items not checked");
  } else if (po.document_total_paise != null) {
    totalsMatch = Math.abs(calculated - po.document_total_paise) <= TOLERANCE_PAISE;
    if (!totalsMatch) {
      issues.push({
        field: "document_total_paise",
        message: `PO total ${fmt(po.document_total_paise)} does not match the sum of line totals ${fmt(calculated)}.`,
      });
    }
  }

  // Check 5 (duplicates) needs the database, so it lives in the API layer + unique constraint.
  return { valid: issues.length === 0, issues, calculated_total_paise: calculated, line_items_checked: lineItemsChecked, totals_match: totalsMatch, notes };
}

// Local formatter (avoid import cycles in tests).
function fmt(paise: number): string {
  const r = Math.floor(Math.abs(paise) / 100).toString();
  const g = r.length > 3 ? r.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," + r.slice(-3) : r;
  return `₹${g}.${(Math.abs(paise) % 100).toString().padStart(2, "0")}`;
}
