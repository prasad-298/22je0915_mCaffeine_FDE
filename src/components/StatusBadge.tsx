const STYLES: Record<string, string> = {
  DRAFT: "bg-slate-100 text-slate-700 ring-slate-300",
  SUBMITTED: "bg-amber-50 text-amber-800 ring-amber-300",
  APPROVED: "bg-emerald-50 text-emerald-800 ring-emerald-300",
  REJECTED: "bg-red-50 text-red-700 ring-red-300",
};

export function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${STYLES[status] ?? STYLES.DRAFT}`}>
      {status}
    </span>
  );
}

export function MethodBadge({ method }: { method: string }) {
  const label = method === "text_layer" ? "Read from PDF text" : method === "ocr" ? "OCR" : "Manual entry";
  return <span className="inline-flex rounded bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700">{label}</span>;
}
