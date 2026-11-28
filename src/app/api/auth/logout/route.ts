import { NextResponse } from "next/server";
import { sessionClient } from "@/lib/server/supabase";
import { route } from "@/lib/server/http";

export const POST = route("/api/auth/logout", async () => {
  const supabase = await sessionClient();
  await supabase.auth.signOut();
  return NextResponse.json({ ok: true });
});
