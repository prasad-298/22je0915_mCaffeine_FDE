// Reads the text layer of a PDF buffer (server only).
// unpdf ships a serverless build of Mozilla's pdf.js, so it works on Vercel
// without native dependencies.
import { extractText, getDocumentProxy } from "unpdf";
import { parsePoText, type ParsedPo, type ExtractionMethod } from "./parse";

export interface ExtractionResult extends ParsedPo {
  method: ExtractionMethod;
  pages: number;
}

export function isPdfBuffer(buf: Uint8Array): boolean {
  // Every PDF starts with "%PDF-". We check the bytes, not just the file name/MIME type.
  return buf.length > 5 && buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46 && buf[4] === 0x2d;
}

export async function extractPdfText(buf: Uint8Array): Promise<{ text: string; pages: number }> {
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const { totalPages, text } = await extractText(pdf, { mergePages: true });
  return { text: Array.isArray(text) ? text.join("\n") : text, pages: totalPages };
}

export async function extractPo(buf: Uint8Array): Promise<ExtractionResult> {
  let text = "";
  let pages = 0;
  try {
    ({ text, pages } = await extractPdfText(buf));
  } catch {
    return {
      usable: false, reason: "The PDF could not be opened for reading.", method: "manual", pages: 0,
      po_number: null, po_date: null, vendor_name: null, document_total_paise: null, line_items: [], warnings: [],
    };
  }
  const parsed = parsePoText(text);
  return { ...parsed, method: parsed.usable ? "text_layer" : "manual", pages };
}
