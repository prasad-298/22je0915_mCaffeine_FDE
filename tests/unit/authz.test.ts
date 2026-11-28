import { describe, expect, it } from "vitest";
import { canDecide, canEdit, canSubmit, canView, type Actor, type PoStatus } from "@/lib/authz";

const creator1: Actor = { id: "c1", is_creator: true, is_approver: false };
const creator2: Actor = { id: "c2", is_creator: true, is_approver: false };
const approver1: Actor = { id: "a1", is_creator: false, is_approver: true };
const lead1: Actor = { id: "l1", is_creator: true, is_approver: true };
const po = (created_by: string, status: PoStatus) => ({ created_by, status });

describe("authorisation rules", () => {
  it("creator cannot see another creator's PO (404)", () => {
    expect(canView(creator2, po("c1", "DRAFT"))).toMatchObject({ ok: false, status: 404 });
    expect(canView(creator2, po("c1", "SUBMITTED"))).toMatchObject({ ok: false, status: 404 });
  });
  it("approver sees submitted POs but not other people's drafts", () => {
    expect(canView(approver1, po("c1", "SUBMITTED")).ok).toBe(true);
    expect(canView(approver1, po("c1", "DRAFT"))).toMatchObject({ ok: false, status: 404 });
  });
  it("non-approver cannot approve (403)", () => {
    expect(canDecide(creator1, po("c2", "SUBMITTED"))).toMatchObject({ ok: false, status: 403 });
    expect(canDecide(creator1, po("c1", "SUBMITTED"))).toMatchObject({ ok: false, status: 403 });
  });
  it("lead1 cannot approve their own PO (403) but can approve others", () => {
    expect(canDecide(lead1, po("l1", "SUBMITTED"))).toMatchObject({ ok: false, status: 403 });
    expect(canDecide(lead1, po("c1", "SUBMITTED")).ok).toBe(true);
  });
  it("only SUBMITTED can be decided (409)", () => {
    for (const s of ["APPROVED", "REJECTED"] as const) expect(canDecide(approver1, po("c1", s))).toMatchObject({ ok: false, status: 409 });
  });
  it("creator edits only DRAFT/REJECTED", () => {
    expect(canEdit(creator1, po("c1", "DRAFT")).ok).toBe(true);
    expect(canEdit(creator1, po("c1", "REJECTED")).ok).toBe(true);
    expect(canEdit(creator1, po("c1", "SUBMITTED"))).toMatchObject({ ok: false, status: 409 });
    expect(canEdit(creator1, po("c1", "APPROVED"))).toMatchObject({ ok: false, status: 409 });
  });
  it("approver cannot edit PO contents", () => {
    expect(canEdit(approver1, po("c1", "SUBMITTED"))).toMatchObject({ ok: false, status: 403 });
  });
  it("only the creator can submit", () => {
    expect(canSubmit(creator2, po("c1", "DRAFT"))).toMatchObject({ ok: false, status: 404 });
    expect(canSubmit(creator1, po("c1", "SUBMITTED"))).toMatchObject({ ok: false, status: 409 });
  });
});
