import { NextResponse } from "next/server";
import { requireUser } from "@/lib/server/auth";
import { ApiError, route } from "@/lib/server/http";
import { MAX_PDF_BYTES } from "@/lib/server/env";
import { createPoFromUpload, listPos } from "@/lib/server/po";
import { extractPo, isPdfBuffer } from "@/lib/pdf/extract";
import { validatePo } from "@/lib/validation";

export const runtime = "nodejs";
export const maxDuration = 30;

// GET /api/pos — creators get their own POs; approvers also get the SUBMITTED queue.
export const GET = route("/api/pos", async (req) => {
  const user = await requireUser(req);
  return NextResponse.json(await listPos(user));
});

// POST /api/pos (multipart/form-data, field "file") — upload a PDF, extract it, create a DRAFT.
export const POST = route("/api/pos", async (req) => {
  const user = await requireUser(req);
  if (!user.is_creator) throw new ApiError(403, "Only creators can upload purchase orders.");

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!file || typeof file === "string") throw new ApiError(400, "Choose a PDF file to upload.");
  if (file.size === 0) throw new ApiError(400, "The file is empty.");
  if (file.size > MAX_PDF_BYTES) throw new ApiError(413, "The file is larger than 5 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!isPdfBuffer(bytes)) throw new ApiError(415, "Only PDF files are accepted.");

  const ex = await extractPo(bytes);
  const input = {
    po_number: ex.po_number, po_date: ex.po_date, vendor_name: ex.vendor_name,
    document_total_paise: ex.document_total_paise, line_items: ex.line_items,
  };
  const note = ex.usable
    ? (ex.warnings.length ? ex.warnings.join(" ") : null)
    : `${ex.reason} Automatic extraction is unavailable — please enter the details manually.`;

  const id = await createPoFromUpload(user, { bytes, filename: file.name || "po.pdf" }, { input, method: ex.method, note });
  return NextResponse.json(
    { id, extraction: { usable: ex.usable, method: ex.method, reason: ex.reason, warnings: ex.warnings }, validation: validatePo(input) },
    { status: 201 },
  );
});
