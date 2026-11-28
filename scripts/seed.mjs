// Creates the four demo users (idempotent). Passwords come from DEMO_PASSWORD, never from code.
// Usage: DEMO_PASSWORD=... npm run db:seed
import { createClient } from "@supabase/supabase-js";

const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key, DEMO_PASSWORD: password } = process.env;
if (!url || !key) { console.error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY"); process.exit(1); }
if (!password || password.length < 8) { console.error("Set DEMO_PASSWORD (min 8 chars)"); process.exit(1); }

const USERS = [
  { username: "creator1", full_name: "Creator One", is_creator: true, is_approver: false },
  { username: "creator2", full_name: "Creator Two", is_creator: true, is_approver: false },
  { username: "approver1", full_name: "Approver One", is_creator: false, is_approver: true },
  { username: "lead1", full_name: "Lead One", is_creator: true, is_approver: true },
];

const admin = createClient(url, key, { auth: { persistSession: false } });
const { data: list, error: listErr } = await admin.auth.admin.listUsers({ perPage: 1000 });
if (listErr) throw listErr;

for (const u of USERS) {
  const email = `${u.username}@pepbrands.test`;
  let user = list.users.find((x) => x.email === email);
  if (user) {
    const { error } = await admin.auth.admin.updateUserById(user.id, { password });
    if (error) throw error;
  } else {
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (error) throw error;
    user = data.user;
  }
  const { error } = await admin.from("profiles").upsert({ id: user.id, ...u });
  if (error) throw error;
  console.log(`ok  ${u.username.padEnd(10)} creator=${u.is_creator} approver=${u.is_approver}`);
}
