// Helpers for API tests that run against a live server + real Supabase.
export const BASE = (process.env.TEST_BASE_URL || "http://localhost:3000").replace(/\/$/, "");
export const PASSWORD = process.env.DEMO_PASSWORD || "";

export async function login(username: string, password = PASSWORD): Promise<{ status: number; token?: string }> {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username, password }),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, token: body.access_token };
}

export async function call(token: string | null, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) { headers["content-type"] = "application/json"; payload = JSON.stringify(body); }
  const res = await fetch(`${BASE}${path}`, { method, headers, body: payload, redirect: "manual" });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, body: json, headers: res.headers };
}

export function upload(token: string, pdf: Uint8Array, name = "po.pdf") {
  const fd = new FormData();
  fd.append("file", new Blob([pdf as BlobPart], { type: "application/pdf" }), name);
  return call(token, "POST", "/api/pos", fd);
}

/** Builds a tiny but valid digital PDF whose text layer contains the given lines. */
export function makePdf(lines: string[]): Uint8Array {
  const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const content = ["BT", "/F1 10 Tf", "40 800 Td", "14 TL", ...lines.map((l) => `(${esc(l)}) Tj T*`), "ET"].join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.forEach((o) => { out += `${String(o).padStart(10, "0")} 00000 n \n`; });
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

/** A PO PDF in the same layout as the samples. total defaults to the correct sum. */
export function poPdf(poNumber: string, opts: { total?: string; vendor?: string } = {}) {
  return makePdf([
    "PEP BRANDS PVT. LTD.",
    "PURCHASE ORDER",
    `PO Number : ${poNumber}    PO Date : 15-11-2026`,
    `Vendor : ${opts.vendor ?? "Test Vendor Pvt Ltd"}`,
    "SKU Description Qty Unit Price Amount",
    "MC-001 Body Wash 200ml 500 Rs.120.00 Rs.60,000.00",
    "MC-014 Coffee Face Scrub 100g 300 Rs.95.00 Rs.28,500.00",
    `PO TOTAL : Rs.${opts.total ?? "88,500.00"}`,
    "Authorised Signatory",
  ]);
}
