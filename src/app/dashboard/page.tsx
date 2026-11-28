"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AppShell, useMe } from "@/components/AppShell";
import { api, ClientApiError } from "@/components/api";
import { StatusBadge } from "@/components/StatusBadge";
import { formatIsoDate, formatPaise, formatTimestamp } from "@/components/format";

interface Row {
  id: string; po_number: string | null; po_date: string | null; vendor_name: string | null;
  document_total_paise: number | null; status: string; updated_at: string; submitted_at: string | null;
  decided_at: string | null; creator_name?: string | null; is_mine?: boolean;
}

function PoTable({ rows, empty, showCreator, dateCol }: { rows: Row[]; empty: string; showCreator?: boolean; dateCol: "updated" | "submitted" | "decided" }) {
  if (!rows.length) return <p className="px-4 py-8 text-center text-sm text-slate-500">{empty}</p>;
  const dateLabel = { updated: "Last updated", submitted: "Submitted", decided: "Decided" }[dateCol];
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full divide-y divide-slate-200">
        <thead className="bg-slate-50">
          <tr>
            <th className="th">PO number</th><th className="th">PO date</th><th className="th">Vendor</th>
            {showCreator && <th className="th">Created by</th>}
            <th className="th text-right">PO total</th><th className="th">Status</th><th className="th">{dateLabel}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r) => (
            <tr key={r.id} className="hover:bg-slate-50">
              <td className="td font-medium">
                <Link className="text-indigo-700 hover:underline" href={`/po/${r.id}`}>{r.po_number ?? <em className="text-slate-400">No number yet</em>}</Link>
              </td>
              <td className="td">{formatIsoDate(r.po_date)}</td>
              <td className="td">{r.vendor_name ?? "—"}</td>
              {showCreator && <td className="td">{r.creator_name}{r.is_mine && <span className="ml-1 text-xs text-amber-700">(you)</span>}</td>}
              <td className="td text-right tabular-nums">{formatPaise(r.document_total_paise)}</td>
              <td className="td"><StatusBadge status={r.status} /></td>
              <td className="td text-slate-500">{formatTimestamp(dateCol === "submitted" ? r.submitted_at : dateCol === "decided" ? r.decided_at : r.updated_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Dashboard() {
  const me = useMe()!;
  const [data, setData] = useState<{ mine: Row[]; queue: Row[]; decided: Row[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ mine: Row[]; queue: Row[]; decided: Row[] }>("/api/pos").then(setData)
      .catch((e) => setError(e instanceof ClientApiError ? e.message : "Could not load purchase orders."));
  }, []);

  if (error) return <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>;
  if (!data) return <p className="text-sm text-slate-500">Loading purchase orders…</p>;

  const counts = (s: string) => data.mine.filter((r) => r.status === s).length;

  return (
    <div className="space-y-8">
      {me.is_approver && (
        <section className="card">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <div>
              <h2 className="font-semibold">Awaiting approval</h2>
              <p className="text-xs text-slate-500">Submitted POs from all creators. You cannot decide POs you created.</p>
            </div>
            <span className="rounded-full bg-amber-100 px-3 py-1 text-sm font-semibold text-amber-800">{data.queue.length}</span>
          </div>
          <PoTable rows={data.queue} empty="Nothing waiting for a decision." showCreator dateCol="submitted" />
        </section>
      )}

      {me.is_creator && (
        <section className="card">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
            <div>
              <h2 className="font-semibold">My purchase orders</h2>
              <p className="text-xs text-slate-500">
                {counts("DRAFT")} draft · {counts("SUBMITTED")} submitted · {counts("APPROVED")} approved · {counts("REJECTED")} rejected
              </p>
            </div>
            <Link href="/po/new" className="btn-primary">+ Upload PO</Link>
          </div>
          <PoTable rows={data.mine} empty="You have not uploaded any purchase orders yet." dateCol="updated" />
        </section>
      )}

      {me.is_approver && (
        <section className="card">
          <div className="border-b border-slate-200 px-4 py-3">
            <h2 className="font-semibold">Recently decided</h2>
          </div>
          <PoTable rows={data.decided} empty="No decisions yet." showCreator dateCol="decided" />
        </section>
      )}
    </div>
  );
}

export default function DashboardPage() {
  return <AppShell><Dashboard /></AppShell>;
}
