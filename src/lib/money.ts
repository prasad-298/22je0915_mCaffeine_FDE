// Money helpers. All amounts are integer paise (₹1 = 100 paise).
// We parse strings digit-by-digit and never use parseFloat, so there is no
// floating-point rounding anywhere in the financial path.

const CURRENCY_PREFIX = /^(?:₹|rs\.?|inr)\s*/i;

/**
 * Parse "₹1,24,500.00", "Rs. 124500", "INR 1,24,500", "124,500" → 12450000 paise.
 * Returns null for anything that is not a clean, non-negative amount.
 */
export function parseMoneyToPaise(input: string | null | undefined): number | null {
  if (input == null) return null;
  let s = String(input).trim().replace(CURRENCY_PREFIX, "").replace(/\s+/g, "");
  if (s.startsWith("-")) return null;
  s = s.replace(/\/-$/, ""); // "124500/-" style
  if (!/^\d[\d,]*(\.\d{1,2})?$/.test(s)) return null;
  const [whole, frac = ""] = s.replace(/,/g, "").split(".");
  const rupees = Number(whole);
  const paise = Number((frac + "00").slice(0, 2));
  const total = rupees * 100 + paise;
  return Number.isSafeInteger(total) ? total : null;
}

/** 12450000 → "₹1,24,500.00" (Indian digit grouping). */
export function formatPaise(paise: number | null | undefined): string {
  if (paise == null || !Number.isFinite(paise)) return "—";
  const neg = paise < 0;
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100).toString();
  const p = (abs % 100).toString().padStart(2, "0");
  let grouped = rupees;
  if (rupees.length > 3) {
    const last3 = rupees.slice(-3);
    const rest = rupees.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
    grouped = `${rest},${last3}`;
  }
  return `${neg ? "-" : ""}₹${grouped}.${p}`;
}

/** Paise → plain editable string "124500.00" for form inputs. */
export function paiseToInput(paise: number | null | undefined): string {
  if (paise == null) return "";
  const abs = Math.abs(paise);
  return `${paise < 0 ? "-" : ""}${Math.floor(abs / 100)}.${(abs % 100).toString().padStart(2, "0")}`;
}

/** Parse an integer quantity like "500" or "1,000". Null if not a whole number. */
export function parseQuantity(input: string | number | null | undefined): number | null {
  if (input == null) return null;
  const s = String(input).trim().replace(/,/g, "");
  if (!/^-?\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}
