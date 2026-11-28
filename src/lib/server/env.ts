import "server-only";

// Secrets come only from environment variables (Vercel project settings in
// production, .env.local in development). Nothing is hard-coded.
function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}`);
  return v;
}

export const env = {
  supabaseUrl: () => required("NEXT_PUBLIC_SUPABASE_URL"),
  anonKey: () => required("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
  serviceRoleKey: () => required("SUPABASE_SERVICE_ROLE_KEY"),
};

export const PDF_BUCKET = "po-pdfs";
export const MAX_PDF_BYTES = 5 * 1024 * 1024;
export const EMAIL_DOMAIN = "pepbrands.test"; // usernames map to <username>@pepbrands.test
