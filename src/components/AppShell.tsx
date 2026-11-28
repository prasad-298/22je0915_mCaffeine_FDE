"use client";

import Link from "next/link";
import { createContext, useContext, useEffect, useState } from "react";
import { api } from "./api";

export interface Me { id: string; username: string; full_name: string; is_creator: boolean; is_approver: boolean }
const MeContext = createContext<Me | null>(null);
export const useMe = () => useContext(MeContext);

export function AppShell({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);

  useEffect(() => {
    api<{ user: Me }>("/api/me").then((r) => setMe(r.user)).catch(() => {});
  }, []);

  async function logout() {
    await api("/api/auth/logout", { method: "POST" }).catch(() => {});
    window.location.href = "/login";
  }

  const roles = me ? [me.is_creator && "Creator", me.is_approver && "Approver"].filter(Boolean).join(" + ") : "";

  return (
    <MeContext.Provider value={me}>
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
          <Link href="/dashboard" className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded bg-indigo-600 text-sm font-bold text-white">PO</span>
            <span className="font-semibold">PEP Brands <span className="font-normal text-slate-500">· Purchase Orders</span></span>
          </Link>
          {me && (
            <div className="flex items-center gap-4 text-sm">
              <span className="text-right leading-tight">
                <span className="block font-medium">{me.full_name}</span>
                <span className="block text-xs text-slate-500">{me.username} · {roles}</span>
              </span>
              <button onClick={logout} className="btn-secondary">Log out</button>
            </div>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">{me ? children : <p className="text-sm text-slate-500">Loading…</p>}</main>
    </MeContext.Provider>
  );
}
