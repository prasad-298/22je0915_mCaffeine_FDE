import { NextResponse } from "next/server";
import { requireUser } from "@/lib/server/auth";
import { ApiError, readJson, route } from "@/lib/server/http";
import { decidePo } from "@/lib/server/po";

type Ctx = { params: Promise<{ id: string }> };

// POST /api/pos/:id/decision  { decision: "APPROVE" | "REJECT", reason?: string }
export const POST = route<Ctx>("/api/pos/:id/decision", async (req, { params }) => {
  const user = await requireUser(req);
  const body = await readJson<{ decision?: string; reason?: unknown }>(req);
  if (body.decision !== "APPROVE" && body.decision !== "REJECT")
    throw new ApiError(400, 'decision must be "APPROVE" or "REJECT".');
  return NextResponse.json(await decidePo(user, (await params).id, body.decision, body.reason));
});
