# PEP Brands — Purchase Order Approval Tool

**Admission number:** 22JE0915  **Full name:** Shivprasad Nirmale

A small internal web app that replaces the inbox-and-spreadsheet PO process: creators upload PO PDFs that are read and checked automatically, Finance approves or rejects them, and every action is recorded. All rules are enforced by the server and the database.

**Live URL:** https://22je0915-m-caffeine-fde.vercel.app  ·  Health: https://22je0915-m-caffeine-fde.vercel.app/health

## Test logins
All four use the password **`PepDemo@2026`** (demo environment only; set by the seed script from `DEMO_PASSWORD`).

| Username | Role |
|---|---|
| creator1 | Creator |
| creator2 | Creator |
| approver1 | Approver |
| lead1 | Creator + Approver |

## What works
- **Core A:** login (Supabase Auth, bcrypt), roles, server-enforced state machine DRAFT → SUBMITTED → APPROVED / REJECTED → SUBMITTED, append-only action history.
- **Core B:** hosted on Vercel and Supabase (Postgres, private Storage bucket with 60-second signed links), `/health` checks the DB, friendly errors, JSON logs, secrets in env vars only.
- **Part 1 L1 ✅:** digital PDF → PO number, date, vendor, total, all checks, editable form, extraction method saved and shown.
- **Part 1 L2 ✅:** every line item (SKU, description incl. wrapped lines, qty, unit price, line total) in an editable table.
- **OCR (optional): not implemented.** Unreadable PDFs (e.g. sample 4) are detected and switched to manual entry.
- No seeded sample POs: data comes from uploading the provided PDFs (`samples/`).

## Run locally
```bash
npm install
cp .env.example .env.local        # fill in Supabase URL, anon key, service-role key, DATABASE_URL, DEMO_PASSWORD
npm run db:migrate                # applies supabase/migrations/*.sql
npm run db:seed                   # creates the 4 users
npm run dev                       # http://localhost:3000
npm test                          # unit tests (parser on the 4 sample PDFs, checks, authz)
TEST_BASE_URL=http://localhost:3000 npm run test:api   # API + RLS tests against a running server
```
No `npm install` possible (slow network)? The same tests run on plain Node 24: `node --import ./tests/node-runner/register.mjs --test tests/unit/*.test.ts`.

## Stack and libraries
Next.js 16 (App Router, TypeScript, route handlers) · Tailwind CSS 4 (hand-written components, no UI kit) · Supabase (Postgres, Auth, Storage) via `@supabase/supabase-js` and `@supabase/ssr` · `unpdf` (serverless pdf.js) for text extraction · Vitest · Vercel Hobby. Starter: `create-next-app`.

## Architecture and request journey
```
Browser (React pages) ──HTTPS + session cookie──▶ Next.js route handlers (Vercel)
                                                   │  requireUser → authz.ts → po.ts
                         ┌─────────────────────────┼──────────────────────────┐
                         ▼                         ▼                          ▼
                  Supabase Auth            Supabase Storage             Supabase Postgres
               (bcrypt, JWT verify)     private bucket po-pdfs     tables + RLS + transition_po()
```
**Upload journey:** the browser `POST`s multipart to `/api/pos` → **backend** verifies the session (401), checks the creator role (403), size ≤ 5 MB (413) and `%PDF-` magic bytes (415), extracts text with unpdf, checks text quality, parses header and lines, and runs an early duplicate check (409) → **storage**: the file goes to `po-pdfs/<user-id>/<uuid>.pdf` → **database**: `create_po()` inserts PO + line items + CREATE history in one transaction (on failure the file is deleted) → **response** `201 {id, extraction, validation}` → the browser opens the review page.

## Readable vs unreadable PDFs
`src/lib/pdf/parse.ts → assessTextQuality` checks that the text *makes sense*, not just its length. It needs ≥ 40 characters, ≥ 90% "clean" characters (letters, digits, punctuation, ₹), ≥ 60% word-like tokens, and ≥ 3 distinct PO keywords (purchase, order, total, qty, vendor…). Otherwise the PO is saved with `extraction_method = manual` and an empty form, and the user sees "Automatic extraction is unavailable". Sample 4 fails this check.

**Adding OCR:** render each page to PNG (pdf.js + `@napi-rs/canvas`), run Tesseract (`tesseract.js`, free) in a background job, pass the text to the same `parsePoText()` (it already handles sample 4's template: Sr. column, "Purchase Order No.", "Order Date", Rs., "Grand Total"; unit-tested on clean text), save as `extraction_method = ocr`, and rely on the same checks. OCR digit errors usually break the qty × price or sum checks, so they get flagged.

## Permission checks and 401/403/404
| Where | What |
|---|---|
| `src/lib/server/auth.ts` `requireUser` | Every API route: verifies the cookie or Bearer token with Supabase Auth, loads roles from `profiles` → **401** |
| `src/lib/authz.ts` | Pure rules: canView / canCreate / canEdit / canSubmit / canDecide (unit-tested) |
| `src/lib/server/po.ts` | Calls the rules before every read and write; re-runs validation on submit |
| Postgres `transition_po`, `save_po` | Re-check owner, role, self-approval and status under a row lock (atomic) |
| RLS policies + grants | Browser roles can only *read* rows they may see; no writes; privileged functions not executable |

- **401:** no or invalid login.
- **403:** role not allowed (a non-approver deciding, approving your own PO, an approver editing contents, a non-creator uploading). The role check runs first, so it reveals nothing about the PO.
- **404:** the PO doesn't exist *or* you may not see it (another creator's PO, other people's drafts). I chose 404 so other users' PO IDs can't be confirmed.
- **409:** wrong state (locked, already decided, duplicate PO number). **400:** missing rejection reason or failed checks.

## Key decisions
- Money is stored as **integer paise** (`BIGINT`) and parsed from strings without floats. Dates are stored as ISO and shown as DD-MM-YYYY, read day-first.
- Duplicate protection is the **UNIQUE constraint** on the normalised (trimmed, upper-case) `po_number`. The 409 message never reveals the owner or contents.
- **Atomic transitions:** `SELECT … FOR UPDATE` + conditional `UPDATE` + history insert in one function, so two simultaneous approvals give exactly one 200 and one 409 (tested).
- **History is append-only** via a trigger that blocks UPDATE/DELETE/TRUNCATE, even for the service role.
- The service-role key is used only in `server-only` modules. The anon key is public, which is safe because of RLS.
- The early duplicate check on upload gives a friendly message; the constraint is the real guard.

## Known limitations and next steps
- No OCR. Scans need manual entry.
- The parser is regex/line-based and tuned to the sample layouts (single-page tables; amounts with decimals in the table). Unusual layouts need manual correction.
- Quantities are whole numbers. There is no password reset, pagination or search, and no email notifications.
- Supabase free projects pause after ~7 days idle: restore from the Supabase dashboard (`/health` returns 503 while paused).
- **Next:** OCR via a background job, email ingestion, approver notifications, invoice matching, pagination/search, decimal quantities, per-vendor templates.

## More documentation
- `docs/ASSIGNMENT_EXPLANATION.md` — a full walkthrough (architecture, DB, auth, workflow, PDF, tests, interview Q&A).
- `docs/DEMO_GUIDE.md` — how to demo each feature, plus a 3-minute script.
- `ai-session/` — the AI conversation export.
