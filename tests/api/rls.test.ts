// Defence in depth: the browser has the public anon key. Prove that a user who
// skips our API and talks to Supabase directly still cannot break the rules.
import { describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { PASSWORD } from "./helpers";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

async function as(username: string) {
  const sb = createClient(url, anon, { auth: { persistSession: false } });
  const { error } = await sb.auth.signInWithPassword({ email: `${username}@pepbrands.test`, password: PASSWORD });
  if (error) throw error;
  return sb;
}

describe("database policies (direct Supabase access with the anon key)", () => {
  it("anonymous users read nothing", async () => {
    const sb = createClient(url, anon, { auth: { persistSession: false } });
    const { data } = await sb.from("purchase_orders").select("id");
    expect(data ?? []).toEqual([]);
  });

  it("a creator only reads their own POs", async () => {
    const sb = await as("creator2");
    const { data: { user } } = await sb.auth.getUser();
    const { data, error } = await sb.from("purchase_orders").select("id, created_by");
    expect(error).toBeNull();
    expect((data ?? []).every((p) => p.created_by === user!.id)).toBe(true);
  });

  it("users cannot write POs or change their own role", async () => {
    const sb = await as("creator1");
    const { data: { user } } = await sb.auth.getUser();
    const upd = await sb.from("purchase_orders").update({ status: "APPROVED" }).eq("created_by", user!.id).select();
    expect(upd.data ?? []).toEqual([]);
    const role = await sb.from("profiles").update({ is_approver: true }).eq("id", user!.id).select();
    expect(role.data ?? []).toEqual([]);
  });

  it("audit history cannot be deleted or edited", async () => {
    const sb = await as("approver1");
    const del = await sb.from("po_actions").delete().gte("id", 0).select();
    expect(del.data ?? []).toEqual([]);
    const upd = await sb.from("po_actions").update({ remark: "tampered" }).gte("id", 0).select();
    expect(upd.data ?? []).toEqual([]);
  });

  it("the state-machine function cannot be called from the browser", async () => {
    const sb = await as("lead1");
    const { error } = await sb.rpc("transition_po", {
      p_po_id: "00000000-0000-0000-0000-000000000000", p_actor: "00000000-0000-0000-0000-000000000000", p_action: "APPROVE", p_remark: null,
    });
    expect(error).not.toBeNull(); // permission denied
  });
});
