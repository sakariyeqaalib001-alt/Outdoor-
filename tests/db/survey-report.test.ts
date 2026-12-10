import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/**
 * KoboToolbox Surveys report in Reports (owner request 10 Dec 2026, T-50): the same people as the survey pages
 * (reports.read + surveys.read); downloads also need reports.export + surveys.export. Made-up submissions only.
 */
let db: PGlite;

const SA = "f2000000-0000-4000-8000-000000000001"; // Super Admin
const FIN = "f2000000-0000-4000-8000-000000000002"; // Finance: reports, no survey permissions
const FU = "f2000000-0000-4000-8000-000000000003"; // Follow-up Team: survey submissions, no reports
const AUD = "f2000000-0000-4000-8000-000000000004"; // Auditor given surveys.read for this test, not surveys.export

type Row = Record<string, unknown>;
const call = <T extends Row = Row>(user: string | null, sql: string, params: unknown[] = []) =>
  as(db, user ? "authenticated" : "anon", user, () => db.query<T>(sql, params));
const J = (p: Row) => JSON.stringify(p);
const month = { period: "month" };

let kobo = 1;
async function add(project: string, opts: { test?: boolean; daysAgo?: number } = {}) {
  const run = randomUUID();
  return (await db.query<{ id: string }>(
    `insert into public.survey_submissions (project_key, kobo_id, submitted_at, data, form_version, first_run_id, last_run_id, is_test)
     values ($1, $2, now() - make_interval(days => $5), $3, 'v1', $4, $4, $6) returning id`,
    [project, kobo, { _id: kobo++ }, run, opts.daysAgo ?? 0, opts.test ?? false])).rows[0].id;
}

beforeAll(async () => {
  db = await createTestDatabase();
  for (const [user, role] of [[SA, "super_admin"], [FIN, "finance"], [FU, "follow_up"], [AUD, "auditor"]] as const) {
    await createUser(db, { id: user, type: "permanent", otpVerified: true, fullName: `Test ${role}` });
    await db.query("insert into public.user_roles (user_id, role_key) values ($1, $2)", [user, role]);
  }
  await db.query("insert into public.role_permissions (role_key, permission_key, scope) values ('auditor', 'surveys.read', 'all')");
  const branch = (await db.query<{ id: string }>(
    "insert into public.branches (city_id, name) select id, 'Test Branch H' from public.cities where name = 'Hargeisa' returning id")).rows[0].id;
  const checked = await add("hargeisa");
  await add("hargeisa");
  await add("hargeisa", { test: true }); // test entries are never counted
  await add("hargeisa", { daysAgo: 400 }); // outside this month
  await add("burco");
  for (const [field, value] of [["crm_status", "verified_active"], ["index_number", "12345678"], ["branch", branch]]) {
    await call(SA, "select public.survey_verify($1, $2, $3)", [checked, field, value]);
  }
}, 60_000);

describe("who sees the KoboToolbox Surveys report", () => {
  it("Super Admin sees it in the catalogue and may download it", async () => {
    const rows = (await call<{ report: string; can_export: boolean }>(SA, "select * from public.report_catalogue()")).rows;
    expect(rows.find((r) => r.report === "surveys")).toEqual({ report: "surveys", can_export: true });
  });

  it("people without surveys.read (Finance) or without reports.read (Follow-up Team) do not", async () => {
    expect((await call<{ report: string }>(FIN, "select * from public.report_catalogue()")).rows.map((r) => r.report)).not.toContain("surveys");
    expect((await call<{ report: string }>(FU, "select * from public.report_catalogue()")).rows.map((r) => r.report)).not.toContain("surveys");
    for (const user of [FIN, FU, null]) {
      expect(await errorOf(call(user, "select * from public.report_survey_checks($1)", [J(month)]))).toMatch(/not allowed|permission denied/);
      expect(await errorOf(call(user, "select * from public.report_survey_period($1)", [J(month)]))).toMatch(/not allowed|permission denied/);
    }
  });

  it("surveys.read without surveys.export: sees the report but cannot download it", async () => {
    const rows = (await call<{ report: string; can_export: boolean }>(AUD, "select * from public.report_catalogue()")).rows;
    expect(rows.find((r) => r.report === "surveys")).toEqual({ report: "surveys", can_export: false });
    expect(await errorOf(call(AUD, "select public.log_export('surveys', 'csv', '{}'::jsonb, 1)"))).toMatch(/not allowed/);
  });

  it("downloads by Super Admin are recorded in the export log; other reports' export rule is unchanged", async () => {
    await call(SA, "select public.log_export('surveys', 'xlsx', $1::jsonb, 3)", [J({ period: "month", survey: "hargeisa" })]);
    const log = (await db.query<{ report: string; row_count: number }>("select report, row_count from public.export_log where report = 'surveys'")).rows;
    expect(log).toEqual([{ report: "surveys", row_count: 3 }]);
    await call(AUD, "select public.log_export('audit', 'csv', '{}'::jsonb, 0)");
  });
});

describe("the figures", () => {
  it("counts this month's submissions per survey with the CRM checks; test entries and other months left out", async () => {
    const rows = (await call<Row>(SA, "select * from public.report_survey_checks($1)", [J(month)])).rows;
    expect(rows.map((r) => r.project_key)).toEqual(["hargeisa", "hargeisa_sme", "burco", "borama", "berbera"]);
    const n = (key: string) => Object.fromEntries(Object.entries(rows.find((r) => r.project_key === key)!).map(([k, v]) => [k, k === "project_key" ? v : Number(v)]));
    expect(n("hargeisa")).toEqual({
      project_key: "hargeisa", submissions: 2, verified_active: 1, verified_expired: 0, not_found: 0, pending: 1, with_index: 1, with_branch: 1,
    });
    expect(n("burco")).toMatchObject({ submissions: 1, pending: 1, with_index: 0 });
    expect(n("borama")).toMatchObject({ submissions: 0, pending: 0 });
  });

  it("the period is the report's period; a future month is refused", async () => {
    const r = (await call<{ from_date: string; to_date: string }>(SA, "select from_date::text, to_date::text from public.report_survey_period($1)", [J(month)])).rows[0];
    expect(r.from_date.endsWith("-01")).toBe(true);
    expect(r.to_date >= r.from_date).toBe(true);
    expect(await errorOf(call(SA, "select * from public.report_survey_period($1)", [J({ period: "month", at: "2099-01-01" })]))).toMatch(/PERIOD_INVALID/);
  });
});
