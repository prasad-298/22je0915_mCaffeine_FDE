import "server-only";
import { adminClient, sessionClient } from "./supabase";
import { ApiError } from "./http";

export interface CurrentUser {
  id: string;
  username: string;
  full_name: string;
  is_creator: boolean;
  is_approver: boolean;
}

/**
 * AUTHENTICATION: who is calling?
 * Accepts either the browser's Supabase session cookie or an
 * "Authorization: Bearer <access_token>" header (for curl/Postman/tests).
 * The token is verified by Supabase Auth on every request. No valid login => 401.
 */
export async function requireUser(req: Request): Promise<CurrentUser> {
  const header = req.headers.get("authorization");
  let userId: string | null = null;

  if (header?.toLowerCase().startsWith("bearer ")) {
    const { data, error } = await adminClient().auth.getUser(header.slice(7).trim());
    if (!error && data.user) userId = data.user.id;
  } else {
    const supabase = await sessionClient();
    const { data, error } = await supabase.auth.getUser();
    if (!error && data.user) userId = data.user.id;
  }
  if (!userId) throw new ApiError(401, "Please log in to continue.");

  // Roles are read from our own profiles table (writable only by the server), never from the client.
  const { data: profile, error } = await adminClient()
    .from("profiles")
    .select("id, username, full_name, is_creator, is_approver")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw error;
  if (!profile) throw new ApiError(401, "Your account is not set up. Contact an administrator.");
  return profile as CurrentUser;
}
