// Applies supabase/migrations/*.sql in order, once each. Usage: npm run db:migrate
import fs from "node:fs";
import path from "node:path";
import pg from "pg";

const url = process.env.DATABASE_URL;
if (!url) { console.error("DATABASE_URL is not set (see .env.example)"); process.exit(1); }
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await client.connect();
await client.query("create table if not exists public.schema_migrations (name text primary key, applied_at timestamptz not null default now())");
await client.query("alter table public.schema_migrations enable row level security");
const dir = path.resolve("supabase/migrations");
for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
  const done = await client.query("select 1 from public.schema_migrations where name = $1", [file]);
  if (done.rowCount) { console.log(`skip  ${file}`); continue; }
  await client.query("begin");
  try {
    await client.query(fs.readFileSync(path.join(dir, file), "utf8"));
    await client.query("insert into public.schema_migrations (name) values ($1)", [file]);
    await client.query("commit");
    console.log(`apply ${file}`);
  } catch (e) {
    await client.query("rollback");
    console.error(`FAILED ${file}: ${e.message}`);
    process.exit(1);
  }
}
await client.end();
