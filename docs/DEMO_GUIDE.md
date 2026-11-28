# Demo Guide

URL: https://22je0915-m-caffeine-fde.vercel.app · Password for all users: `PepDemo@2026` · Sample PDFs: `samples/`

Tip: use one normal window and one private window so two users can be logged in at once.

## Log in as each role
Open the URL, enter the username (`creator1`, `creator2`, `approver1`, `lead1`) and the password. The header shows the name and roles. Creators see **My purchase orders**; approvers see **Awaiting approval** and **Recently decided**; lead1 sees all three.

## Upload a PO and show extraction (sample 1)
1. As **creator1** → **+ Upload PO** → choose `sample_1_digital.pdf` → **Upload and read**.
2. The review page shows PO-2026-001, 15-11-2026, ABC Industries and 5 line items. The wrapped "Coffee Body Scrub with Arabica Extract and Walnut Shell 250g" is joined into one line. The badge says *Read from PDF text*.
3. Footer: document total ₹2,54,200.00 = calculated total, **✓ All checks passed**.
4. Click **Open original PDF** to show the private file via a signed link.

## Show a mismatch (sample 2)
1. As **creator1** upload `sample_2_mismatch.pdf`.
2. The PO total field is red: *"PO total ₹1,42,500.00 does not match the sum of line totals ₹1,24,500.00."* **Submit** is disabled, and the server also returns 400 if called directly.
3. Change the total to `124500`. The check turns green. Save draft / Submit.

## Show duplicate detection (sample 3)
After sample 1 is saved, upload `sample_3_resent.pdf` (as creator1 **or creator2**). You get *"PO number PO-2026-001 already exists"* and no second PO is created. The message doesn't say whose PO it is.

## Show an unreadable PDF (sample 4)
Upload `sample_4_garbled.pdf`. A yellow banner says automatic extraction is unavailable; the form is empty and the badge says *Manual entry*. Type the values from the PDF, add lines with **+ Add line**, and the same checks run.

## Approve
1. As **creator1** open PO-2026-001 → **Submit for approval**. The status becomes SUBMITTED and the fields lock.
2. As **approver1** open it from **Awaiting approval** → **Approve**. The status becomes APPROVED and the history shows *Approve · Approver One (approver1) · time*.

## Reject and resubmit
1. As approver1, on another submitted PO, type a reason → **Reject**. The Reject button is disabled while the reason is empty.
2. As the creator open it: status REJECTED, the reason is in the history, and the fields are editable again. Fix it → **Resubmit for approval**. The history shows *Resubmit*.

## Creators can't approve their own PO
1. As **lead1** upload any PO (e.g. sample 2 after correcting the total, or a new PDF) and submit it.
2. lead1 sees it in **Awaiting approval** marked "(you)". Opening it shows *"You created this PO, so another approver must decide it"* instead of buttons.
3. To show the server enforces this (optional, in a terminal):
```bash
TOKEN=$(curl -s -X POST $URL/api/auth/login -H 'content-type: application/json' -d '{"username":"lead1","password":"PepDemo@2026"}' | jq -r .access_token)
curl -i -X POST $URL/api/pos/<po-id>/decision -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"decision":"APPROVE"}'
# → HTTP 403 {"error":"You cannot approve or reject a purchase order you created."}
```
4. Also: as creator2, paste creator1's PO URL → "Purchase order not found" (404).

## 3-minute script
1. **(0:00) Problem.** "POs are retyped into a sheet and approved on WhatsApp: typos, wrong totals, duplicates, self-approval, no history. This tool fixes that."
2. **(0:20) Upload sample 1** as creator1. Show the filled fields, 5 lines with the wrapped description, totals matching, *Read from PDF text*, and the original PDF.
3. **(0:50) Upload sample 2.** Show the red total and message, Submit disabled. "The server re-checks on submit, whatever the browser sends."
4. **(1:15) Upload sample 3.** "Already exists": the database's unique constraint.
5. **(1:30) Upload sample 4.** Garbled text detected → manual entry, no garbage.
6. **(1:45) Submit sample 1** → log in as approver1 → reject with a reason → creator1 fixes and resubmits → approver1 approves. Show the history timeline.
7. **(2:30) lead1** submits their own PO → can't approve it (UI message; the curl call gives 403).
8. **(2:50) Close.** `/health` returns OK. "Rules live in authz.ts and in Postgres; history is append-only; PDFs are in a private bucket."
