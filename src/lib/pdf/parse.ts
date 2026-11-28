// Turns the text layer of a PO PDF into structured fields.
// Step 1: decide whether the text is usable at all (garbled-text detection).
// Step 2: find header fields with label-tolerant regexes.
// Step 3: walk the line-item table row by row, joining wrapped descriptions.

import { parseMoneyToPaise, parseQuantity } from "../money";
import { parseDateToIso } from "../dates";
import type { LineItemInput } from "../validation";

export type ExtractionMethod = "text_layer" | "manual" | "ocr";

export interface ParsedPo {
  usable: boolean;
  reason: string | null; // why the text was rejected, if it was
  po_number: string | null;
  po_date: string | null;
  vendor_name: string | null;
  document_total_paise: number | null;
  line_items: LineItemInput[];
  warnings: string[];
}

// ---------------------------------------------------------------- usability --

const KEYWORDS = /\b(purchase|order|po|vendor|supplier|total|qty|quantity|amount|date|price|description|sku)\b/gi;

export interface TextQuality {
  usable: boolean;
  reason: string | null;
  stats: { chars: number; cleanRatio: number; wordRatio: number; keywordHits: number };
}

/**
 * Checks whether the text *makes sense*, not just how much there is.
 * - cleanRatio: share of characters that are ordinary ASCII letters/digits/punctuation or ₹.
 * - wordRatio: share of tokens that look like real words or numbers.
 * - keywordHits: PO vocabulary must appear (a PO always says "total", "qty", etc.).
 */
export function assessTextQuality(text: string): TextQuality {
  const compact = text.replace(/\s+/g, "");
  const chars = compact.length;
  const clean = (compact.match(/[A-Za-z0-9.,:;\-\/#()&₹%'"@+*_]/g) ?? []).length;
  const cleanRatio = chars ? clean / chars : 0;
  const tokens = text.split(/\s+/).filter(Boolean);
  const wordLike = tokens.filter((t) => /^[A-Za-z₹(]?[A-Za-z0-9][A-Za-z0-9.,:\-\/#()&%']*$/.test(t)).length;
  const wordRatio = tokens.length ? wordLike / tokens.length : 0;
  const keywordHits = new Set((text.match(KEYWORDS) ?? []).map((k) => k.toLowerCase())).size;
  const stats = { chars, cleanRatio, wordRatio, keywordHits };

  if (chars < 40) return { usable: false, reason: "The PDF has no text layer (it is probably a scan).", stats };
  if (cleanRatio < 0.9 || wordRatio < 0.6 || keywordHits < 3)
    return { usable: false, reason: "The PDF's text layer is garbled or unreadable.", stats };
  return { usable: true, reason: null, stats };
}

// ------------------------------------------------------------------- header --

const MONEY = String.raw`(?:₹|Rs\.?|INR)?\s*\d[\d,]*(?:\.\d{1,2})?`;
const DATE = String.raw`\d{1,2}[-/.]\d{1,2}[-/.]\d{4}|\d{1,2}[\s-]+[A-Za-z]{3,9}\.?[\s,-]+\d{4}|\d{4}-\d{2}-\d{2}`;

const PO_NUMBER_RES = [
  /(?:P\.?\s?O\.?\s*(?:Number|No\.?|#)|Purchase\s+Order\s+(?:Number|No\.?|#)|Order\s+(?:Number|No\.?|#))\s*[:\-]?\s*([A-Z0-9][A-Z0-9\-\/]*\d[A-Z0-9\-\/]*)/i,
];
const DATE_RES = [
  new RegExp(String.raw`(?:PO|P\.O\.|Order)\s*Date\s*[:\-]?\s*(${DATE})`, "i"),
  new RegExp(String.raw`\bDate\s*[:\-]?\s*(${DATE})`, "i"),
];
const VENDOR_RE = /(?:Vendor|Supplier)(?:\s+Name)?\s*[:\-]\s*([^\n]+)/i;
const TOTAL_RES = [
  new RegExp(String.raw`(?:PO\s+TOTAL|P\.O\.\s+TOTAL|GRAND\s+TOTAL|TOTAL\s+AMOUNT|NET\s+TOTAL)\s*[:\-]?\s*(${MONEY})`, "gi"),
  new RegExp(String.raw`^\s*TOTAL\s*[:\-]?\s*(${MONEY})\s*$`, "gim"),
];

function firstMatch(text: string, res: RegExp[]): string | null {
  for (const re of res) {
    const m = text.match(re);
    if (m?.[1]) return m[1].trim();
  }
  return null;
}

function lastGlobalMatch(text: string, res: RegExp[]): string | null {
  for (const re of res) {
    const all = [...text.matchAll(re)];
    if (all.length) return all[all.length - 1][1].trim();
  }
  return null;
}

function cleanVendor(raw: string | null): string | null {
  if (!raw) return null;
  // Stop at another label on the same line ("Vendor : ABC Industries   PO Date : ...").
  const v = raw.split(/\s{2,}|\b(?:PO|P\.O\.|Order)\s*(?:Date|No|Number|#)\b|\bDate\s*:/i)[0].trim().replace(/[,;:]$/, "");
  return v || null;
}

// --------------------------------------------------------------- line items --

const ROW_RE = new RegExp(
  String.raw`^(?:(\d{1,3})\s+)?([A-Z0-9][A-Z0-9\-\/.]*\d[A-Z0-9\-\/]*)\s+(.*?)\s+(\d[\d,]*)\s+(${MONEY})\s+(${MONEY})\s*$`,
  "i",
);
const TABLE_HEADER_RE = /\b(SKU|Item\s*Code|Code)\b.*\b(Qty|Quantity)\b/i;
const TABLE_END_RE = /\b(PO\s+TOTAL|GRAND\s+TOTAL|SUB\s*-?\s*TOTAL|TOTAL\s+AMOUNT|NET\s+TOTAL|^\s*TOTAL\b|TERMS|AUTHORI[SZ]ED|AMOUNT\s+IN\s+WORDS)/i;

function parseLineItems(lines: string[], warnings: string[]): LineItemInput[] {
  const start = lines.findIndex((l) => TABLE_HEADER_RE.test(l));
  if (start < 0) return [];
  const hasSr = /\b(Sr|S\.?\s?No)\b/i.test(lines[start]);
  const items: LineItemInput[] = [];
  let last: LineItemInput | null = null;

  for (const raw of lines.slice(start + 1)) {
    const line = raw.trim();
    if (!line) continue;
    if (TABLE_END_RE.test(line)) break;
    const m = line.match(ROW_RE);
    if (m && (hasSr || !m[1] || /[A-Z]/i.test(m[2]))) {
      // If there is no Sr. column but the regex grabbed a leading number, put it back.
      const sku = hasSr || !m[1] ? m[2] : `${m[1]} ${m[2]}`;
      last = {
        sku,
        description: m[3].trim() || null,
        quantity: parseQuantity(m[4]),
        unit_price_paise: parseMoneyToPaise(m[5]),
        line_total_paise: parseMoneyToPaise(m[6]),
      };
      items.push(last);
    } else if (last && !/\d[\d,]*\.\d{2}\s*$/.test(line)) {
      // Wrapped description: a text-only line directly under a row.
      last.description = `${last.description ?? ""} ${line}`.trim();
    } else {
      warnings.push(`Could not read table row: "${line.slice(0, 80)}"`);
    }
  }
  return items;
}

// --------------------------------------------------------------------- main --

export function parsePoText(text: string): ParsedPo {
  const quality = assessTextQuality(text);
  const empty: ParsedPo = {
    usable: false, reason: quality.reason, po_number: null, po_date: null,
    vendor_name: null, document_total_paise: null, line_items: [], warnings: [],
  };
  if (!quality.usable) return empty;

  const normalised = text.replace(/ /g, " ").replace(/\r/g, "");
  const lines = normalised.split("\n");
  const warnings: string[] = [];

  const poNumber = firstMatch(normalised, PO_NUMBER_RES);
  const rawDate = firstMatch(normalised, DATE_RES);
  const poDate = parseDateToIso(rawDate);
  if (rawDate && !poDate) warnings.push(`Date "${rawDate}" could not be understood.`);
  const vendor = cleanVendor(normalised.match(VENDOR_RE)?.[1] ?? null);
  const rawTotal = lastGlobalMatch(normalised, TOTAL_RES);
  const total = parseMoneyToPaise(rawTotal);
  const items = parseLineItems(lines, warnings);

  const found = [poNumber, poDate, vendor, total].filter((v) => v != null).length;
  if (found === 0 && items.length === 0) {
    return { ...empty, reason: "No purchase-order fields could be found in the text." };
  }
  if (!poNumber) warnings.push("PO number not found — please enter it.");
  if (!poDate) warnings.push("PO date not found — please enter it.");
  if (!vendor) warnings.push("Vendor not found — please enter it.");
  if (total == null) warnings.push("PO total not found — please enter it.");
  if (items.length === 0) warnings.push("No line items found — add them manually.");

  return {
    usable: true, reason: null,
    po_number: poNumber ? poNumber.toUpperCase() : null,
    po_date: poDate, vendor_name: vendor, document_total_paise: total,
    line_items: items, warnings,
  };
}
