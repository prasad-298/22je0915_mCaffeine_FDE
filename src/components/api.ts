"use client";

export interface Issue { field: string; message: string }
export class ClientApiError extends Error {
  constructor(public status: number, message: string, public issues: Issue[] = []) { super(message); }
}

/** fetch wrapper: JSON in/out, sends the session cookie, redirects to /login on 401. */
export async function api<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData)) headers.set("content-type", "application/json");
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers, credentials: "same-origin" });
  } catch {
    throw new ClientApiError(0, "Could not reach the server. Check your connection and try again.");
  }
  const body = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith("/api/auth/login")) {
    window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
  }
  if (!res.ok) throw new ClientApiError(res.status, body.error ?? `Request failed (${res.status})`, body.details?.issues ?? []);
  return body as T;
}
