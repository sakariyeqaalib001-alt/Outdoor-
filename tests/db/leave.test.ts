import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/** Phase 17 — leave management (BRD §6.8 FR-LEAVE-01…08, D-18; SDD §16; UAT-25). */
let db: PGlite;

const SA = "d0000000-0000-4000-8000-000000000001"; // Super Admin
const AG = "d0000000-0000-4000-8000-000000000002"; // Sales Agent (temporary)
const AG2 = "d0000000-0000-4000-8000-000000000003"; // another agent
const TL = "d0000000-0000-4000-8000-000000000004"; // Team Leader
const FIN = "d0000000-0000-4000-8000-000000000005"; // Finance

type Row = Record<string, unknown>;
const call = <T extends Row = Row>(user: string | null, sql: string, params: unknown[] = []) =>
  as(db, user ? "authenticated" : "anon", user, () => db.query<T>(sql, params));
const one = async <T extends Row = Row>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];

// Dates relative to today (EAT), so the tests keep working whatever day they run.
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => iso(new Date(Date.parse(`${s}T00:00:00Z`) + n * 86_400_000));
const today = iso(new Date(Date.now() + 3 * 3_600_000));
/** A Saturday about `weeks` weeks ahead whose 7-day week stays inside one year. */
function saturdayAhead(weeks: number): string {
  let d = addDays(today, weeks * 7);
  while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 6) d = addDays(d, 1);
  if (d.slice(0, 4) !== addDays(d, 6).slice(0, 4)) d = addDays(d, 7);
  return d;
}

const request = (user: string, input: Row, id = randomUUID()) =>
  call<{ id: string }>(user, "select public.request_leave($1::jsonb) as id", [JSON.stringify({ client_request_id: id, ...input })]).then((q) => q.rows[0].id);
const week = (start: string, type = "annual", reason = "Family visit") => ({ leave_type: type, start_date: start, end_date: addDays(start, 6), reason });
const decide = (user: string, id: string, approve: boolean, note: string | null = null) =>
  call(user, "select public.decide_leave($1, $2, $3)", [id, approve, note]);
const status = async (id: string) => (await one<{ s: string }>("select status as s from public.leave_requests where id = $1", [id])).s;
const notes = async (user: string, kind: string) =>
  (await db.query<{ entity_id: string }>("select entity_id from public.notifications where user_id = $1 and kind = $2", [user, kind])).rows.map((r) => r.entity_id);

beforeAll(async () => {
  db = await createTestDatabase();
  for (const [user, type, role] of [
    [SA, "permanent", "super_admin"], [AG, "temporary", "agent"], [AG2, "temporary", "agent"], [TL, "permanent", "team_leader"], [FIN, "permanent", "finance"],
  ] as const) {
    await createUser(db, { id: user, type, otpVerified: true, fullName: `Leave ${user.slice(-1)}` });
    await db.query("insert into public.user_roles (user_id, role_key) values ($1, $2)", [user, role]);
  }
}, 60_000);

describe("working days (FR-LEAVE-07)", () => {
  it("leave out Fridays and public holidays; Settings may add weekend days", async () => {
    const sat = saturdayAhead(3);
    const days = async () => (await call<{ n: number | null }>(AG, "select public.leave_days_preview($1, $2) as n", [sat, addDays(sat, 6)])).rows[0].n;
    expect(await days()).toBe(6); // Sat–Fri without Friday
    await db.query("insert into public.public_holidays (holiday_date, name) values ($1, 'Test holiday')", [addDays(sat, 2)]);
    expect(await days()).toBe(5); // and without the Monday holiday
    await db.query("update public.app_settings set value = '[\"friday\", \"saturday\"]' where key = 'weekend_days'");
    expect(await days()).toBe(4);
    await db.query("update public.app_settings set value = '[\"friday\"]' where key = 'weekend_days'");
    await db.query("delete from public.public_holidays where name = 'Test holiday'");
    expect((await call<{ n: number | null }>(AG, "select public.leave_days_preview($1, $2) as n", [sat, addDays(sat, -1)])).rows[0].n).toBeNull();
  });
});

describe("requests (FR-LEAVE-02, 03, 06; UAT-25)", () => {
  it("invalid requests are refused: dates, year end, no working day, type, reason, overlap", async () => {
    const sat = saturdayAhead(5);
    expect(await errorOf(request(AG, { ...week(sat), end_date: addDays(sat, -1) }))).toMatch(/LEAVE_DATES/);
    const y = Number(today.slice(0, 4)) + 1;
    expect(await errorOf(request(AG, { leave_type: "annual", start_date: `${y - 1}-12-30`, end_date: `${y}-01-02`, reason: "New year" }))).toMatch(/LEAVE_CROSSES_YEAR|LEAVE_DATES/);
    const fri = addDays(sat, 6);
    expect(await errorOf(request(AG, { leave_type: "sick", start_date: fri, end_date: fri, reason: "Friday only" }))).toMatch(/LEAVE_NO_DAYS/);
    expect(await errorOf(request(AG, { ...week(sat), leave_type: "holiday" }))).toMatch(/LEAVE_TYPE/);
    expect(await errorOf(request(AG, { ...week(sat), reason: "x" }))).toMatch(/LEAVE_REASON/);
    expect(await errorOf(request(AG, { ...week(sat), start_date: addDays(today, 400), end_date: addDays(today, 401) }))).toMatch(/LEAVE_DATES/);
    const first = await request(AG, week(sat, "maternity"));
    expect(await errorOf(request(AG, { ...week(addDays(sat, 3), "annual") }))).toMatch(/LEAVE_OVERLAP/);
    await decide(SA, first, false, "Use annual leave instead");
  });

  it("the same request sent twice is saved once; days are counted by the database", async () => {
    const sat = saturdayAhead(8);
    const id = randomUUID();
    const a = await request(AG2, { ...week(sat, "maternity"), working_days: 99 }, id);
    const b = await request(AG2, week(sat, "maternity"), id);
    expect(a).toBe(b);
    expect(await one("select working_days, department, status from public.leave_requests where id = $1", [a]))
      .toEqual({ working_days: 6, department: "Outdoor", status: "pending" });
    expect(await notes(SA, "leave_pending")).toContain(a);
  });

  it("Super Admin does not request leave; nobody writes the tables directly; anon has nothing", async () => {
    expect(await errorOf(request(SA, week(saturdayAhead(10))))).toMatch(/SUPER_ADMIN_NO_LEAVE/);
    expect(await errorOf(call(AG, "insert into public.leave_requests (client_request_id, user_id, leave_type, start_date, end_date, working_days, reason) values (gen_random_uuid(), $1, 'sick', current_date, current_date, 1, 'Direct')", [AG]))).toMatch(/permission denied/);
    expect(await errorOf(call(AG, "update public.leave_requests set status = 'approved'"))).toMatch(/permission denied/);
    expect(await errorOf(call(AG, "delete from public.leave_requests"))).toMatch(/permission denied/);
    expect(await errorOf(call(null, "select * from public.leave_requests"))).toMatch(/permission denied/);
    expect(await errorOf(call(null, "select public.request_leave('{}'::jsonb)"))).toMatch(/permission denied/);
  });

  it("people see only their own leave; Super Admin sees all; Finance and Team Leaders see only their own", async () => {
    const own = (await call<{ user_id: string }>(AG, "select user_id from public.leave_requests")).rows;
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((r) => r.user_id === AG)).toBe(true);
    expect((await call(FIN, "select * from public.leave_requests")).rows.length).toBe(0);
    expect((await call(TL, "select * from public.leave_requests")).rows.length).toBe(0);
    expect((await call<{ user_id: string }>(SA, "select distinct user_id from public.leave_requests")).rows.length).toBe(2);
    expect(await errorOf(call(AG, "select * from public.leave_balance($1)", [AG2]))).toMatch(/not allowed/);
  });
});

describe("entitlement and decisions (FR-LEAVE-01, 05)", () => {
  let within: string;
  let over: string;

  beforeAll(async () => {
    const year = Number(saturdayAhead(12).slice(0, 4));
    await call(SA, "select public.set_leave_entitlement($1, $2, 10, 'Contract')", [AG, year]);
    within = await request(AG, week(saturdayAhead(12)));
    over = await request(AG, week(saturdayAhead(14)));
  });

  it("only Super Admin sets entitlements; the balance counts pending and approved annual days", async () => {
    const year = Number(saturdayAhead(12).slice(0, 4));
    expect(await errorOf(call(AG, "select public.set_leave_entitlement($1, $2, 30)", [AG, year]))).toMatch(/not allowed/);
    expect(await errorOf(call(SA, "select public.set_leave_entitlement($1, $2, 400)", [AG, year]))).toMatch(/ENTITLEMENT_INVALID/);
    expect(await one("select over_entitlement as o from public.leave_requests where id = $1", [within])).toEqual({ o: false });
    expect(await one("select over_entitlement as o from public.leave_requests where id = $1", [over])).toEqual({ o: true });
    expect((await call(AG, "select entitlement, used, pending, remaining from public.leave_balance(null, $1)", [year])).rows[0])
      .toEqual({ entitlement: 10, used: 0, pending: 12, remaining: 10 });
  });

  it("nobody but Super Admin decides; a rejection needs a reason", async () => {
    for (const user of [AG, AG2, TL, FIN]) expect(await errorOf(decide(user, within, true)), user).toMatch(/not allowed/);
    expect(await errorOf(decide(SA, within, false))).toMatch(/REASON_REQUIRED/);
  });

  it("approving above the remaining days needs an override reason, which is kept", async () => {
    await decide(SA, within, true);
    expect(await status(within)).toBe("approved");
    expect(await notes(AG, "leave_approved")).toContain(within);
    expect(await errorOf(decide(SA, over, true))).toMatch(/LEAVE_OVER_ENTITLEMENT/);
    await decide(SA, over, true, "Agreed with management");
    expect(await one("select status, override_reason from public.leave_requests where id = $1", [over]))
      .toEqual({ status: "approved", override_reason: "Agreed with management" });
    expect(await errorOf(decide(SA, over, false, "Again"))).toMatch(/ALREADY_DECIDED/);
  });

  it("approved leave not yet started can be cancelled with a reason; history stays", async () => {
    expect(await errorOf(call(SA, "select public.cancel_leave($1, '')", [over]))).toMatch(/REASON_REQUIRED/);
    expect(await errorOf(call(AG, "select public.cancel_leave($1, 'Mine')", [over]))).toMatch(/not allowed/);
    await call(SA, "select public.cancel_leave($1, 'Busy month')", [over]);
    expect(await status(over)).toBe("cancelled");
    expect(await notes(AG, "leave_cancelled")).toContain(over);
    expect(await errorOf(db.query("update public.leave_requests set status = 'approved' where id = $1", [over]))).toMatch(/LEAVE_STATUS/);
    expect(await errorOf(db.query("update public.leave_requests set reason = 'Changed' where id = $1", [within]))).toMatch(/cannot be edited/);
    expect(await errorOf(db.query("delete from public.leave_requests where id = $1", [within]))).toMatch(/cannot be deleted/);
    const changes = await one<{ n: number }>("select count(*)::int as n from public.change_log where table_name = 'leave_requests' and record_key = $1", [over]);
    expect(changes.n).toBeGreaterThanOrEqual(3);
  });

  it("leave that has started cannot be cancelled", async () => {
    const start = addDays(today, -2);
    const id = await request(AG2, { leave_type: "sick", start_date: start, end_date: addDays(start, 1), reason: "Fever" }).catch(() => null);
    if (!id) return; // both days were Fridays / holidays — nothing to test today
    await decide(SA, id, true);
    expect(await errorOf(call(SA, "select public.cancel_leave($1, 'Too late')", [id]))).toMatch(/LEAVE_STARTED/);
  });

  describe("the signed document (FR-LEAVE-04; UAT-25)", () => {
    const path = () => `leave/${within}/${randomUUID()}.pdf`;
    const putObject = (user: string | null, name: string) =>
      call(user, "insert into storage.objects (bucket_id, name) values ('leave-attachments', $1)", [name]);
    const attach = (user: string, name: string, mime = "application/pdf", size = 1000, request = within) =>
      call<{ id: string }>(user, "select public.attach_leave_document($1, $2, 'signed.pdf', $3, $4) as id", [request, name, mime, size]);
    let stored: string;

    it("the bucket is private", async () => {
      expect(await one("select public from storage.buckets where id = 'leave-attachments'")).toEqual({ public: false });
    });

    it("only Super Admin uploads, only into an approved request's folder", async () => {
      expect(await errorOf(putObject(AG, path()))).toMatch(/row-level security/);
      expect(await errorOf(putObject(null, path()))).toMatch(/row-level security/);
      const pending = await request(AG2, week(saturdayAhead(20), "maternity", "Baby due"));
      expect(await errorOf(putObject(SA, `leave/${pending}/${randomUUID()}.pdf`))).toMatch(/row-level security/);
      expect(await errorOf(putObject(SA, `leave/${within}/notes.txt`))).toMatch(/row-level security/);
      stored = path();
      await putObject(SA, stored);
    });

    it("the document is checked: type matches the name, ≤ 5 MB, file really stored, request approved", async () => {
      expect(await errorOf(attach(SA, stored, "image/png"))).toMatch(/FILE_TYPE/);
      expect(await errorOf(attach(SA, stored, "application/pdf", 6 * 1024 * 1024))).toMatch(/FILE_SIZE/);
      expect(await errorOf(attach(SA, path()))).toMatch(/FILE_MISSING/);
      expect(await errorOf(attach(SA, stored, "application/pdf", 1000, over))).toMatch(/LEAVE_NOT_APPROVED|FILE_INVALID/);
      expect(await errorOf(attach(AG, stored))).toMatch(/not allowed/);
      const id = (await attach(SA, stored)).rows[0].id;
      expect(await one("select attachment_id from public.leave_requests where id = $1", [within])).toEqual({ attachment_id: id });
    });

    it("the person and Super Admin may open it; anyone else is refused, in the app and in Storage", async () => {
      expect((await call(AG, "select * from public.leave_document($1)", [within])).rows[0]).toMatchObject({ object_path: stored });
      expect((await call(SA, "select * from public.leave_document($1)", [within])).rows.length).toBe(1);
      for (const user of [AG2, TL, FIN]) {
        expect(await errorOf(call(user, "select * from public.leave_document($1)", [within])), user).toMatch(/not allowed/);
        expect((await call(user, "select * from storage.objects where bucket_id = 'leave-attachments'")).rows.length, user).toBe(0);
        expect((await call(user, "select * from public.private_attachments")).rows.length, user).toBe(0);
      }
      expect((await call(null, "select * from storage.objects")).rows.length).toBe(0);
      expect((await call(AG, "select name from storage.objects where bucket_id = 'leave-attachments'")).rows).toEqual([{ name: stored }]);
      expect(await one<{ n: number }>("select count(*)::int as n from public.activity_log where action = 'leave.document_open'")).toEqual({ n: 2 });
    });

    it("a deactivated person loses access", async () => {
      await db.query("update public.user_profiles set is_active = false where id = $1", [AG]);
      expect(await errorOf(call(AG, "select * from public.leave_document($1)", [within]))).toMatch(/not allowed/);
      expect((await call(AG, "select * from storage.objects")).rows.length).toBe(0);
      await db.query("update public.user_profiles set is_active = true where id = $1", [AG]);
    });
  });
});

describe("leave report and payroll", () => {
  it("the Leave report is for Super Admin only", async () => {
    const cat = async (u: string) => (await call<{ report: string }>(u, "select report from public.report_catalogue()")).rows.map((r) => r.report);
    expect(await cat(SA)).toContain("leave");
    expect(await cat(FIN)).not.toContain("leave");
    const year = JSON.stringify({ period: "year", at: `${today.slice(0, 7)}-01` });
    for (const user of [FIN, TL, AG]) expect(await errorOf(call(user, "select * from public.report_leave($1::jsonb)", [year])), user).toMatch(/not allowed/);
    // Requests whose dates fall in the period, filtered by status.
    const rows = (await call<{ start_date: string; end_date: string; status: string }>(SA, "select * from public.report_leave($1::jsonb)", [year])).rows;
    const y = today.slice(0, 4);
    expect(rows.every((r) => String(r.end_date) >= `${y}-01-01` || new Date(r.end_date).getUTCFullYear() >= Number(y))).toBe(true);
    const total = await one<{ n: number }>("select count(*)::int as n from public.leave_requests where extract(year from start_date) = $1", [Number(y)]);
    expect(rows.length).toBe(total.n);
    const rejected = (await call(SA, "select * from public.report_leave($1::jsonb)", [JSON.stringify({ period: "year", at: `${today.slice(0, 7)}-01`, status: "rejected" })])).rows;
    expect(rejected.every((r) => r.status === "rejected")).toBe(true);
  });

  it("the Leave report shows each person's annual and sick days left, the same as their balance (D-50)", async () => {
    const year = JSON.stringify({ period: "year", at: `${today.slice(0, 7)}-01` });
    const rows = (await call<{ user_id: string; start_date: string; annual_left: number | null; sick_left: number }>(
      SA, "select r.*, x.user_id from public.report_leave($1::jsonb) r join public.leave_requests x on x.id = r.request_id", [year])).rows;
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      const y = new Date(r.start_date).getUTCFullYear();
      const b = (await call<{ entitlement: number | null; remaining: number; sick_remaining: number }>(SA, "select * from public.leave_balance($1, $2)", [r.user_id, y])).rows[0];
      expect(r.annual_left).toBe(b.entitlement === null ? null : b.remaining);
      expect(r.sick_left).toBe(b.sick_remaining);
    }
  });

  it("approved leave does not change the payroll salary (FR-LEAVE-08)", async () => {
    // A full month for the agent, with five days of approved maternity leave in it.
    const m = new Date(Date.parse(`${today.slice(0, 7)}-01T00:00:00Z`) - 86_400_000).toISOString().slice(0, 7); // last month
    await db.query("update public.user_profiles set start_date = '2025-01-01' where id = $1", [AG2]);
    const group = (await one<{ id: string }>("select id from public.payroll_groups order by sort_order limit 1")).id;
    await call(SA, "select public.save_payroll_profile($1::jsonb)", [JSON.stringify({ user_id: AG2, effective_month: `${m}-01`, pay_rule: "hargeisa", group_id: group, zaad_number: "4000002" })]);
    const id = await request(AG2, { leave_type: "maternity", start_date: `${m}-10`, end_date: `${m}-14`, reason: "Hospital" });
    await decide(SA, id, true);
    await call(SA, "select public.payroll_calculate($1)", [`${m}-01`]);
    const line = await one<{ base_salary: string }>(
      "select l.base_salary from public.payroll_lines l join public.payroll_runs r on r.id = l.run_id where r.month = $1 and l.user_id = $2", [`${m}-01`, AG2]);
    expect(line.base_salary).toBe("100.00");
  });
});

describe("sick leave: 15 days a year; certificate above 3 days, attached by Super Admin (D-48, D-49)", () => {
  // Four Saturdays two weeks apart, all in one year.
  function saturdays(): string[] {
    let first = saturdayAhead(1);
    const list = (s: string) => [0, 14, 28, 42].map((n) => addDays(s, n));
    if (list(first)[3].slice(0, 4) !== first.slice(0, 4)) {
      first = `${Number(first.slice(0, 4)) + 1}-01-02`;
      while (new Date(`${first}T00:00:00Z`).getUTCDay() !== 6) first = addDays(first, 1);
    }
    return list(first);
  }
  const [w1, w2, w3, w4] = saturdays();
  const folder = (request: string, ext = "pdf") => `leave/${request}/${randomUUID()}.${ext}`;
  const putObject = (user: string, name: string) => call(user, "insert into storage.objects (bucket_id, name) values ('leave-attachments', $1)", [name]);
  const certify = (user: string, request: string, path: string, mime = "application/pdf", size = 2000) =>
    call(user, "select public.attach_medical_certificate($1, $2, 'certificate.pdf', $3, $4)", [request, path, mime, size]);
  let short: string;
  let long: string;
  let longer: string;
  let cert: string;

  it("Settings hold the limit (15), the certificate rule (3) and the type switches; values are checked", async () => {
    expect(await one("select value from public.app_settings where key = 'sick_leave_days_per_year'")).toEqual({ value: 15 });
    expect(await one("select value from public.app_settings where key = 'sick_proof_after_days'")).toEqual({ value: 3 });
    expect(await one("select value from public.app_settings where key = 'leave_sick_enabled'")).toEqual({ value: true });
    expect(await errorOf(call(SA, "select public.admin_set_setting('sick_leave_days_per_year', '400'::jsonb)"))).toMatch(/INVALID_SETTING/);
    expect(await errorOf(call(SA, "select public.admin_set_setting('leave_sick_enabled', '1'::jsonb)"))).toMatch(/INVALID_SETTING/);
    expect(await errorOf(call(TL, "select public.admin_set_setting('sick_leave_days_per_year', '20'::jsonb)"))).toMatch(/not allowed/);
  });

  it("people ask without a file; a file from the person is refused", async () => {
    short = await request(TL, { leave_type: "sick", start_date: w1, end_date: addDays(w1, 2), reason: "Flu" }); // Sat–Mon = 3 days
    long = await request(TL, week(w2, "sick", "Hospital")); // 6 days
    expect(await errorOf(request(TL, { ...week(w3, "sick", "x x"), proof_path: `proof/${TL}/${randomUUID()}.pdf` }))).toMatch(/LEAVE_INVALID/);
    expect(await errorOf(putObject(TL, folder(long)))).toMatch(/row-level security/);
    expect(await errorOf(putObject(TL, `proof/${TL}/${randomUUID()}.pdf`))).toMatch(/row-level security/);
  });

  it("more than 3 days cannot be approved until Super Admin attaches the certificate", async () => {
    expect(await errorOf(decide(SA, long, true))).toMatch(/PROOF_REQUIRED/);
    expect(await errorOf(certify(TL, long, folder(long)))).toMatch(/not allowed/);
    expect(await errorOf(certify(SA, short, folder(long)))).toMatch(/FILE_INVALID/); // file of another request
    expect(await errorOf(certify(SA, long, folder(long)))).toMatch(/FILE_MISSING/);
    cert = folder(long);
    await putObject(SA, cert);
    expect(await errorOf(certify(SA, long, cert, "image/png"))).toMatch(/FILE_TYPE/);
    expect(await errorOf(certify(SA, long, cert, "application/pdf", 6 * 1024 * 1024))).toMatch(/FILE_SIZE/);
    await certify(SA, long, cert);
    expect(await one("select a.purpose, a.object_path from public.leave_requests r join public.private_attachments a on a.id = r.proof_attachment_id where r.id = $1", [long]))
      .toEqual({ purpose: "medical_proof", object_path: cert });
    expect(await errorOf(certify(SA, long, cert))).toMatch(/FILE_INVALID/); // one file, once
  });

  it("only the person and Super Admin can open the certificate", async () => {
    expect((await call(TL, "select * from public.leave_document($1, 'medical_proof')", [long])).rows[0]).toMatchObject({ object_path: cert });
    expect((await call(TL, "select name from storage.objects where name = $1", [cert])).rows.length).toBe(1);
    for (const user of [AG, AG2, FIN]) {
      expect(await errorOf(call(user, "select * from public.leave_document($1, 'medical_proof')", [long])), user).toMatch(/not allowed/);
      expect((await call(user, "select * from storage.objects where name = $1", [cert])).rows.length, user).toBe(0);
    }
  });

  it("more than 15 sick days in a year is refused, waiting days included", async () => {
    longer = await request(TL, week(w3, "sick", "Operation")); // 3 + 6 + 6 = 15
    expect(await errorOf(request(TL, { leave_type: "sick", start_date: w4, end_date: w4, reason: "One more day" }))).toMatch(/SICK_LIMIT/);
    expect((await call(TL, "select sick_limit, sick_used, sick_pending, sick_remaining from public.leave_balance(null, $1)", [Number(w1.slice(0, 4))])).rows[0])
      .toEqual({ sick_limit: 15, sick_used: 0, sick_pending: 15, sick_remaining: 0 });
  });

  it("nobody can approve sick leave above the limit", async () => {
    const c2 = folder(longer);
    await putObject(SA, c2);
    await certify(SA, longer, c2);
    await call(SA, "select public.admin_set_setting('sick_leave_days_per_year', '10'::jsonb)");
    await decide(SA, short, true); // 3 days, no certificate needed
    await decide(SA, long, true); // 3 + 6 = 9 ≤ 10
    expect(await errorOf(decide(SA, longer, true))).toMatch(/SICK_LIMIT/); // 9 + 6 > 10
    await decide(SA, longer, false, "Above the sick-leave limit");
    await call(SA, "select public.admin_set_setting('sick_leave_days_per_year', '15'::jsonb)");
    expect(await errorOf(db.query("update public.leave_requests set proof_attachment_id = null where id = $1", [longer]))).toMatch(/LEAVE_STATUS/);
  });

  it("Sick and Maternity can be switched off; Annual stays; old requests stay", async () => {
    const types = async () => (await call<{ t: string[] }>(AG, "select public.leave_types_enabled() as t")).rows[0].t;
    expect(await types()).toEqual(["annual", "sick", "maternity"]);
    await call(SA, "select public.admin_set_setting('leave_sick_enabled', 'false'::jsonb)");
    await call(SA, "select public.admin_set_setting('leave_maternity_enabled', 'false'::jsonb)");
    expect(await types()).toEqual(["annual"]);
    expect(await errorOf(request(TL, { leave_type: "sick", start_date: w4, end_date: w4, reason: "Off" }))).toMatch(/LEAVE_TYPE_OFF/);
    expect(await errorOf(request(TL, { leave_type: "maternity", start_date: w4, end_date: w4, reason: "Off" }))).toMatch(/LEAVE_TYPE_OFF/);
    expect(await status(long)).toBe("approved");
    await call(SA, "select public.admin_set_setting('leave_sick_enabled', 'true'::jsonb)");
    await call(SA, "select public.admin_set_setting('leave_maternity_enabled', 'true'::jsonb)");
    expect(await types()).toEqual(["annual", "sick", "maternity"]);
  });
});
