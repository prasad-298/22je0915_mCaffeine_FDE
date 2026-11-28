import { NextResponse } from "next/server";
import { adminClient } from "@/lib/server/supabase";
import { log } from "@/lib/server/http";

export const dynamic = "force-dynamic";

// GET /health — 200 only if the app is up AND the database answers a real query.
export async function GET() {
  const started = Date.now();
  try {
    const { data, error } = await adminClient().rpc("health_ping");
    if (error || data !== 1) throw new Error(error?.message ?? "unexpected response");
    return NextResponse.json({ status: "ok", database: "ok", latency_ms: Date.now() - started, time: new Date().toISOString() });
  } catch (err) {
    log("error", "Health check failed: database unreachable", { error: err instanceof Error ? err.message : String(err) });
    return NextResponse.json({ status: "error", database: "unreachable", time: new Date().toISOString() }, { status: 503 });
  }
}
