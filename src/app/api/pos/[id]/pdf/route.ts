import { NextResponse } from "next/server";
import { requireUser } from "@/lib/server/auth";
import { route } from "@/lib/server/http";
import { signedPdfUrl } from "@/lib/server/po";

type Ctx = { params: Promise<{ id: string }> };

// GET /api/pos/:id/pdf — permission check, then redirect to a 60-second signed URL of the private file.
export const GET = route<Ctx>("/api/pos/:id/pdf", async (req, { params }) => {
  const user = await requireUser(req);
  return NextResponse.redirect(await signedPdfUrl(user, (await params).id), 302);
});
