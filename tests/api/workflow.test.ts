// End-to-end permission + workflow tests. These call the HTTP API directly
// (no UI), the way someone with curl/Postman would try to get around the rules.
// Requires: a running server (TEST_BASE_URL) and DEMO_PASSWORD for the seeded users.
import { beforeAll, describe, expect, it } from "vitest";
import { BASE, call, login, poPdf, upload, makePdf } from "./helpers";

const run = Date.now().toString(36).toUpperCase();
const num = (s: string) => `TEST-${run}-${s}`;
const T: Record<string, string> = {};

beforeAll(async () => {
  if (!process.env.DEMO_PASSWORD) throw new Error("Set DEMO_PASSWORD to run API tests");
  for (const u of ["creator1", "creator2", "approver1", "lead1"]) {
    const r = await login(u);
    expect(r.status, `login ${u}`).toBe(200);
    T[u] = r.token!;
  }
});

describe("authentication", () => {
  it("successful login returns a token", () => expect(T.creator1).toBeTruthy());
  it("invalid login → 401", async () => {
    expect((await login("creator1", "wrong-password")).status).toBe(401);
    expect((await login("nobody", "whatever123")).status).toBe(401);
  });
  it("no token → 401; garbage token → 401", async () => {
    expect((await call(null, "GET", "/api/pos")).status).toBe(401);
    expect((await call("not-a-real-token", "GET", "/api/pos")).status).toBe(401);
    expect((await call(null, "POST", "/api/pos/00000000-0000-0000-0000-000000000000/decision", { decision: "APPROVE" })).status).toBe(401);
  });
  it("/health → 200 with database ok", async () => {
    const r = await fetch(`${BASE}/health`);
    expect(r.status).toBe(200);
    expect((await r.json()).database).toBe("ok");
  });
});

describe("full workflow and permission rules", () => {
  let A = ""; // creator1's PO

  it("creator1 uploads a digital PDF → DRAFT with extracted fields", async () => {
    const r = await upload(T.creator1, poPdf(num("A")));
    expect(r.status).toBe(201);
    expect(r.body.extraction.method).toBe("text_layer");
    expect(r.body.validation.valid).toBe(true);
    A = r.body.id;
    const d = await call(T.creator1, "GET", `/api/pos/${A}`);
    expect(d.body.po).toMatchObject({ po_number: num("A"), po_date: "2026-11-15", status: "DRAFT", document_total_paise: 8_850_000 });
    expect(d.body.line_items).toHaveLength(2);
  });

  it("creator sees only their own POs", async () => {
    const mine1 = await call(T.creator1, "GET", "/api/pos");
    const mine2 = await call(T.creator2, "GET", "/api/pos");
    expect(mine1.body.mine.some((p: { id: string }) => p.id === A)).toBe(true);
    expect(mine2.body.mine.some((p: { id: string }) => p.id === A)).toBe(false);
    expect(mine2.body.queue).toEqual([]); // creators get no approval queue
  });

  it("creator2 cannot open, edit, submit or download creator1's PO → 404", async () => {
    expect((await call(T.creator2, "GET", `/api/pos/${A}`)).status).toBe(404);
    expect((await call(T.creator2, "PUT", `/api/pos/${A}`, { po_number: "HACK" })).status).toBe(404);
    expect((await call(T.creator2, "POST", `/api/pos/${A}/submit`)).status).toBe(404);
    expect((await call(T.creator2, "GET", `/api/pos/${A}/pdf`)).status).toBe(404);
  });

  it("approvers cannot see other people's drafts", async () => {
    expect((await call(T.approver1, "GET", `/api/pos/${A}`)).status).toBe(404);
  });

  it("original PDF opens via a signed link for the owner", async () => {
    const r = await call(T.creator1, "GET", `/api/pos/${A}/pdf`);
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toMatch(/\/storage\/v1\/object\/sign\/po-pdfs\//);
  });

  it("creator1 submits; SUBMITTED PO is locked against editing (409)", async () => {
    const s = await call(T.creator1, "POST", `/api/pos/${A}/submit`);
    expect(s.status).toBe(200);
    expect(s.body).toMatchObject({ status: "SUBMITTED", action: "SUBMIT" });
    expect((await call(T.creator1, "PUT", `/api/pos/${A}`, { po_number: num("A") })).status).toBe(409);
    expect((await call(T.creator1, "POST", `/api/pos/${A}/submit`)).status).toBe(409);
  });

  it("non-approvers cannot approve (403), including the creator", async () => {
    expect((await call(T.creator1, "POST", `/api/pos/${A}/decision`, { decision: "APPROVE" })).status).toBe(403);
    expect((await call(T.creator2, "POST", `/api/pos/${A}/decision`, { decision: "APPROVE" })).status).toBe(403);
  });

  it("approver cannot edit PO contents", async () => {
    expect((await call(T.approver1, "PUT", `/api/pos/${A}`, { po_number: "X" })).status).toBe(403);
  });

  it("rejection requires a non-empty reason (400)", async () => {
    expect((await call(T.approver1, "POST", `/api/pos/${A}/decision`, { decision: "REJECT" })).status).toBe(400);
    expect((await call(T.approver1, "POST", `/api/pos/${A}/decision`, { decision: "REJECT", reason: "   " })).status).toBe(400);
  });

  it("approver rejects with reason → REJECTED", async () => {
    const r = await call(T.approver1, "POST", `/api/pos/${A}/decision`, { decision: "REJECT", reason: "Vendor name is wrong" });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe("REJECTED");
  });

  it("rejected PO can be edited and resubmitted by its creator", async () => {
    const d = (await call(T.creator1, "GET", `/api/pos/${A}`)).body;
    const form = {
      po_number: d.po.po_number, po_date: "15-11-2026", vendor_name: "Corrected Vendor Pvt Ltd", document_total: "88500.00",
      line_items: d.line_items.map((li: { sku: string; description: string; quantity: number; unit_price_paise: number; line_total_paise: number }) => ({
        sku: li.sku, description: li.description, quantity: String(li.quantity),
        unit_price: String(li.unit_price_paise / 100), line_total: String(li.line_total_paise / 100),
      })),
    };
    expect((await call(T.creator1, "PUT", `/api/pos/${A}`, form)).status).toBe(200);
    const s = await call(T.creator1, "POST", `/api/pos/${A}/submit`);
    expect(s.status).toBe(200);
    expect(s.body).toMatchObject({ status: "SUBMITTED", action: "RESUBMIT" });
  });

  it("approver approves another creator's PO; double approval refused (409); approved PO immutable", async () => {
    const r = await call(T.approver1, "POST", `/api/pos/${A}/decision`, { decision: "APPROVE" });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe("APPROVED");
    expect((await call(T.approver1, "POST", `/api/pos/${A}/decision`, { decision: "APPROVE" })).status).toBe(409);
    expect((await call(T.lead1, "POST", `/api/pos/${A}/decision`, { decision: "REJECT", reason: "late" })).status).toBe(409);
    expect((await call(T.creator1, "PUT", `/api/pos/${A}`, { vendor_name: "changed" })).status).toBe(409);
    expect((await call(T.creator1, "POST", `/api/pos/${A}/submit`)).status).toBe(409);
  });

  it("every action is in the history with actor and remark", async () => {
    const d = (await call(T.creator1, "GET", `/api/pos/${A}`)).body;
    expect(d.actions.map((a: { action: string }) => a.action)).toEqual(["CREATE", "SUBMIT", "REJECT", "RESUBMIT", "APPROVE"]);
    const reject = d.actions.find((a: { action: string }) => a.action === "REJECT");
    expect(reject.remark).toBe("Vendor name is wrong");
    expect(reject.actor_name).toMatch(/approver1/);
  });
});

describe("self-approval and concurrency", () => {
  it("lead1 cannot approve or reject their own PO (403); approver1 can", async () => {
    const u = await upload(T.lead1, poPdf(num("L")));
    expect(u.status).toBe(201);
    expect((await call(T.lead1, "POST", `/api/pos/${u.body.id}/submit`)).status).toBe(200);
    expect((await call(T.lead1, "POST", `/api/pos/${u.body.id}/decision`, { decision: "APPROVE" })).status).toBe(403);
    expect((await call(T.lead1, "POST", `/api/pos/${u.body.id}/decision`, { decision: "REJECT", reason: "x" })).status).toBe(403);
    expect((await call(T.approver1, "POST", `/api/pos/${u.body.id}/decision`, { decision: "APPROVE" })).status).toBe(200);
  });

  it("two simultaneous approvals: exactly one succeeds", async () => {
    const u = await upload(T.creator2, poPdf(num("C")));
    await call(T.creator2, "POST", `/api/pos/${u.body.id}/submit`);
    const results = await Promise.all([
      call(T.approver1, "POST", `/api/pos/${u.body.id}/decision`, { decision: "APPROVE" }),
      call(T.lead1, "POST", `/api/pos/${u.body.id}/decision`, { decision: "APPROVE" }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const d = (await call(T.creator2, "GET", `/api/pos/${u.body.id}`)).body;
    expect(d.actions.filter((a: { action: string }) => a.action === "APPROVE")).toHaveLength(1);
  });
});

describe("PDF checks through the API", () => {
  it("duplicate PO number from another creator is rejected without leaking details (409)", async () => {
    const first = await upload(T.creator1, poPdf(num("D"), { vendor: "Secret Vendor Co" }));
    expect(first.status).toBe(201);
    const dup = await upload(T.creator2, poPdf(num("D")));
    expect(dup.status).toBe(409);
    expect(dup.body.error).toMatch(/already exists/);
    expect(JSON.stringify(dup.body)).not.toMatch(/Secret Vendor|creator1|Creator One/);
  });

  it("changing a draft's number to an existing one is rejected by the DB constraint (409)", async () => {
    const mine = await upload(T.creator2, poPdf(num("E")));
    const r = await call(T.creator2, "PUT", `/api/pos/${mine.body.id}`, { po_number: num("D"), line_items: [] });
    expect(r.status).toBe(409);
  });

  it("mismatched PO total blocks submission (400) with the field flagged", async () => {
    const u = await upload(T.creator1, poPdf(num("M"), { total: "1,42,500.00" }));
    expect(u.status).toBe(201);
    expect(u.body.validation.totals_match).toBe(false);
    const s = await call(T.creator1, "POST", `/api/pos/${u.body.id}/submit`);
    expect(s.status).toBe(400);
    expect(s.body.details.issues.map((i: { field: string }) => i.field)).toContain("document_total_paise");
  });

  it("garbled/unreadable PDF → manual entry, empty form", async () => {
    const garbage = makePdf(["×¸÷ ¿«°×¦¶ U«¿¦®¸÷¿°§¯ ×C±¿§¨°¤¤¦", "¶÷¯°·¨¨¸ «¬¬Y¶ ·A÷¤¶T¨© ¯±¶§® ´¸÷ ÷¶©®®«×¶T¦¦"]);
    const u = await upload(T.creator1, garbage, "scan.pdf");
    expect(u.status).toBe(201);
    expect(u.body.extraction.method).toBe("manual");
    const d = (await call(T.creator1, "GET", `/api/pos/${u.body.id}`)).body;
    expect(d.po).toMatchObject({ po_number: null, vendor_name: null, document_total_paise: null, extraction_method: "manual" });
    expect((await call(T.creator1, "POST", `/api/pos/${u.body.id}/submit`)).status).toBe(400);
  });

  it("non-PDF upload → 415; creators only can upload (approver1 → 403)", async () => {
    expect((await upload(T.creator1, new TextEncoder().encode("hello, not a pdf"), "x.pdf")).status).toBe(415);
    expect((await upload(T.approver1, poPdf(num("Z")))).status).toBe(403);
  });
});
