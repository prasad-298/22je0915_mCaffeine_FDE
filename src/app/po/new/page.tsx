"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AppShell, useMe } from "@/components/AppShell";
import { api, ClientApiError } from "@/components/api";

const MAX = 5 * 1024 * 1024;

function Upload() {
  const me = useMe()!;
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!me.is_creator) return <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-800">Only creators can upload purchase orders.</p>;

  function pick(f: File | null) {
    setError(null);
    if (f && f.size > MAX) { setError("The file is larger than 5 MB."); f = null; }
    else if (f && !f.name.toLowerCase().endsWith(".pdf") && f.type !== "application/pdf") { setError("Only PDF files are accepted."); f = null; }
    setFile(f);
  }

  async function upload() {
    if (!file) return;
    setBusy(true);
    setError(null);
    const body = new FormData();
    body.append("file", file);
    try {
      const r = await api<{ id: string }>("/api/pos", { method: "POST", body });
      router.push(`/po/${r.id}?uploaded=1`);
    } catch (e) {
      setError(e instanceof ClientApiError ? e.message : "Upload failed.");
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Link href="/dashboard" className="text-sm text-indigo-700 hover:underline">← Back to dashboard</Link>
      <div className="card p-6">
        <h1 className="text-lg font-semibold">Upload a purchase order</h1>
        <p className="mt-1 text-sm text-slate-500">
          We read digital PDFs automatically. You will review and correct every value before submitting.
          Scanned or unreadable PDFs can be filled in by hand.
        </p>
        <div
          onClick={() => input.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files?.[0] ?? null); }}
          className="mt-5 flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 bg-slate-50 px-6 py-10 text-center hover:border-indigo-400"
        >
          <p className="font-medium">{file ? file.name : "Click to choose a PDF, or drag it here"}</p>
          <p className="mt-1 text-xs text-slate-500">{file ? `${(file.size / 1024).toFixed(0)} KB` : "PDF only · max 5 MB"}</p>
          <input ref={input} type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => pick(e.target.files?.[0] ?? null)} />
        </div>
        {error && <p role="alert" className="mt-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <Link href="/dashboard" className="btn-secondary">Cancel</Link>
          <button className="btn-primary" disabled={!file || busy} onClick={upload}>{busy ? "Reading PDF…" : "Upload and read"}</button>
        </div>
      </div>
    </div>
  );
}

export default function NewPoPage() {
  return <AppShell><Upload /></AppShell>;
}
