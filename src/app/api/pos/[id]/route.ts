import { NextResponse } from "next/server";
import { requireUser } from "@/lib/server/auth";
import { readJson, route } from "@/lib/server/http";
import { getPoDetail, savePo, type PoForm } from "@/lib/server/po";

type Ctx = { params: Promise<{ id: string }> };

// GET /api/pos/:id — 404 if it does not exist or you may not see it.
export const GET = route<Ctx>("/api/pos/:id", async (req, { params }) => {
  const user = await requireUser(req);
  return NextResponse.json(await getPoDetail(user, (await params).id));
});

// PUT /api/pos/:id — save edits (creator, DRAFT/REJECTED only). Returns the check results.
export const PUT = route<Ctx>("/api/pos/:id", async (req, { params }) => {
  const user = await requireUser(req);
  const validation = await savePo(user, (await params).id, await readJson<PoForm>(req));
  return NextResponse.json({ ok: true, validation });
});
