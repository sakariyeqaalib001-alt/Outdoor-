import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/**
 * Phase 18b — survey dashboards, lists, quality warnings, test marks and exports (D-51, D-52, T-36).
 * Made-up submissions only.
 */
let db: PGlite;

const SA = "f0000000-0000-4000-8000-000000000001";
const AG = "f0000000-0000-4000-8000-000000000002";
const FIN = "f0000000-0000-4000-8000-000000000003";

type Row = Record<string, unknown>;
const call = <T extends Row = Row>(user: string | null, sql: string, params: unknown[] = []) =>
  as(db, user ? "authenticated" : "anon", user, () => db.query<T>(sql, params));

const D = "g/District", PHONE = "g/Contact_Number", OFFER = "g2/Offer", PROVIDER = "isp/Provider";
const iso = (d: Date) => d.toISOString().slice(0, 10);
const today = iso(new Date(Date.now() + 3 * 3_600_000));
const daysAgo = (n: number) => iso(new Date(Date.parse(`${today}T09:00:00Z`) - n * 86_400_000));

let kobo = 1;
async function add(project: string, data: Row, opts: { day?: string; test?: boolean; deleted?: boolean; version?: string } = {}) {
  const id = kobo++;
  const run = randomUUID();
  await db.query(
    `insert into public.survey_submissions (project_key, kobo_id, submitted_at, data, form_version, is_test, deleted_in_kobo, first_run_id, last_run_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $8)`,
    [project, id, `${opts.day ?? today}T07:00:00Z`, { _id: id, ...data }, opts.version ?? "vNew", opts.test ?? false, opts.deleted ?? false, run]);
  return id;
}

beforeAll(async () => {
  db = await createTestDatabase();
  for (const [user, role] of [[SA, "super_admin"], [AG, "agent"], [FIN, "finance"]] as const) {
    await createUser(db, { id: user, type: role === "agent" ? "temporary" : "permanent", otpVerified: true });
    await db.query("insert into public.user_roles (user_id, role_key) values ($1, $2)", [user, role]);
  }
  await add("hargeisa", { [D]: "koodbuur", [PHONE]: 634123456, [OFFER]: "yes", [PROVIDER]: "telesom", _geolocation: [9.56, 44.06] });
  await add("hargeisa", { [D]: "koodbuur", [PHONE]: "0634123456", [OFFER]: "think", [PROVIDER]: "sogasho", _geolocation: [null, null] });
  await add("hargeisa", { [D]: "26_june", [PHONE]: 12345, [OFFER]: "no", Name: "Hodan Test" }, { day: daysAgo(10), version: "vOld" });
  await add("hargeisa", { [D]: "26_june", [PHONE]: 637000000, [OFFER]: "yes" }, { test: true });
  await add("hargeisa", { [D]: "26_june", [PHONE]: 637000001, [OFFER]: "yes" }, { deleted: true });
  await add("burco", { [D]: "lixle", [OFFER]: "yes" });
}, 60_000);

describe("counts and trends", () => {
  it("count answers per path, leaving out test and deleted entries", async () => {
    const rows = (await call<{ path: string; value: string; n: number }>(SA, "select path, value, n::int from public.survey_counts('hargeisa', null, null, $1) order by path, value", [[D, OFFER]])).rows;
    expect(rows).toEqual([
      { path: D, value: "26_june", n: 1 }, { path: D, value: "koodbuur", n: 2 },
      { path: OFFER, value: "no", n: 1 }, { path: OFFER, value: "think", n: 1 }, { path: OFFER, value: "yes", n: 1 },
    ]);
    const recent = (await call<{ n: number }>(SA, "select sum(n)::int as n from public.survey_counts('hargeisa', $1, null, $2)", [daysAgo(3), [D]])).rows[0].n;
    expect(recent).toBe(2);
  });

  it("totals per survey, and trends per day for one survey or all", async () => {
    const totals = (await call<{ project_key: string; total: number; today: number }>(SA, "select project_key, total::int, today::int from public.survey_totals()")).rows;
    expect(totals.find((r) => r.project_key === "hargeisa")).toEqual({ project_key: "hargeisa", total: 3, today: 2 });
    expect(totals.find((r) => r.project_key === "borama")).toEqual({ project_key: "borama", total: 0, today: 0 });
    const trend = (await call<{ project_key: string; bucket: Date; n: number }>(SA, "select project_key, bucket, n::int from public.survey_trend(null, null, null, 'day')")).rows;
    expect(trend.filter((r) => r.project_key === "hargeisa").map((r) => r.n).sort()).toEqual([1, 2]);
    expect(trend.some((r) => r.project_key === "burco")).toBe(true);
    expect(await errorOf(call(SA, "select * from public.survey_trend(null, null, null, 'year')"))).toMatch(/SURVEY_INVALID/);
  });

  it("data-quality warnings: wrong phone, same phone twice, no GPS, old form version", async () => {
    const q = (await call<Row>(SA, "select bad_phone::int, dup_phone::int, no_gps::int, old_version::int, tests::int, deleted::int from public.survey_quality('hargeisa', $1, true, 'vNew')", [PHONE])).rows[0];
    expect(q).toEqual({ bad_phone: 1, dup_phone: 2, no_gps: 2, old_version: 1, tests: 1, deleted: 1 });
  });
});

describe("lists", () => {
  const list = (p: Row, user = SA) =>
    call<{ kobo_id: number; total: number }>(user, "select kobo_id::int, total::int from public.survey_list('hargeisa', $1)", [JSON.stringify(p)]).then((r) => r.rows);

  it("filter by answer, either-or, dates, search (phone with or without 0), test and deleted entries", async () => {
    expect((await list({})).length).toBe(3);
    expect((await list({ include_test: true, include_deleted: true })).length).toBe(5);
    expect((await list({ filters: [{ path: OFFER, values: ["yes", "think"] }] })).length).toBe(2);
    expect((await list({ filters: [{ path: PROVIDER, values: ["sogasho"], not: true }] })).length).toBe(2); // missing counts as not SOGASHO
    expect((await list({ either: [{ path: OFFER, values: ["no"] }, { path: PROVIDER, values: ["sogasho"] }] })).length).toBe(2);
    expect((await list({ from: today })).length).toBe(2);
    expect((await list({ search: "hodan" })).length).toBe(1);
    expect((await list({ search: "0634123456" })).length).toBe(2);
    expect((await list({ search: "100%_" })).length).toBe(0);
    expect((await list({ quality: "bad_phone", phone_path: PHONE })).length).toBe(1);
    expect((await list({ quality: "dup_phone", phone_path: PHONE })).length).toBe(2);
    expect((await list({ quality: "no_gps" })).length).toBe(2);
    expect((await list({ quality: "old_version", latest_version: "vNew" })).length).toBe(1);
    const page = await list({ limit: 2, offset: 0 });
    expect(page.map((r) => r.total)).toEqual([3, 3]);
  });

  it("map points only where GPS was recorded", async () => {
    const pts = (await call<{ lat: number; lng: number }>(SA, "select lat, lng from public.survey_points('hargeisa', null, null)")).rows;
    expect(pts).toEqual([{ lat: 9.56, lng: 44.06 }]);
  });

  it("Super Admin marks a test entry: left out of counts, logged, and can be undone", async () => {
    const id = (await db.query<{ id: string }>("select id from public.survey_submissions where project_key = 'burco'")).rows[0].id;
    expect(await errorOf(call(AG, "select public.survey_mark_test($1, true)", [id]))).toMatch(/not allowed/);
    await call(SA, "select public.survey_mark_test($1, true)", [id]);
    const total = async () => (await call<{ total: number }>(SA, "select total::int from public.survey_totals() where project_key = 'burco'")).rows[0].total;
    expect(await total()).toBe(0);
    expect((await db.query<{ is_test: boolean; test_marked_by: string }>("select is_test, test_marked_by from public.survey_submissions where id = $1", [id])).rows[0])
      .toEqual({ is_test: true, test_marked_by: SA });
    await call(SA, "select public.survey_mark_test($1, false)", [id]);
    expect(await total()).toBe(1);
    expect((await db.query<{ n: number }>("select count(*)::int as n from public.activity_log where action like 'survey.test_%'")).rows[0].n).toBe(2);
  });
});

describe("exports and access", () => {
  it("exports are logged; only surveys.export may export", async () => {
    await call(SA, "select public.survey_log_export('hargeisa', 'leads', 'xlsx', $1, 2)", [JSON.stringify({ list: "offer" })]);
    const log = (await db.query<{ report: string; filters: Row; row_count: number }>("select report, filters, row_count from public.export_log where report like 'survey_%'")).rows;
    expect(log).toEqual([{ report: "survey_leads", filters: { survey: "hargeisa", list: "offer" }, row_count: 2 }]);
    expect(await errorOf(call(FIN, "select public.survey_log_export('hargeisa', 'leads', 'csv', '{}', 1)"))).toMatch(/not allowed/);
    expect(await errorOf(call(SA, "select public.survey_log_export('nowhere', 'leads', 'csv', '{}', 1)"))).toMatch(/EXPORT_INVALID/);
  });

  it("nobody but Super Admin sees counts, lists or points", async () => {
    for (const user of [AG, FIN]) {
      expect(await errorOf(call(user, "select * from public.survey_totals()")), user).toMatch(/not allowed/);
      expect(await errorOf(call(user, "select * from public.survey_trend('hargeisa', null, null, 'day')")), user).toMatch(/not allowed/);
      expect(await errorOf(call(user, "select * from public.survey_counts('hargeisa', null, null, '{x}')")), user).toMatch(/not allowed/);
      expect(await errorOf(call(user, "select * from public.survey_quality('hargeisa', null, true, null)")), user).toMatch(/not allowed/);
      expect(await errorOf(call(user, "select * from public.survey_list('hargeisa', '{}')")), user).toMatch(/not allowed/);
      expect(await errorOf(call(user, "select * from public.survey_points('hargeisa', null, null)")), user).toMatch(/not allowed/);
    }
    expect(await errorOf(call(null, "select * from public.survey_list('hargeisa', '{}')"))).toMatch(/permission denied/);
    expect(await errorOf(call(SA, "select app.survey_match(s, '{}') from public.survey_submissions s limit 1"))).toMatch(/permission denied/);
  });

  it("KPI pairs: each submission counted once per answer pair; test and deleted left out; only surveys.read (D-53)", async () => {
    type P = { a: string; b: string; n: number };
    const pairs = (user: string | null, a: string[], b: string[], from: string | null = null) =>
      call<P>(user, "select a, b, n::int from public.survey_pairs('hargeisa', $3, null, $1, $2) order by a, b", [a, b, from]);
    expect((await pairs(SA, ["old/Provider", PROVIDER], [OFFER])).rows).toEqual([
      { a: "", b: "no", n: 1 }, { a: "sogasho", b: "think", n: 1 }, { a: "telesom", b: "yes", n: 1 },
    ]);
    expect((await pairs(SA, [PROVIDER], [OFFER], daysAgo(3))).rows.reduce((s, r) => s + r.n, 0)).toBe(2);
    expect((await pairs(SA, [PROVIDER], [])).rows).toEqual([{ a: "", b: "", n: 1 }, { a: "sogasho", b: "", n: 1 }, { a: "telesom", b: "", n: 1 }]);
    for (const user of [AG, FIN]) expect(await errorOf(pairs(user, [PROVIDER], [OFFER])), user).toMatch(/not allowed/);
    expect(await errorOf(pairs(null, [PROVIDER], [OFFER]))).toMatch(/permission denied/);
  });

  it("phone numbers get their leading 0 back; anything else is not a phone", async () => {
    const p = async (v: string) => (await db.query<{ p: string | null }>("select app.survey_phone($1) as p", [v])).rows[0].p;
    expect(await p("634123456")).toBe("0634123456");
    expect(await p("063-412 3456")).toBe("0634123456");
    expect(await p("+252634123456")).toBe("0634123456");
    expect(await p("12345")).toBeNull();
  });
});
