import "server-only";
import { NextResponse } from "next/server";

/** An error that is safe to show to the user, with its HTTP status. */
export class ApiError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
  }
}

/** Structured log line: timestamp + level + message. Shows up in Vercel's log viewer. */
export function log(level: "info" | "warn" | "error", message: string, extra: Record<string, unknown> = {}) {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, message, ...extra });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

type Handler<C> = (req: Request, ctx: C) => Promise<Response>;

/**
 * Wraps every API route: known ApiErrors become JSON with their status; anything
 * unexpected is logged in full on the server and the user gets a friendly 500
 * with a reference id — never a stack trace.
 */
export function route<C>(name: string, handler: Handler<C>): Handler<C> {
  return async (req, ctx) => {
    const started = Date.now();
    try {
      const res = await handler(req, ctx);
      log("info", `${req.method} ${name}`, { status: res.status, ms: Date.now() - started });
      return res;
    } catch (err) {
      if (err instanceof ApiError) {
        log(err.status >= 500 ? "error" : "warn", `${req.method} ${name} -> ${err.status}: ${err.message}`);
        return NextResponse.json({ error: err.message, details: err.details }, { status: err.status });
      }
      const ref = Math.random().toString(36).slice(2, 10);
      log("error", `${req.method} ${name} crashed`, {
        ref,
        error: err instanceof Error ? err.message : String(err),
        stack: err instanceof Error ? err.stack : undefined,
      });
      return NextResponse.json(
        { error: `Something went wrong on our side. Please try again. (ref ${ref})` },
        { status: 500 },
      );
    }
  };
}

export async function readJson<T>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new ApiError(400, "Request body must be valid JSON.");
  }
}
