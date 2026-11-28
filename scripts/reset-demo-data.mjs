// ADMIN ONLY: wipes all POs (and their files) so the demo starts clean, e.g. after
// running the API tests. Needs the database owner connection (DATABASE_URL), which the
// app itself never has. The audit trigger is disabled only inside this transaction.
// Usage: node --env-file=.env.local scripts/reset-demo-data.mjs --yes
import pg from "pg";
import { createClient } from "@supabase/supabase-js";

if (!process.argv.includes("--yes")) { console.error("This deletes ALL purchase orders. Re-run with --yes"); process.exit(1); }
const db = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await db.connect();
const { rows } = await db.query("select pdf_path from public.purchase_orders");
await db.query("begin");
await db.query("alter table public.po_actions disable trigger po_actions_no_update");
await db.query("delete from public.po_actions");
await db.query("alter table public.po_actions enable trigger po_actions_no_update");
await db.query("delete from public.purchase_orders");
await db.query("commit");
await db.end();
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
for (let i = 0; i < rows.length; i += 100) await sb.storage.from("po-pdfs").remove(rows.slice(i, i + 100).map((r) => r.pdf_path));
console.log(`Removed ${rows.length} purchase orders and their PDFs.`);
