// AUTHORISATION rules, in one place, as pure functions (unit-tested).
// The API calls these before every read/write, and the Postgres function
// transition_po() repeats the critical ones inside the transaction.
//
// Status-code policy:
//   401 – not logged in (handled in lib/server/auth.ts)
//   403 – logged in but your role does not allow this action
//         (not an approver, or approving/rejecting your own PO)
//   404 – the PO does not exist OR you are not allowed to see it.
//         We deliberately do not say "exists but is not yours", so IDs of other
//         creators' POs cannot be probed.
//   409 – the action is not valid in the PO's current status (locked, already decided)
//   400 – the request itself is invalid (missing reason, failed checks)

export type PoStatus = "DRAFT" | "SUBMITTED" | "APPROVED" | "REJECTED";

export interface Actor {
  id: string;
  is_creator: boolean;
  is_approver: boolean;
}

export interface PoRef {
  created_by: string;
  status: PoStatus;
}

export type Decision = { ok: true } | { ok: false; status: 400 | 403 | 404 | 409; message: string };

const OK: Decision = { ok: true };
const NOT_FOUND: Decision = { ok: false, status: 404, message: "Purchase order not found." };

export function canView(user: Actor, po: PoRef): Decision {
  if (po.created_by === user.id) return OK;
  // Approvers see every PO that has entered the approval flow, never other people's drafts.
  if (user.is_approver && po.status !== "DRAFT") return OK;
  return NOT_FOUND;
}

export function canCreate(user: Actor): Decision {
  return user.is_creator ? OK : { ok: false, status: 403, message: "Only creators can upload purchase orders." };
}

export function canEdit(user: Actor, po: PoRef): Decision {
  if (po.created_by !== user.id) return canView(user, po).ok
    ? { ok: false, status: 403, message: "Only the creator of this PO can edit it." }
    : NOT_FOUND;
  if (po.status !== "DRAFT" && po.status !== "REJECTED")
    return { ok: false, status: 409, message: `This PO is ${po.status} and can no longer be edited.` };
  return OK;
}

export function canSubmit(user: Actor, po: PoRef): Decision {
  const e = canEdit(user, po);
  if (!e.ok) return e.status === 409 ? { ok: false, status: 409, message: `This PO is already ${po.status}.` } : e;
  return OK;
}

export function canDecide(user: Actor, po: PoRef): Decision {
  // Role check comes first and is the same whether or not the PO exists, so it leaks nothing.
  if (!user.is_approver) return { ok: false, status: 403, message: "Only approvers can approve or reject purchase orders." };
  if (!canView(user, po).ok) return NOT_FOUND;
  if (po.created_by === user.id)
    return { ok: false, status: 403, message: "You cannot approve or reject a purchase order you created." };
  if (po.status !== "SUBMITTED")
    return { ok: false, status: 409, message: `This PO is ${po.status}; only SUBMITTED POs can be approved or rejected.` };
  return OK;
}
