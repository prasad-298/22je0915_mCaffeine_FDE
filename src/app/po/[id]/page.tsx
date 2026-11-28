"use client";

import Link from "next/link";
import { use, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { api, ClientApiError, type Issue } from "@/components/api";
import { MethodBadge, StatusBadge } from "@/components/StatusBadge";
import { formatIsoDate, formatPaise, formatTimestamp, paiseToInput } from "@/components/format";
import { parseMoneyToPaise, parseQuantity } from "@/lib/money";
import { parseDateToIso } from "@/lib/dates";
import { validatePo, type LineItemInput } from "@/lib/validation";

interface Detail {
  po: {
    id: string; po_number: string | null; po_date: string | null; vendor_name: string | null;
    document_total_paise: number | null; status: string; extraction_method: string; extraction_note: string | null;
    pdf_filename: string | null; creator_name: string | null; created_at: string;
  };
  line_items: LineItemInput[];
  actions: { id: number; action: string; from_status: string | null; to_status: string; remark: string | null; created_at: string; actor_name: string }[];
  permissions: { can_edit: boolean; can_submit: boolean; can_decide: boolean; decide_blocked_reason: string | null };
}

interface ItemForm { sku: string; description: string; quantity: string; unit_price: string; line_total: string }
interface Form { po_number: string; po_date: string; vendor_name: string; document_total: string; line_items: ItemForm[] }

const toForm = (d: Detail): Form => ({
  po_number: d.po.po_number ?? "",
  po_date: d.po.po_date ? formatIsoDate(d.po.po_date) : "",
  vendor_name: d.po.vendor_name ?? "",
  document_total: paiseToInput(d.po.document_total_paise),
  line_items: d.line_items.map((li) => ({
    sku: li.sku ?? "", description: li.description ?? "", quantity: li.quantity?.toString() ?? "",
    unit_price: paiseToInput(li.unit_price_paise), line_total: paiseToInput(li.line_total_paise),
  })),
});

// Client-side preview of the same checks the server runs (the server's answer is what counts).
function preview(form: Form) {
  const parseIssues: Issue[] = [];
  const money = (s: string, field: string) => {
    if (!s.trim()) return null;
    const v = parseMoneyToPaise(s);
    if (v == null) parseIssues.push({ field, message: `"${s}" is not a valid amount.` });
    return v;
  };
  const po_date = form.po_date.trim() ? parseDateToIso(form.po_date) : null;
  if (form.po_date.trim() && !po_date) parseIssues.push({ field: "po_date", message: "Use DD-MM-YYYY." });
  const items: LineItemInput[] = form.line_items.map((li, i) => {
    const q = li.quantity.trim() ? parseQuantity(li.quantity) : null;
    if (li.quantity.trim() && q == null) parseIssues.push({ field: `line_items.${i}.quantity`, message: `Line ${i + 1}: quantity must be a whole number.` });
    return {
      sku: li.sku || null, description: li.description || null, quantity: q,
      unit_price_paise: money(li.unit_price, `line_items.${i}.unit_price_paise`),
      line_total_paise: money(li.line_total, `line_items.${i}.line_total_paise`),
    };
  });
  const result = validatePo({
    po_number: form.po_number || null, po_date, vendor_name: form.vendor_name || null,
    document_total_paise: money(form.document_total, "document_total_paise"), line_items: items,
  });
  return { ...result, issues: [...parseIssues, ...result.issues] };
}

function PoPage({ id }: { id: string }) {
  const params = useSearchParams();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [serverIssues, setServerIssues] = useState<Issue[]>([]);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");
  const [dirty, setDirty] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await api<Detail>(`/api/pos/${id}`);
      setDetail(d);
      setForm(toForm(d));
      setDirty(false);
    } catch (e) {
      setLoadError(e instanceof ClientApiError ? e.message : "Could not load this PO.");
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const check = useMemo(() => (form ? preview(form) : null), [form]);

  if (loadError) return <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{loadError} <Link className="underline" href="/dashboard">Back to dashboard</Link></p>;
  if (!detail || !form || !check) return <p className="text-sm text-slate-500">Loading…</p>;

  const { po, permissions } = detail;
  const editable = permissions.can_edit;
  const issues = editable ? [...serverIssues, ...check.issues] : check.issues;
  const hasIssue = (field: string) => issues.some((i) => i.field === field);
  const cls = (field: string) => `input ${hasIssue(field) ? "input-error" : ""}`;

  const set = (patch: Partial<Form>) => { setForm({ ...form, ...patch }); setDirty(true); setServerIssues([]); };
  const setItem = (i: number, patch: Partial<ItemForm>) =>
    set({ line_items: form.line_items.map((li, j) => (j === i ? { ...li, ...patch } : li)) });

  async function run(fn: () => Promise<string>) {
    setBusy(true);
    setMessage(null);
    try {
      const text = await fn();
      setMessage({ kind: "ok", text });
      await load();
    } catch (e) {
      if (e instanceof ClientApiError) {
        setMessage({ kind: "error", text: e.message });
        setServerIssues(e.issues);
      } else setMessage({ kind: "error", text: "Something went wrong." });
    } finally {
      setBusy(false);
    }
  }

  const save = () => api(`/api/pos/${id}`, { method: "PUT", body: JSON.stringify(form) });
  const onSave = () => run(async () => { await save(); return "Draft saved."; });
  const onSubmit = () => run(async () => {
    if (dirty) await save();
    const r = await api<{ action: string }>(`/api/pos/${id}/submit`, { method: "POST" });
    return r.action === "RESUBMIT" ? "PO resubmitted for approval." : "PO submitted for approval.";
  });
  const decide = (decision: "APPROVE" | "REJECT") => run(async () => {
    await api(`/api/pos/${id}/decision`, { method: "POST", body: JSON.stringify({ decision, reason }) });
    setReason("");
    return decision === "APPROVE" ? "PO approved." : "PO rejected.";
  });

  return (
    <div className="space-y-5">
      <Link href="/dashboard" className="text-sm text-indigo-700 hover:underline">← Back to dashboard</Link>

      {/* Header bar */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-xl font-semibold">{po.po_number ?? "New purchase order"}</h1>
            <StatusBadge status={po.status} />
          </div>
          <p className="mt-1 text-sm text-slate-500">
            Created by {po.creator_name} · {formatTimestamp(po.created_at)} · <MethodBadge method={po.extraction_method} />
          </p>
        </div>
        <a href={`/api/pos/${id}/pdf`} target="_blank" rel="noreferrer" className="btn-secondary">
          Open original PDF{po.pdf_filename ? ` (${po.pdf_filename})` : ""}
        </a>
      </div>

      {params.get("uploaded") && po.extraction_method === "manual" && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <strong>Automatic extraction is unavailable for this PDF.</strong> {po.extraction_note?.replace(/ Automatic extraction.*$/, "")}{" "}
          Please enter the details by hand from the original PDF.
        </div>
      )}
      {params.get("uploaded") && po.extraction_method === "text_layer" && (
        <div className="rounded-md border border-indigo-200 bg-indigo-50 p-3 text-sm text-indigo-900">
          Values were read from the PDF. Please review them against the original before submitting.
          {po.extraction_note && <span className="block text-indigo-700">{po.extraction_note}</span>}
        </div>
      )}
      {message && (
        <div role="status" className={`rounded-md p-3 text-sm ${message.kind === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>{message.text}</div>
      )}
      {(po.status === "SUBMITTED" || po.status === "APPROVED") && (
        <p className="text-xs text-slate-500">This PO is {po.status} and is locked against editing.</p>
      )}

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          {/* Header fields */}
          <section className="card p-5">
            <h2 className="mb-4 font-semibold">PO details</h2>
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="label">PO number</label>
                <input className={cls("po_number")} value={form.po_number} disabled={!editable} onChange={(e) => set({ po_number: e.target.value })} placeholder="PO-2026-001" />
              </div>
              <div>
                <label className="label">PO date</label>
                <input className={cls("po_date")} value={form.po_date} disabled={!editable} onChange={(e) => set({ po_date: e.target.value })} placeholder="DD-MM-YYYY" />
              </div>
              <div>
                <label className="label">Vendor</label>
                <input className={cls("vendor_name")} value={form.vendor_name} disabled={!editable} onChange={(e) => set({ vendor_name: e.target.value })} placeholder="Vendor name" />
              </div>
            </div>
          </section>

          {/* Line items */}
          <section className="card">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
              <h2 className="font-semibold">Line items</h2>
              {editable && (
                <button className="btn-secondary" onClick={() => set({ line_items: [...form.line_items, { sku: "", description: "", quantity: "", unit_price: "", line_total: "" }] })}>
                  + Add line
                </button>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="th w-8">#</th><th className="th w-28">SKU</th><th className="th">Description</th>
                    <th className="th w-24 text-right">Qty</th><th className="th w-32 text-right">Unit price (₹)</th>
                    <th className="th w-36 text-right">Line total (₹)</th>{editable && <th className="th w-8" />}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {form.line_items.map((li, i) => (
                    <tr key={i} className="align-top">
                      <td className="td pt-4 text-slate-400">{i + 1}</td>
                      <td className="px-1 py-2"><input className={cls(`line_items.${i}.sku`)} value={li.sku} disabled={!editable} onChange={(e) => setItem(i, { sku: e.target.value })} /></td>
                      <td className="px-1 py-2"><textarea rows={1} className={`${cls(`line_items.${i}.description`)} min-w-48 resize-y`} value={li.description} disabled={!editable} onChange={(e) => setItem(i, { description: e.target.value })} /></td>
                      <td className="px-1 py-2"><input className={`${cls(`line_items.${i}.quantity`)} text-right`} value={li.quantity} disabled={!editable} onChange={(e) => setItem(i, { quantity: e.target.value })} /></td>
                      <td className="px-1 py-2"><input className={`${cls(`line_items.${i}.unit_price_paise`)} text-right`} value={li.unit_price} disabled={!editable} onChange={(e) => setItem(i, { unit_price: e.target.value })} /></td>
                      <td className="px-1 py-2"><input className={`${cls(`line_items.${i}.line_total_paise`)} text-right`} value={li.line_total} disabled={!editable} onChange={(e) => setItem(i, { line_total: e.target.value })} /></td>
                      {editable && (
                        <td className="px-1 py-2">
                          <button title="Remove line" className="rounded p-2 text-slate-400 hover:bg-red-50 hover:text-red-600" onClick={() => set({ line_items: form.line_items.filter((_, j) => j !== i) })}>✕</button>
                        </td>
                      )}
                    </tr>
                  ))}
                  {!form.line_items.length && (
                    <tr><td colSpan={7} className="px-5 py-6 text-center text-sm text-slate-500">No line items. {editable && "Add them with “+ Add line”."}</td></tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Footer: totals */}
            <div className="grid gap-4 border-t border-slate-200 bg-slate-50 px-5 py-4 sm:grid-cols-3">
              <div>
                <label className="label">PO total on document (₹)</label>
                <input className={`${cls("document_total_paise")} text-right`} value={form.document_total} disabled={!editable} onChange={(e) => set({ document_total: e.target.value })} placeholder="0.00" />
              </div>
              <div>
                <span className="label">Calculated total (sum of lines)</span>
                <p className="py-2 text-right text-sm font-semibold tabular-nums">{formatPaise(check.calculated_total_paise)}</p>
              </div>
              <div>
                <span className="label">Validation</span>
                <p className="py-2 text-sm">
                  {check.valid && check.line_items_checked && <span className="font-semibold text-emerald-700">✓ All checks passed</span>}
                  {check.valid && !check.line_items_checked && <span className="font-semibold text-amber-700">Line items not checked</span>}
                  {!check.valid && <span className="font-semibold text-red-700">✕ {issues.length} problem{issues.length === 1 ? "" : "s"}</span>}
                </p>
              </div>
            </div>
          </section>

          {issues.length > 0 && (
            <section className="rounded-lg border border-red-200 bg-red-50 p-4">
              <h3 className="mb-2 text-sm font-semibold text-red-800">Fix these before submitting</h3>
              <ul className="list-disc space-y-1 pl-5 text-sm text-red-700">
                {[...new Map(issues.map((i) => [i.message, i])).values()].map((i) => <li key={i.message}>{i.message}</li>)}
              </ul>
            </section>
          )}
          {check.notes.length > 0 && <p className="text-sm text-amber-700">{check.notes.join(" · ")}: this PO has no line items, so line and PO maths could not be checked.</p>}

          {editable && (
            <div className="flex flex-wrap justify-end gap-2">
              <button className="btn-secondary" disabled={busy} onClick={onSave}>Save draft</button>
              <button className="btn-primary" disabled={busy || !check.valid} onClick={onSubmit} title={check.valid ? "" : "Fix the highlighted problems first"}>
                {po.status === "REJECTED" ? "Resubmit for approval" : "Submit for approval"}
              </button>
            </div>
          )}
        </div>

        <div className="space-y-5">
          {/* Approver panel */}
          {po.status === "SUBMITTED" && (permissions.can_decide || permissions.decide_blocked_reason) && (
            <section className="card p-5">
              <h2 className="mb-3 font-semibold">Decision</h2>
              {permissions.decide_blocked_reason ? (
                <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-800">{permissions.decide_blocked_reason}</p>
              ) : (
                <div className="space-y-3">
                  <button className="btn-success w-full" disabled={busy} onClick={() => decide("APPROVE")}>Approve</button>
                  <div>
                    <label className="label" htmlFor="reason">Rejection reason (required to reject)</label>
                    <textarea id="reason" rows={3} className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. PO total does not match the quotation" />
                  </div>
                  <button className="btn-danger w-full" disabled={busy || !reason.trim()} onClick={() => decide("REJECT")}>Reject</button>
                </div>
              )}
            </section>
          )}

          {/* Audit history */}
          <section className="card p-5">
            <h2 className="mb-3 font-semibold">Action history</h2>
            <ol className="space-y-4">
              {detail.actions.map((a) => (
                <li key={a.id} className="border-l-2 border-slate-200 pl-3">
                  <p className="text-sm font-medium">
                    {a.action.charAt(0) + a.action.slice(1).toLowerCase()}{" "}
                    <span className="font-normal text-slate-500">→ {a.to_status}</span>
                  </p>
                  <p className="text-xs text-slate-500">{a.actor_name} · {formatTimestamp(a.created_at)}</p>
                  {a.remark && <p className="mt-1 rounded bg-slate-50 px-2 py-1 text-sm text-slate-700">“{a.remark}”</p>}
                </li>
              ))}
            </ol>
            <p className="mt-4 text-xs text-slate-400">History is append-only and cannot be edited or deleted.</p>
          </section>
        </div>
      </div>
    </div>
  );
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <AppShell><PoPage id={id} /></AppShell>;
}
