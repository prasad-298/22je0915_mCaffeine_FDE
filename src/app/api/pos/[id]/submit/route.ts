import { NextResponse } from "next/server";
import { requireUser } from "@/lib/server/auth";
import { route } from "@/lib/server/http";
import { submitPo } from "@/lib/server/po";

type Ctx = { params: Promise<{ id: string }> };

// POST /api/pos/:id/submit — DRAFT→SUBMITTED or REJECTED→SUBMITTED (resubmit). Checks re-run here.
export const POST = route<Ctx>("/api/pos/:id/submit", async (req, { params }) => {
  const user = await requireUser(req);
  return NextResponse.json(await submitPo(user, (await params).id));
});
