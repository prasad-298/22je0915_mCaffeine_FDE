import { NextResponse } from "next/server";
import { sessionClient } from "@/lib/server/supabase";
import { ApiError, readJson, route } from "@/lib/server/http";
import { EMAIL_DOMAIN } from "@/lib/server/env";

// POST /api/auth/login  { username, password }
// Supabase Auth verifies the password against its bcrypt hash and sets session cookies.
// The access_token is also returned so API clients (curl, tests) can use "Authorization: Bearer".
export const POST = route("/api/auth/login", async (req) => {
  const body = await readJson<{ username?: string; password?: string }>(req);
  const username = String(body.username ?? "").trim().toLowerCase();
  const password = String(body.password ?? "");
  if (!username || !password) throw new ApiError(400, "Enter your username and password.");
  const email = username.includes("@") ? username : `${username}@${EMAIL_DOMAIN}`;

  const supabase = await sessionClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw new ApiError(401, "Invalid username or password.");
  return NextResponse.json({ ok: true, access_token: data.session.access_token, expires_at: data.session.expires_at });
});
