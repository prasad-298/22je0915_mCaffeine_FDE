import "server-only";
import { adminClient } from "./supabase";
import { ApiError, log } from "./http";
import { PDF_BUCKET } from "./env";
import type { CurrentUser } from "./auth";
import { canCreate, canDecide, canEdit, canSubmit, canView, type Decision, type PoStatus } from "../authz";
import { validatePo, type LineItemInput, type PoInput, type ValidationIssue } from "../validation";
import { parseMoneyToPaise, parseQuantity } from "../money";
import { parseDateToIso } from "../dates";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PoRow {
  id: string;
  po_number: string | null;
  po_date: string | null;
  vendor_name: string | null;
  document_total_paise: number | null;
  status: PoStatus;
  extraction_method: string;
  extraction_note: string | null;
  pdf_path: string;
  pdf_filename: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  submitted_at: string | null;
  decided_at: string | null;
}

function enforce(d: Decision) {
  if (!d.ok) throw new ApiError(d.status, d.message);
}

/** Map errors raised inside our Postgres functions to HTTP errors. */
function mapDbError(err: { code?: string; message?: string } | null, poNumber?: string | null): never {
  if (!err) throw new ApiError(500, "Unknown database error");
  if (err.code === "23505") {
    // Unique constraint: say the number exists, never whose PO it is or what's in it.
    throw new ApiError(409, `PO number ${poNumber ? poNumber + " " : ""}already exists. Duplicate purchase orders are not allowed.`, {
      issues: [{ field: "po_number", message: "This PO number already exists." }],
    });
  }
  const m = err.message ?? "";
  if (m.includes("NOT_FOUND")) throw new ApiError(404, "Purchase order not found.");
  if (m.includes("SELF_APPROVAL")) throw new ApiError(403, "You cannot approve or reject a purchase order you created.");
  if (m.includes("FORBIDDEN")) throw new ApiError(403, "You do not have permission to do that.");
  if (m.includes("INVALID_TRANSITION")) throw new ApiError(409, "This PO's status has changed; the action is no longer allowed. Refresh the page.");
  if (m.includes("LOCKED")) throw new ApiError(409, "This PO is locked and can no longer be edited.");
  if (m.includes("REASON_REQUIRED")) throw new ApiError(400, "A reason is required to reject a purchase order.");
  throw new Error(`Database error ${err.code ?? ""}: ${m}`);
}

async function loadPo(id: string): Promise<PoRow | null> {
  if (!UUID_RE.test(id)) return null;
  const { data, error } = await adminClient().from("purchase_orders").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  return data as PoRow | null;
}

/** Load a PO the user is allowed to see, or throw 404. */
async function loadVisiblePo(user: CurrentUser, id: string): Promise<PoRow> {
  const po = await loadPo(id);
  if (!po) throw new ApiError(404, "Purchase order not found.");
  enforce(canView(user, po));
  return po;
}

async function usernames(ids: string[]): Promise<Record<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return {};
  const { data, error } = await adminClient().from("profiles").select("id, username, full_name").in("id", unique);
  if (error) throw error;
  return Object.fromEntries((data ?? []).map((p) => [p.id, `${p.full_name} (${p.username})`]));
}

async function loadItems(poId: string): Promise<LineItemInput[]> {
  const { data, error } = await adminClient()
    .from("po_line_items")
    .select("sku, description, quantity, unit_price_paise, line_total_paise")
    .eq("po_id", poId)
    .order("line_no");
  if (error) throw error;
  return (data ?? []) as LineItemInput[];
}

function toPoInput(po: PoRow, items: LineItemInput[]): PoInput {
  return {
    po_number: po.po_number, po_date: po.po_date, vendor_name: po.vendor_name,
    document_total_paise: po.document_total_paise, line_items: items,
  };
}

// ------------------------------------------------------------------ reads --

export async function listPos(user: CurrentUser) {
  const db = adminClient();
  const cols = "id, po_number, po_date, vendor_name, document_total_paise, status, created_by, created_at, updated_at, submitted_at, decided_at";
  // Creators: only their own rows (the filter is applied in the query, not after).
  const mine = user.is_creator
    ? await db.from("purchase_orders").select(cols).eq("created_by", user.id).order("updated_at", { ascending: false })
    : { data: [], error: null };
  if (mine.error) throw mine.error;
  // Approvers: SUBMITTED from everyone (queue) + recently decided.
  const queue = user.is_approver
    ? await db.from("purchase_orders").select(cols).eq("status", "SUBMITTED").order("submitted_at", { ascending: true })
    : { data: [], error: null };
  if (queue.error) throw queue.error;
  const decided = user.is_approver
    ? await db.from("purchase_orders").select(cols).in("status", ["APPROVED", "REJECTED"]).order("decided_at", { ascending: false }).limit(50)
    : { data: [], error: null };
  if (decided.error) throw decided.error;

  const names = await usernames([...(queue.data ?? []), ...(decided.data ?? [])].map((p) => p.created_by));
  const withName = (rows: typeof queue.data) =>
    (rows ?? []).map((p) => ({ ...p, creator_name: names[p.created_by] ?? null, is_mine: p.created_by === user.id }));
  return { mine: mine.data ?? [], queue: withName(queue.data), decided: withName(decided.data) };
}

export async function getPoDetail(user: CurrentUser, id: string) {
  const po = await loadVisiblePo(user, id);
  const items = await loadItems(po.id);
  const { data: actions, error } = await adminClient()
    .from("po_actions")
    .select("id, action, from_status, to_status, remark, created_at, actor_id")
    .eq("po_id", po.id)
    .order("id");
  if (error) throw error;
  const names = await usernames([po.created_by, ...(actions ?? []).map((a) => a.actor_id)]);
  const validation = validatePo(toPoInput(po, items));
  return {
    po: { ...po, creator_name: names[po.created_by] ?? null },
    line_items: items,
    actions: (actions ?? []).map((a) => ({ ...a, actor_name: names[a.actor_id] ?? "Unknown" })),
    validation,
    permissions: {
      can_edit: canEdit(user, po).ok,
      can_submit: canSubmit(user, po).ok,
      can_decide: canDecide(user, po).ok,
      decide_blocked_reason: user.is_approver && po.status === "SUBMITTED" && po.created_by === user.id
        ? "You created this PO, so another approver must decide it." : null,
    },
  };
}

export async function signedPdfUrl(user: CurrentUser, id: string): Promise<string> {
  const po = await loadVisiblePo(user, id);
  const { data, error } = await adminClient().storage.from(PDF_BUCKET).createSignedUrl(po.pdf_path, 60, {
    download: false,
  });
  if (error || !data) throw new Error(`Could not sign PDF URL: ${error?.message}`);
  return data.signedUrl;
}

// ----------------------------------------------------------------- writes --

/** Raw form values as the browser sends them (strings). The server parses them itself. */
export interface PoForm {
  po_number?: unknown;
  po_date?: unknown;
  vendor_name?: unknown;
  document_total?: unknown;
  line_items?: Array<{ sku?: unknown; description?: unknown; quantity?: unknown; unit_price?: unknown; line_total?: unknown }>;
}

const str = (v: unknown): string | null => (v == null ? null : String(v).trim() || null);

/** Parse untrusted form input into typed values. Unparseable values become field issues. */
export function parseForm(form: PoForm): { input: PoInput; issues: ValidationIssue[] } {
  const issues: ValidationIssue[] = [];
  const money = (raw: unknown, field: string, label: string) => {
    const s = str(raw);
    if (s == null) return null;
    const v = parseMoneyToPaise(s);
    if (v == null) issues.push({ field, message: `${label} "${s}" is not a valid amount.` });
    return v;
  };
  const dateRaw = str(form.po_date);
  const po_date = dateRaw ? parseDateToIso(dateRaw) : null;
  if (dateRaw && !po_date) issues.push({ field: "po_date", message: `"${dateRaw}" is not a valid date (use DD-MM-YYYY).` });
  const poNumber = str(form.po_number);
  if (poNumber && (poNumber.length > 50 || !/^[A-Za-z0-9][A-Za-z0-9\-\/_.]*$/.test(poNumber)))
    issues.push({ field: "po_number", message: "PO number may contain only letters, digits, - / _ ." });

  const rawItems = Array.isArray(form.line_items) ? form.line_items.slice(0, 200) : [];
  const line_items: LineItemInput[] = rawItems.map((li, i) => {
    const qRaw = str(li.quantity);
    const quantity = qRaw == null ? null : parseQuantity(qRaw);
    if (qRaw != null && quantity == null) issues.push({ field: `line_items.${i}.quantity`, message: `Line ${i + 1}: quantity "${qRaw}" must be a whole number.` });
    return {
      sku: str(li.sku)?.slice(0, 60) ?? null,
      description: str(li.description)?.slice(0, 500) ?? null,
      quantity,
      unit_price_paise: money(li.unit_price, `line_items.${i}.unit_price_paise`, `Line ${i + 1}: unit price`),
      line_total_paise: money(li.line_total, `line_items.${i}.line_total_paise`, `Line ${i + 1}: line total`),
    };
  });

  return {
    input: {
      po_number: poNumber ? poNumber.toUpperCase() : null,
      po_date,
      vendor_name: str(form.vendor_name)?.slice(0, 200) ?? null,
      document_total_paise: money(form.document_total, "document_total_paise", "PO total"),
      line_items,
    },
    issues,
  };
}

const header = (i: PoInput) => ({
  po_number: i.po_number, po_date: i.po_date, vendor_name: i.vendor_name, document_total_paise: i.document_total_paise,
});

export async function poNumberExists(poNumber: string, excludeId?: string): Promise<boolean> {
  let q = adminClient().from("purchase_orders").select("id", { count: "exact", head: true }).eq("po_number", poNumber.toUpperCase());
  if (excludeId) q = q.neq("id", excludeId);
  const { count, error } = await q;
  if (error) throw error;
  return (count ?? 0) > 0;
}

export async function createPoFromUpload(
  user: CurrentUser,
  file: { bytes: Uint8Array; filename: string },
  extracted: { input: PoInput; method: string; note: string | null },
) {
  enforce(canCreate(user));
  const poNumber = extracted.input.po_number;

  // Friendly early duplicate check (before we store the file). The UNIQUE constraint below is the real guard.
  if (poNumber && (await poNumberExists(poNumber))) mapDbError({ code: "23505" }, poNumber);

  const path = `${user.id}/${crypto.randomUUID()}.pdf`;
  const up = await adminClient().storage.from(PDF_BUCKET).upload(path, file.bytes, {
    contentType: "application/pdf", upsert: false,
  });
  if (up.error) throw new Error(`Storage upload failed: ${up.error.message}`);

  const { data, error } = await adminClient().rpc("create_po", {
    p_actor: user.id, p_header: header(extracted.input), p_items: extracted.input.line_items,
    p_pdf_path: path, p_pdf_filename: file.filename.slice(0, 200), p_method: extracted.method, p_note: extracted.note,
  });
  if (error) {
    await adminClient().storage.from(PDF_BUCKET).remove([path]); // don't leave orphan files
    mapDbError(error, poNumber);
  }
  log("info", "PO created", { po_id: data, user: user.username, method: extracted.method });
  return data as string;
}

export async function savePo(user: CurrentUser, id: string, form: PoForm) {
  const po = await loadPo(id);
  if (!po) throw new ApiError(404, "Purchase order not found.");
  enforce(canEdit(user, po));
  const { input, issues } = parseForm(form);
  if (issues.length) throw new ApiError(400, "Some values could not be understood. Please correct the highlighted fields.", { issues });

  const { error } = await adminClient().rpc("save_po", {
    p_po_id: id, p_actor: user.id, p_header: header(input), p_items: input.line_items,
  });
  if (error) mapDbError(error, input.po_number);
  return validatePo(input);
}

export async function submitPo(user: CurrentUser, id: string) {
  const po = await loadPo(id);
  if (!po) throw new ApiError(404, "Purchase order not found.");
  enforce(canSubmit(user, po));

  // Re-run every check on what is stored in the database, whatever the browser showed.
  const result = validatePo(toPoInput(po, await loadItems(id)));
  if (!result.valid) {
    throw new ApiError(400, "This PO has problems that must be fixed before it can be submitted.", { issues: result.issues });
  }
  // Check 5: the stored number is already protected by the UNIQUE constraint; this explicit check
  // documents the rule and guards against any future relaxation of the constraint.
  if (po.po_number && (await poNumberExists(po.po_number, id))) mapDbError({ code: "23505" }, po.po_number);

  return transition(user, id, "SUBMIT", null);
}

export async function decidePo(user: CurrentUser, id: string, decision: "APPROVE" | "REJECT", reason: unknown) {
  // Role check first: non-approvers get 403 whether or not the PO exists.
  if (!user.is_approver) throw new ApiError(403, "Only approvers can approve or reject purchase orders.");
  const remark = typeof reason === "string" ? reason.trim() : "";
  if (decision === "REJECT" && !remark) throw new ApiError(400, "A reason is required to reject a purchase order.");
  if (remark.length > 1000) throw new ApiError(400, "Reason is too long (max 1000 characters).");
  const po = await loadPo(id);
  if (!po) throw new ApiError(404, "Purchase order not found.");
  enforce(canDecide(user, po));
  return transition(user, id, decision, remark || null);
}

async function transition(user: CurrentUser, id: string, action: string, remark: string | null) {
  // transition_po locks the row and re-checks every rule inside one transaction (atomic).
  const { data, error } = await adminClient().rpc("transition_po", {
    p_po_id: id, p_actor: user.id, p_action: action, p_remark: remark,
  });
  if (error) mapDbError(error);
  log("info", "PO transition", { po_id: id, user: user.username, action, result: data });
  return data as { id: string; status: PoStatus; action: string };
}
