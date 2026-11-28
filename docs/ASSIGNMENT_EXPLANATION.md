# PEP Brands PO Approval Tool — Assignment Explanation

This document explains **what** we built, **why** it is needed and **how** every part works, from the business problem down to individual files. Everything described here exists in the code; where something is *not* implemented (e.g. OCR) it is clearly marked.

> File references are relative to the repository root, e.g. `src/lib/authz.ts`.

---

## Chapter 1: Understanding the business problem

### What is a Purchase Order?
A **Purchase Order (PO)** is a formal document a company sends to a supplier saying: *"We will buy these items, in these quantities, at these prices."* Example: PEP Brands orders 500 bottles of Body Wash at ₹120 each from ABC Industries → one line of ₹60,000. Several lines add up to the PO total.

### Why companies use POs
- **Control spending:** money is committed only after someone responsible approves.
- **Agreement with the vendor:** the vendor's invoice is later matched against the PO ("did they bill what we ordered?").
- **Audit trail:** auditors ask "who approved this ₹2.5 lakh purchase, and when?".

Once a PO is approved the company must pay. **If the PO is wrong, the money goes wrong.**

### How PEP Brands does it today
1. A PO PDF arrives by email.
2. An Operations Executive **retypes** PO number, date, vendor, every line item and the total into a shared spreadsheet.
3. They send a **screenshot** to Finance on WhatsApp/email.
4. Finance replies; the executive types "Approved" in the sheet.

### Why this is a problem
| Problem | Real example |
|---|---|
| Typing mistakes | ₹1,20,000 typed as ₹12,000. Nobody checks qty × price = line total. |
| Wrong totals | The printed total is ₹1,42,500, but the lines add up to ₹1,24,500. A human copying numbers copies the wrong total too. |
| Duplicates | Unsigned copy arrives Monday, signed copy Wednesday → entered (and paid) twice. |
| Untrusted approvals | Anyone who can edit the sheet can type "Approved", even the person who created the PO. |
| No history | "Who approved this?" is buried in WhatsApp. Rejection reasons are lost. |
| Lost files | PDFs live in personal inboxes; scripts ran on one person's laptop. |

### What our application solves
A small hosted web app where:
- the creator **uploads the PDF**, the app **reads it** and **checks the maths**, the creator only reviews/corrects;
- **duplicates are impossible** (the database refuses them);
- only a **Finance approver who did not create the PO** can approve or reject, enforced by the **server**;
- every action is **recorded** (who, what, when, why) and **cannot be edited**;
- the original PDF is **stored safely** in cloud storage and can be reopened.

---

## Chapter 2: What we are building

### Users and roles
| User | Role | Purpose |
|---|---|---|
| creator1 | Creator | Raises POs |
| creator2 | Creator | Proves creators can't see each other's POs |
| approver1 | Approver | Finance manager who decides POs |
| lead1 | Creator + Approver | Proves nobody can approve their own PO, even with both roles |

### Features
- **Login** (username + password).
- **Creator dashboard** – "My purchase orders" with status counts and an **Upload PO** button.
- **Upload page** – choose a PDF (max 5 MB); the server reads it.
- **Review/edit page** – header fields, an editable line-item table, document total vs calculated total, highlighted problems, *Save draft* and *Submit*.
- **Approver dashboard** – "Awaiting approval" queue (SUBMITTED POs from everyone) and "Recently decided".
- **Decision panel** – Approve, or Reject with a mandatory reason.
- **Action history** – timeline of every action on the PO page.
- **Original PDF** – "Open original PDF" button (short-lived signed link).

### Journey of one PO
1. creator1 uploads `sample_1_digital.pdf`.
2. Server checks it is a real PDF ≤ 5 MB, reads the text layer, extracts header + 5 line items, stores the file in the private bucket, and creates a **DRAFT** (history: *Create*).
3. creator1 sees the filled form, checks it, clicks **Submit**. The server re-runs every check and moves it to **SUBMITTED** (history: *Submit*).
4. approver1 sees it in the queue, opens it, compares with the PDF.
5a. **Approve** → **APPROVED** (final, locked).
5b. **Reject** with reason "Wrong vendor address" → **REJECTED**. creator1 edits the *same* PO and clicks **Resubmit** → **SUBMITTED** (history: *Resubmit*). approver1 decides again.

---

## Chapter 3: Application architecture

```mermaid
flowchart LR
  B[Browser<br/>Next.js React pages] -- "HTTPS JSON / multipart<br/>session cookie" --> API[Next.js Route Handlers<br/>on Vercel serverless]
  API -- "verify session" --> AUTH[Supabase Auth<br/>bcrypt password hashes]
  API -- "read PDF text" --> P[PDF parser<br/>unpdf / pdf.js]
  API -- "store / sign PDF" --> S[(Supabase Storage<br/>private bucket po-pdfs)]
  API -- "SQL via PostgREST<br/>service role" --> DB[(Supabase Postgres<br/>tables + RLS + functions)]
  B -. "signed URL (60 s)" .-> S
```

| Piece | What it is here | Where |
|---|---|---|
| Frontend | Next.js 16 App Router pages written in React + Tailwind CSS. Client components call our JSON API. | `src/app/**/page.tsx`, `src/components/` |
| Backend | Next.js **Route Handlers** (server functions) — the only code that touches the database with privileges. | `src/app/api/**/route.ts`, `src/lib/server/` |
| Database | Supabase-hosted **PostgreSQL**: tables, constraints, row-level security, transactional functions. | `supabase/migrations/0001_init.sql` |
| Authentication | **Supabase Auth**: stores bcrypt password hashes, issues JWT sessions (stored in cookies). | `src/app/api/auth/login/route.ts`, `src/lib/server/auth.ts` |
| Object storage | **Supabase Storage**, private bucket `po-pdfs`, 5 MB limit, PDF only. | migration + `src/lib/server/po.ts` |
| PDF parser | `unpdf` (serverless build of Mozilla **pdf.js**) extracts text; our own parser turns text into fields. | `src/lib/pdf/extract.ts`, `src/lib/pdf/parse.ts` |
| Business rules | Pure TypeScript modules, unit tested: money, dates, validation, authorisation. | `src/lib/money.ts`, `dates.ts`, `validation.ts`, `authz.ts` |
| Hosting | **Vercel** (free Hobby plan) runs the Next.js app; env vars hold secrets. | Vercel project settings |

### How data travels (upload)
Browser → `POST /api/pos` (multipart form with the file + session cookie) → `requireUser()` verifies the session with Supabase Auth and loads roles from `profiles` → role check (`is_creator`) → size and `%PDF-` magic-byte check → `extractPo()` reads text and parses fields → early duplicate check → file uploaded to Storage at `<user-id>/<random-uuid>.pdf` → Postgres function `create_po()` inserts PO + line items + *CREATE* history row in **one transaction** (if this fails, e.g. duplicate, the file is deleted again) → JSON response `{ id, extraction, validation }` → browser navigates to `/po/<id>`.

---

## Chapter 4: Database design

```mermaid
erDiagram
  AUTH_USERS ||--|| PROFILES : "id"
  PROFILES ||--o{ PURCHASE_ORDERS : "created_by"
  PROFILES ||--o{ PO_ACTIONS : "actor_id"
  PURCHASE_ORDERS ||--o{ PO_LINE_ITEMS : "po_id"
  PURCHASE_ORDERS ||--o{ PO_ACTIONS : "po_id"
  PROFILES { uuid id PK; text username UK; text full_name; bool is_creator; bool is_approver }
  PURCHASE_ORDERS { uuid id PK; text po_number UK; date po_date; text vendor_name; bigint document_total_paise; enum status; text extraction_method; text pdf_path; uuid created_by FK; timestamptz submitted_at; timestamptz decided_at; uuid decided_by FK }
  PO_LINE_ITEMS { uuid id PK; uuid po_id FK; int line_no; text sku; text description; int quantity; bigint unit_price_paise; bigint line_total_paise }
  PO_ACTIONS { bigint id PK; uuid po_id FK; uuid actor_id FK; text action; enum from_status; enum to_status; text remark; timestamptz created_at }
```

| Table | Purpose |
|---|---|
| `auth.users` | Managed by Supabase Auth: email + **bcrypt hash** of the password. We never see plaintext passwords. |
| `profiles` | One row per user: `username`, `full_name`, `is_creator`, `is_approver`. Only the server (service role) can write it, so a user can never grant themselves a role. |
| `purchase_orders` | Header + footer: number, date, vendor, printed total (paise), status, extraction method/note, storage path of the PDF, creator, timestamps. |
| `po_line_items` | One row per line: SKU, description, quantity, unit price, line total. Deleted automatically with the PO (`on delete cascade`). |
| `po_actions` | The audit trail: who (`actor_id`), what (`action`, `from_status → to_status`), when (`created_at` = **database server time**), why (`remark`). |

**Primary keys** uniquely identify a row (UUIDs for POs so IDs can't be guessed in sequence; a `bigserial` for history so order is obvious). **Foreign keys** link rows: a line item must belong to an existing PO; a PO must have an existing creator; history references the PO with `on delete restrict`, so a PO with history cannot be deleted.

**Unique constraints**
- `purchase_orders_po_number_key UNIQUE (po_number)` — the final protection against duplicates, across all creators and all statuses. A check constraint forces the number to be stored trimmed and upper-case, so `po-2026-001 ` and `PO-2026-001` are the same number.
- `profiles.username`, `(po_id, line_no)`.

**Append-only history** — a trigger (`forbid_audit_change`) raises an error on any `UPDATE`, `DELETE` or `TRUNCATE` of `po_actions`, *even for the service role*. There is no API route that edits history, and RLS gives users no write policy.

**Why exact money?** Computers store floats in binary, so `0.1 + 0.2 = 0.30000000000000004`. Over thousands of lines that drifts. We store **integer paise** in `BIGINT` columns (₹245.50 → `24550`) and parse amounts from text digit-by-digit (`parseMoneyToPaise`) without `parseFloat`. `quantity × unit_price` is integer × integer — exact.

**Server-side functions** (all `SECURITY DEFINER`, callable only by the service role — `revoke ... from anon, authenticated`):
- `create_po()` – insert PO + lines + CREATE history atomically.
- `save_po()` – lock row, check owner and DRAFT/REJECTED, replace header and lines atomically.
- `transition_po()` – the state machine (Chapter 6).

---

## Chapter 5: Authentication and authorisation

- **Authentication** = *who are you?* (proving identity with a password).
- **Authorisation** = *what are you allowed to do?* (permissions based on role and ownership).

### Authentication in this app
`POST /api/auth/login` maps the username to `username@pepbrands.test` and calls Supabase Auth `signInWithPassword`. Supabase compares the password with its **bcrypt** hash and returns a signed JWT session, stored in HTTP cookies by `@supabase/ssr`. The token is also returned in the JSON so tools like curl can send `Authorization: Bearer <token>`.

On **every** API request `requireUser()` (`src/lib/server/auth.ts`) asks Supabase Auth to verify the token, then loads the user's roles from `profiles`. Missing/invalid/expired token → **401**.

### Role-based access control (RBAC)
Permissions are attached to **roles** (Creator, Approver), and users get roles. Plus **ownership** rules (your own POs). All rules live in `src/lib/authz.ts`:

| Function | Rule |
|---|---|
| `canView` | Owner, or an approver viewing a non-DRAFT PO. Otherwise 404. |
| `canCreate` | Must be a creator (403). |
| `canEdit` | Must be the owner (others → 404, or 403 if they can see it e.g. an approver); status must be DRAFT/REJECTED (409). |
| `canSubmit` | Same as edit. |
| `canDecide` | Must be an approver (403 first, before anything else); must be able to see it (404); **must not be the creator (403)**; status must be SUBMITTED (409). |

### Why hiding buttons is not security
The browser is fully controlled by the user. Anyone can open DevTools or use curl/Postman to send `POST /api/pos/<id>/decision {"decision":"APPROVE"}` even if the button is hidden. Therefore every rule is checked **on the server**, and the most important ones are checked **again inside Postgres** (`transition_po`) in the same transaction that changes the status. The UI only hides buttons for convenience.

### Three layers of defence
1. **API layer** – `requireUser` + `authz.ts` before any read/write (`src/lib/server/po.ts`).
2. **Database functions** – `transition_po` / `save_po` re-check owner, role, self-approval and status while holding a row lock.
3. **Row Level Security** – the anon key is public (it ships to the browser). RLS policies let an authenticated user only *read* their own POs (or non-draft POs if approver) and allow **no writes at all**; the privileged functions cannot be executed by browser roles. So even calling Supabase directly, a user cannot read others' data or approve anything.

### Preventing self-approval (the lead1 case)
lead1 has both roles. When lead1 submits PO X and then tries to approve it:
- the UI shows "You created this PO, so another approver must decide it" instead of buttons;
- the API: `canDecide` sees `po.created_by === user.id` → **403**;
- the database: `transition_po` raises `SELF_APPROVAL` → mapped to **403**.
lead1 *can* approve creator1's PO, because lead1 did not create it.

### Status-code decisions
| Code | When |
|---|---|
| 401 | No/invalid login. |
| 403 | Logged in but role not allowed: non-approver deciding, approving your own PO, approver trying to edit contents, non-creator uploading. |
| 404 | PO doesn't exist **or** you're not allowed to see it (e.g. creator2 opening creator1's PO). We chose 404 so the API never confirms that another user's PO ID exists. |
| 409 | Valid request but wrong state: editing a SUBMITTED/APPROVED PO, approving twice, duplicate PO number. |
| 400 | Bad input: missing rejection reason, failed checks on submit, unparseable values. |
| 413 / 415 | File > 5 MB / not a PDF. |

---

## Chapter 6: Approval workflow

```mermaid
stateDiagram-v2
  [*] --> DRAFT: upload (creator)
  DRAFT --> DRAFT: edit / save (owner)
  DRAFT --> SUBMITTED: submit (owner, all checks pass)
  SUBMITTED --> APPROVED: approve (approver ≠ creator)
  SUBMITTED --> REJECTED: reject + reason (approver ≠ creator)
  REJECTED --> REJECTED: edit / save (owner)
  REJECTED --> SUBMITTED: resubmit (owner, all checks pass)
  APPROVED --> [*]
```

| Status | Meaning | Who can change it |
|---|---|---|
| DRAFT | Uploaded, being reviewed. Visible only to its creator. Editable. | Owner submits. |
| SUBMITTED | Waiting for Finance. **Locked** for the creator. Visible to all approvers. | An approver who is not the creator approves/rejects. |
| APPROVED | Final. Locked forever. | Nobody. |
| REJECTED | Sent back with a reason. Editable by the owner. | Owner edits the same PO and resubmits. |

**How the transition is enforced** (`transition_po` in the migration):
1. `SELECT ... FOR UPDATE` locks the PO row.
2. Checks the rule for the requested action (owner for submit; approver, not-creator, SUBMITTED, non-empty reason for decisions).
3. `UPDATE ... WHERE id = $1 AND status = <status we just read>`.
4. `INSERT` into `po_actions` (`SUBMIT` / `RESUBMIT` / `APPROVE` / `REJECT`, with remark).
All four steps are one transaction: the status never changes without a history row.

**Two approvers clicking at once**: both requests reach `transition_po`. The first takes the row lock and approves. The second waits for the lock, then reads status `APPROVED`, fails with `INVALID_TRANSITION` → **409**. Exactly one APPROVE history row exists. (Verified by an automated test that fires both requests in parallel.)

---

## Chapter 7: PDF processing

### How digital PDFs store text
A digital PDF page contains drawing instructions like *"select font Helvetica 10pt, move to (40, 800), draw the string `PO Number : PO-2026-001`"*. That string is the **text layer**. A **scanned** PDF contains only an image of the page; there is no text to read.

### How we extract it
`src/lib/pdf/extract.ts` uses **unpdf**, a serverless-friendly build of Mozilla's **pdf.js** (the engine inside Firefox's PDF viewer). It returns the page text with line breaks where the text moves to a new line. No native binaries, so it runs on Vercel.

### Step 1 – is the text usable? (`assessTextQuality`)
"Check whether the text makes sense, not only how much there is." We compute:
- **chars** – non-space characters; fewer than 40 → "no text layer (probably a scan)".
- **cleanRatio** – share of characters that are normal letters/digits/punctuation/₹. Garbled layers are full of symbols like `×¸÷¿«°`.
- **wordRatio** – share of tokens that look like real words or numbers.
- **keywordHits** – how many PO words appear (purchase, order, total, qty, vendor, amount…). A real PO always contains several.

The text is usable only if `cleanRatio ≥ 0.9`, `wordRatio ≥ 0.6` and at least 3 distinct keywords. `sample_4_garbled.pdf` fails (it has almost no clean characters), so the app shows **"Automatic extraction is unavailable"**, saves the PO with `extraction_method = manual`, and leaves the form **empty** rather than filling it with garbage.

### Step 2 – header fields (`parsePoText`)
Label-tolerant regular expressions:
- **PO number**: `PO Number`, `PO No.`, `P.O. #`, `Purchase Order No.`, `Order No.` followed by a code containing a digit.
- **Date**: `PO Date` / `Order Date` / `Date` followed by `15-11-2026`, `15/11/2026`, `15.11.2026`, `15 Nov 2026` or `2026-11-15`. `parseDateToIso` assumes **day-month-year** and rejects impossible dates (31-02-2026).
- **Vendor**: `Vendor :` or `Supplier :` up to the end of the line.
- **Total**: `PO TOTAL`, `Grand Total`, `Total Amount`, `Net Total` (last occurrence).

### Step 3 – line items
1. Find the table header line (contains `SKU`/`Item Code` and `Qty`). If it has a `Sr.`/`S.No` column, a leading serial number is expected.
2. For each following line, until a footer line (`PO TOTAL`, `Grand Total`, `Terms`, `Authorised`…):
   - If it matches `SKU  description  qty  price  amount` → new item.
   - Else, if it has no amounts → it is a **wrapped description**: append it to the previous item. (Sample 1: "Coffee Body Scrub with Arabica Extract" + "and Walnut Shell 250g".)
   - Else → a warning ("Could not read table row") so the user knows to check.

### Currency
`parseMoneyToPaise` strips `₹`, `Rs.`, `INR`, spaces and commas, then splits on the decimal point: `₹1,24,500.00`, `Rs. 124500`, `INR 1,24,500`, `124,500` all become `12450000` paise. Anything else (letters, three decimals, negative) returns `null` → treated as missing, never guessed.

### What is OCR, and why scans need it
**OCR (Optical Character Recognition)** looks at the *pixels* of a page image and recognises letters. A scan has no text layer, so pdf.js returns nothing useful — only OCR could read it. **OCR is not implemented in this project** (optional challenge). How we would add it is in the README: render each page to an image (pdf.js + canvas), run **Tesseract** (free, open source; `tesseract.js`), feed the recognised text into the **same** `parsePoText()`, set `extraction_method = 'ocr'`, and rely on the same server checks. OCR makes mistakes like `0↔O`, `1↔l`, `5↔S`, dropped decimal points, and merged columns; our line maths and PO maths checks would catch most numeric mistakes because the numbers would no longer add up. Our parser already understands sample 4's template (Sr. column, `Purchase Order No.`, `Order Date`, `Rs.`, `Grand Total`); there is a unit test for that with clean text.

### How the four samples test different things
| Sample | Tests | Result in our app |
|---|---|---|
| `sample_1_digital.pdf` | Clean PO, 5 lines, one wrapped description, `₹` amounts | All fields + 5 lines extracted; checks pass; total ₹2,54,200.00 |
| `sample_2_mismatch.pdf` | `P.O. #` label, `20.11.2026`, `INR` amounts, wrong total | Extracted; PO total ₹1,42,500 vs calculated ₹1,24,500 flagged; **submit blocked** |
| `sample_3_resent.pdf` | Same PO number, `15 Nov 2026`, "SIGNED COPY" | Parsed fine, but upload refused **409 "PO number PO-2026-001 already exists"** after sample 1 |
| `sample_4_garbled.pdf` | Garbled text layer | Recognised as unreadable → manual entry, empty form |

---

## Chapter 8: Financial validation

All checks live in `src/lib/validation.ts` (`validatePo`). The **server** runs them on save (to return results) and **always on submit**, using the values stored in the database — not what the browser claims. The browser runs the same function only to highlight fields as you type.

| # | Check | Rule | Example |
|---|---|---|---|
| 1 | Required fields | PO number, date, vendor, total present (total > 0) | Sample 4 (manual) can't be submitted until all are typed in |
| 2 | Valid numbers | quantity > 0 (whole number), unit price > 0 | qty `0` → "Line 1: quantity must be a positive whole number." |
| 3 | Line maths | `|qty × unit price − line total| ≤ ₹1` (100 paise) | Sample 1 line 5: 400 × ₹245.50 = ₹98,200.00 ✓ |
| 4 | PO maths | `|Σ line totals − PO total| ≤ ₹1`; no lines → **"Line items not checked"** (not a pass) | Sample 2: Σ = ₹1,24,500.00, printed ₹1,42,500.00 → ✕ |
| 5 | Duplicates | PO number must not exist anywhere (any creator, any status) | Sample 3 after sample 1 → 409 |

**Sample 2 in detail:** lines are 500×₹120 = ₹60,000; 300×₹95 = ₹28,500; 200×₹180 = ₹36,000. Each line passes check 3. Their sum is 12,450,000 paise; the printed total is 14,250,000 paise; the difference (₹18,000) is far above the ₹1 tolerance, so check 4 fails. The PO total field turns red, the message reads *"PO total ₹1,42,500.00 does not match the sum of line totals ₹1,24,500.00."*, the Submit button is disabled, and even a direct `POST /submit` returns **400** with `issues: [{ field: "document_total_paise", ... }]`.

**Duplicate check in detail:** on upload we first query whether the number exists (friendly early message, before storing the file). The **real** guarantee is the `UNIQUE` constraint: if two uploads race, Postgres rejects the second insert with error `23505`, which we map to **409 "PO number … already exists"** — without saying who owns it or what it contains. Editing a draft's number to an existing one is refused the same way.

**Why backend validation is mandatory:** the browser can be bypassed (curl), modified (DevTools), or simply out of date. Only checks on the server, on stored data, can be trusted.

---

## Chapter 9: Security and reliability

- **Passwords** – hashed with bcrypt by Supabase Auth. Demo passwords are set by the seed script from the `DEMO_PASSWORD` env var, not written in code.
- **Database security** – RLS on every table; no write policies; privileged functions revoked from browser roles; roles stored in a server-only table.
- **Private file storage** – bucket `po-pdfs` is private (no public URLs, no storage policies). `GET /api/pos/:id/pdf` checks permission, then redirects to a **signed URL valid for 60 seconds**. File keys contain random UUIDs.
- **Upload limits** – 5 MB enforced in the API (413) and in the bucket config; file type checked by **magic bytes** `%PDF-` (415), not just the filename.
- **Environment variables** – `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are safe to expose (RLS protects data). `SUPABASE_SERVICE_ROLE_KEY` is **server-only**: no `NEXT_PUBLIC_` prefix, and modules using it import `server-only`, so the build fails if it ever gets bundled into browser code. `.env.local` is git-ignored; `.env.example` lists names only.
- **Error handling** – every route is wrapped by `route()` (`src/lib/server/http.ts`). Known errors return `{ error: "friendly message" }` with the right status. Unexpected errors are logged with stack trace on the server, and the user sees *"Something went wrong on our side… (ref abc123)"* — never a stack trace.
- **Logging** – JSON lines `{ ts, level, message, ... }` for every request (method, route, status, duration), every transition and every failure. They appear in Vercel → Project → Logs, searchable by `ref`.
- **Health check** – `GET /health` runs a real SQL function (`health_ping`) through the same client the app uses. 200 `{status:"ok",database:"ok"}` or **503** `{status:"error",database:"unreachable"}`.
- **Atomic approvals** – row lock + conditional update in one transaction (Chapter 6).
- **Audit history** – append-only by trigger, written in the same transaction as the status change, server timestamps.

---

## Chapter 10: Deployment

- **GitHub** holds the code (public repo `<AdmissionNumber>_mCaffeine_FDE`).
- **Vercel** (free Hobby plan) is connected to the repo: every push to `main` builds and deploys automatically. It runs pages and API routes as serverless functions, and shows logs.
- **Supabase** (free plan) hosts Postgres, Auth and Storage. Migrations are applied with `npm run db:migrate` (runs `supabase/migrations/*.sql` once each, tracked in `schema_migrations`); users are created with `npm run db:seed`.
- **Env vars** in Vercel: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.

**Upload request journey (browser → backend → storage → database → response)**
1. **Browser**: user picks a PDF and clicks *Upload and read*; the page `POST`s `multipart/form-data` to `/api/pos` with the session cookie.
2. **Backend (Vercel function)**: `requireUser` verifies the session with Supabase Auth (401 if not). Role check (403). Size (413) and `%PDF-` check (415). `unpdf` extracts text → quality check → parse header + lines. Early duplicate query (409).
3. **Object storage**: file uploaded to private bucket `po-pdfs/<user-id>/<uuid>.pdf`.
4. **Database**: `create_po()` inserts the PO, line items and the CREATE history row in one transaction. If it fails (e.g. duplicate race), the stored file is removed.
5. **Response**: `201 { id, extraction: {method, usable, warnings}, validation }`. The browser opens `/po/<id>` showing the filled, highlighted form.

Supabase free projects **pause after ~7 days of inactivity**; resume from the Supabase dashboard (Project → Restore). `/health` will return 503 while paused.

---

## Chapter 11: Testing

Two suites (Vitest):

**Unit tests** (`npm test`, no network): `tests/unit/`
- `money-dates.test.ts` – all four currency formats → same paise; paise exactness; rejects malformed amounts; all date formats; DD-MM-YYYY assumption; impossible dates.
- `validation.test.ts` – correct totals pass; each of checks 1–4; ₹1 tolerance boundary; "Line items not checked".
- `authz.test.ts` – the permission matrix for all four user types.
- `samples.test.ts` – runs the real extractor on **all four sample PDFs** and asserts exact values; malformed text is not accepted; sample-4 template parsed from clean text.

**API tests** (`npm run test:api`, against a running server + real Supabase): `tests/api/`
- `workflow.test.ts` – login ok/invalid, 401s, health, creator isolation, 404 for other creator's PO, approver can't see drafts, signed PDF link, submit/lock, 403 for non-approvers and creators, approver can't edit, reason required, reject → edit → resubmit → approve, 409 on double approval, approved is immutable, full history, lead1 self-approval 403, **parallel approval race (exactly one wins)**, duplicate PO 409 without leaking details, duplicate via edit, mismatch blocks submit, garbled PDF → manual, non-PDF 415.
- `rls.test.ts` – direct Supabase access with the public anon key: anonymous reads nothing, creators read only their own rows, no writes, can't change their role, can't delete/edit history, can't call `transition_po`.

### Results
Actual runs on 28-11-2026:

- **Unit tests: 44 passed, 0 failed** (Node 24 runner, `tests/unit/*.test.ts`).
- **API + RLS tests against the live deployment: 29 passed, 0 failed.** This includes the parallel-approval race (one 200, one 409), lead1 self-approval → 403, creator2 → 404 on creator1's PO, double approval → 409, missing reason → 400, and direct anon-key access unable to write or delete history.
- **Four sample PDFs uploaded through the live API** (`POST /api/pos`, then `POST /submit`):

| File | HTTP | Extracted | Checks | Submit |
|---|---|---|---|---|
| sample_1_digital.pdf | 201 | text_layer · PO-2026-001 · 2026-11-15 · ABC Industries · total 25,420,000 paise · 5 lines | calculated 25,420,000 → valid | 200 |
| sample_2_mismatch.pdf | 201 | text_layer · PO-2026-003 · 2026-11-20 · XYZ Cosmetics LLP · total 14,250,000 · 3 lines | calculated 12,450,000 → **invalid** | **400** |
| sample_3_resent.pdf (creator1, and again as creator2) | **409** | "PO number PO-2026-001 already exists. Duplicate purchase orders are not allowed." | — | — |
| sample_4_garbled.pdf | 201 | **manual** · all fields null · 0 lines | invalid (required fields) | 400 |

Note on the dev setup: the dev machine's network was too slow for a full `npm install` (~12 KB/s), so the app was built by Vercel. The Vitest-style tests were run with `tests/node-runner/` (a small shim onto Node's built-in test runner and TypeScript type-stripping). On a normal machine, `npm test` / `npm run test:api` run the same files with Vitest.

---

## Chapter 12: How to explain this project in an interview

### Two-minute explanation
"PEP Brands receives purchase orders as PDFs, and today an ops executive retypes them into a spreadsheet and gets approval over WhatsApp. That causes typing mistakes, wrong totals, duplicate POs, self-approvals and no audit trail. I built a small hosted web app on Next.js, Supabase and Vercel. A creator uploads the PDF; the server reads its text layer, extracts the header and every line item, and runs five checks: required fields, positive numbers, qty × price, sum of lines vs PO total, and duplicates. Problems are highlighted and submit is blocked until fixed. Unreadable PDFs are detected and the user types the values in. Submitted POs go to Finance; an approver who did not create the PO approves, or rejects with a reason, and the creator fixes and resubmits the same PO. Every rule is enforced on the server and again inside Postgres, so calling the API directly doesn't get around them; every action is written to an append-only history; PDFs are stored in a private bucket; there's a health endpoint and structured logs."

### Five-minute technical walkthrough
1. **Architecture** – browser → Next.js route handlers on Vercel → Supabase Auth / Storage / Postgres (diagram, Chapter 3).
2. **Data model** – four tables, paise as BIGINT, UNIQUE PO number, append-only history trigger (Chapter 4).
3. **Auth** – Supabase Auth with bcrypt; `requireUser` on every route; roles from `profiles`.
4. **Authz** – `authz.ts` pure functions; 401/403/404/409 policy; `transition_po` with row lock re-checks rules; RLS as a third layer.
5. **PDF** – unpdf text → quality gate → regex header → table walker with wrapped-line joining → `validatePo`.
6. **Ops** – `/health`, JSON logs with refs, env vars, private bucket with signed URLs.
7. **Tests** – unit tests on samples and rules; API tests for the permission matrix including a parallel-approval race.

### Likely interview questions

1. **What is an FDE?** A Forward Deployed Engineer works directly with the business users, understands their real pain, makes pragmatic trade-offs without a perfect spec, ships a working tool, and explains it to both engineers and non-technical people. Here: I focused on the control gaps (self-approval, duplicates, wrong totals) before anything cosmetic.

2. **Why this stack?** Next.js gives frontend and backend in one TypeScript project and deploys to Vercel for free with zero config. Supabase gives hosted Postgres (real SQL, constraints, transactions, RLS), password auth with bcrypt, and object storage, all on one free plan with no card. One language end-to-end keeps it understandable.

3. **What is RBAC?** Role-Based Access Control: permissions belong to roles (Creator, Approver), users get roles. We combine it with ownership rules (only your own POs) and a separation-of-duties rule (you can't approve what you created).

4. **Authentication vs authorisation?** Authentication proves who you are (password → session token, 401 if missing). Authorisation decides what you may do (role/ownership/state checks, 403/404/409).

5. **Where are permission checks in the code?** `src/lib/server/auth.ts` (`requireUser`, 401), `src/lib/authz.ts` (rules), called from `src/lib/server/po.ts` before every DB access; repeated in Postgres `transition_po`/`save_po`; RLS policies in the migration.

6. **Why 404 instead of 403 for someone else's PO?** 403 would confirm that the ID exists and belongs to someone else. 404 reveals nothing. For role failures (a creator trying to approve) we return 403, because the role check doesn't depend on the PO existing.

7. **How do you prevent self-approval?** `canDecide` compares `po.created_by` with the caller's ID → 403. The DB function repeats the check under a row lock (`SELF_APPROVAL`). It's based on who created the PO, not on roles, so lead1 (both roles) is blocked too. Tested via direct API calls.

8. **What happens if two approvers click Approve simultaneously?** `transition_po` does `SELECT … FOR UPDATE`, so the second request waits; when it resumes the status is APPROVED and it raises `INVALID_TRANSITION` → 409. One status change, one history row. There's an automated test firing both in parallel.

9. **How do you prevent duplicate POs?** A `UNIQUE` constraint on `po_number` (normalised upper-case/trimmed by a CHECK constraint). The API also checks early for a nicer message, but the constraint is the real guarantee, including under races. The 409 message says only that the number exists.

10. **Why is server-side validation important?** The client is under the user's control and can be bypassed with curl. The server re-runs every check on the stored data at submit time.

11. **Why integer paise?** Binary floating point can't represent 0.1 exactly; sums drift. Integers are exact. We also parse strings without parseFloat.

12. **How does PDF text extraction work?** A digital PDF has text-drawing operators; pdf.js (via unpdf) interprets them and returns the strings in reading order with line breaks. Then our regex-based parser maps text to fields.

13. **How do you detect a garbled PDF?** Not by length only: ratio of clean characters, ratio of word-like tokens, and presence of PO vocabulary. Sample 4 fails all three. We then save it as manual entry with an empty form.

14. **What is OCR?** Optical Character Recognition: recognising characters from an image's pixels. Needed for scans because they have no text layer. Not implemented; plan: render page → Tesseract → same parser → same checks, `extraction_method='ocr'`.

15. **What mistakes does OCR make and how would your checks catch them?** Confusing O/0, l/1, S/5, missing decimal points or commas, merged columns. A wrong digit breaks qty × price or the PO total sum, which checks 3/4 flag; a wrong PO number would still be a valid-looking string, so the user must review it against the PDF (we always show the original).

16. **Would you use an AI model to read PDFs?** Possible for odd templates, but text layer first; models can invent plausible numbers, so every value must still pass our checks; and sending supplier documents to a third party has confidentiality implications, so it would need a business/legal decision.

17. **How do you handle wrapped descriptions?** In the table, a line with no amounts directly under an item row is appended to that item's description.

18. **How are dates interpreted?** `parseDateToIso` accepts `-`, `/`, `.` separators and `15 Nov 2026`; numeric dates are day-month-year; impossible dates are rejected. Stored as ISO, shown as DD-MM-YYYY.

19. **How do you diagnose a failing Approve button (Monday, 12 POs by noon)?** (1) Hit `/health`: if 503, the database is unreachable or the Supabase project is paused → restore it in the dashboard. (2) Open Vercel logs, filter `/api/pos/:id/decision`: look at status codes. 401 → sessions/keys (did someone rotate the anon key?); 403 → is the user actually an approver in `profiles`, or are they the creator?; 409 → POs not in SUBMITTED; 500 → the log line has the `ref` and the real error (e.g. missing `SUPABASE_SERVICE_ROLE_KEY` env var after a redeploy, a migration not applied). (3) Check Vercel env vars and the latest deployment diff. (4) Reproduce with curl using a Bearer token. Meanwhile, a second approver can clear the queue.

20. **What happens if Supabase is unavailable?** API calls fail; users get a friendly "Something went wrong… (ref …)" message, errors are logged, `/health` returns 503. No partial writes, because each change is a single transaction.

21. **How would you scale the application?** Vercel scales functions automatically. Postgres: add indexes (status, created_by already indexed), pagination on lists, Supabase's connection pooler, a paid tier for more compute. Move PDF extraction/OCR to a background job queue if files get large. Add caching for read-heavy dashboards.

22. **Why is the audit log append-only and how do you guarantee it?** Audit needs to trust it. A DB trigger blocks UPDATE/DELETE/TRUNCATE for everyone, RLS gives no write access, and no API route modifies it. History rows are inserted in the same transaction as the status change, with DB server time.

23. **What is RLS and why use it if the API checks permissions?** Row Level Security: Postgres filters rows per user. The anon key is public, so without RLS anyone could query Supabase's REST API directly. It's defence in depth.

24. **Why is the service-role key dangerous and how is it protected?** It bypasses RLS. It's only in server env vars, never `NEXT_PUBLIC_`, and modules using it import `server-only` so it can't be bundled into client code.

25. **How are PDFs stored and served?** Private bucket, key `<user-id>/<uuid>.pdf`. The PO page links to `/api/pos/:id/pdf`, which checks the user may view the PO, then redirects to a 60-second signed URL.

26. **Why can't a creator just upload sample 3 again as a new PO?** The PO number is extracted, and the unique constraint refuses it; the creator is told it already exists. After rejection, the creator edits the same PO instead.

27. **What would you improve next?** OCR for scans, email ingestion, pagination/search, password reset, invoice matching, decimal quantities, more templates/vendor-specific parsing, notifications to approvers.

28. **How do you know your tests are meaningful?** They run against the real sample PDFs and the real deployed stack, and they test the failure cases (403/404/409/400), not just happy paths, including a race condition.

29. **Why Postgres functions instead of doing everything in TypeScript?** Atomicity: header, line items, status and history change together or not at all, and the lock prevents races. The TypeScript layer still does the checks first for clear error messages.

30. **What's a known limitation of your parser?** It is template-tolerant but regex-based: unusual layouts (multi-page tables, columns split by the PDF generator, amounts without decimals in the line table) may need manual correction. The user always reviews before submit, and the checks catch numeric errors.
