import { NextResponse } from "next/server";
import { requireUser } from "@/lib/server/auth";
import { route } from "@/lib/server/http";

export const GET = route("/api/me", async (req) => NextResponse.json({ user: await requireUser(req) }));
