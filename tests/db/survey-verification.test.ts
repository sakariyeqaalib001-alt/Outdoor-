import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/**
 * Phase 18c — CRM verification columns on survey submissions (D-54, T-37). Made-up submissions only.
 * (That the Kobo sync is never affected is tested with the real sync engine in kobo.test.ts.)
 */
let db: PGlite;

const SA = "f1000000-0000-4000-8000-000000000001";
const FU = "f1000000-0000-4000-8000-000000000002";
const AG = "f1000000-0000-4000-8000-000000000003";
const FIN = "f1000000-0000-4000-8000-000000000004";

type Row = Record<string, unknown>;
const call = <T extends Row = Row>(user: string | null, sql: string, params: unknown[] = []) =>
  as(db, user ? "authenticated" : "anon", user, () => db.query<T>(sql, params));
const verify = (user: string | null, id: string, field: string, value: string | null) =>
  call<{ r: { changed: boolean; other_submissions: number; customer: boolean } }>(user, "select public.survey_verify($1, $2, $3) as r", [id, field, value]);

let kobo = 1;
async function add(project: string) {
  const run = randomUUID();
  return (await db.query<{ id: string }>(
    `insert into public.survey_submissions (project_key, kobo_id, submitted_at, data, form_version, first_run_id, last_run_id)
     values ($1, $2, now(), $3, 'v1', $4, $4) returning id`, [project, kobo, { _id: kobo++ }, run])).rows[0].id;
}

let s1: string, s2: string, s3: string, hBranch: string, bBranch: string, oldBranch: string;

beforeAll(async () => {
  db = await createTestDatabase();
  for (const [user, role, name] of [[SA, "super_admin", "Sara Admin"], [FU, "follow_up", "Fu Caller"], [AG, "agent", "Agent"], [FIN, "finance", "Finance"]] as const) {
    await createUser(db, { id: user, type: role === "agent" ? "temporary" : "permanent", otpVerified: true, fullName: name });
    await db.query("insert into public.user_roles (user_id, role_key) values ($1, $2)", [user, role]);
  }
  const branch = async (city: string, name: string, active = true) => (await db.query<{ id: string }>(
    "insert into public.branches (city_id, name, is_active) select id, $2, $3 from public.cities where name = $1 returning id", [city, name, active])).rows[0].id;
  hBranch = await branch("Hargeisa", "Test Branch H");
  bBranch = await branch("Burco", "Test Branch B");
  oldBranch = await branch("Hargeisa", "Closed Branch H", false);
  s1 = await add("hargeisa");
  s2 = await add("hargeisa");
  s3 = await add("burco");
}, 60_000);

describe("recording the four values", () => {
  it("Follow-up Team records CRM status, history, Index Number and branch; who and when are kept per value", async () => {
    expect((await verify(FU, s1, "crm_status", "verified_active")).rows[0].r.changed).toBe(true);
    await verify(FU, s1, "former_history", "former");
    await verify(FU, s1, "index_number", "12345678");
    await verify(SA, s1, "branch", hBranch);
    const v = (await call<Row>(FU, "select * from public.survey_verification_list('hargeisa', $1)", [[s1, s2]])).rows;
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({
      submission_id: s1, crm_status: "verified_active", crm_status_by: "Fu Caller", former_history: "former", former_by: "Fu Caller",
      index_number: "12345678", index_by: "Fu Caller", branch_id: hBranch, branch_name: "Test Branch H", branch_by: "Sara Admin",
    });
    expect(v[0].crm_status_at).toBeTruthy();
  });

  it("saving the same value again changes nothing; an empty value goes back to Pending / Unassigned", async () => {
    const before = (await db.query<{ at: string }>("select crm_status_at::text as at from public.survey_verifications where submission_id = $1", [s1])).rows[0].at;
    expect((await verify(FU, s1, "crm_status", "verified_active")).rows[0].r.changed).toBe(false);
    expect((await db.query<{ at: string }>("select crm_status_at::text as at from public.survey_verifications where submission_id = $1", [s1])).rows[0].at).toBe(before);
    await verify(FU, s1, "branch", "");
    expect((await db.query<{ b: string | null }>("select branch_id as b from public.survey_verifications where submission_id = $1", [s1])).rows[0].b).toBeNull();
    await verify(FU, s1, "branch", hBranch);
  });

  it("refuses wrong values: unknown status, Index not 8 digits, a branch of another city or a closed branch", async () => {
    expect(await errorOf(verify(FU, s2, "crm_status", "active"))).toMatch(/VERIFY_INVALID/);
    expect(await errorOf(verify(FU, s2, "former_history", "maybe"))).toMatch(/VERIFY_INVALID/);
    expect(await errorOf(verify(FU, s2, "index_number", "1234567"))).toMatch(/VERIFY_INDEX/);
    expect(await errorOf(verify(FU, s2, "index_number", "12345678x"))).toMatch(/VERIFY_INDEX/);
    expect(await errorOf(verify(FU, s2, "branch", bBranch))).toMatch(/VERIFY_BRANCH/);
    expect(await errorOf(verify(FU, s2, "branch", oldBranch))).toMatch(/VERIFY_BRANCH/);
    expect(await errorOf(verify(FU, s2, "notes", "x"))).toMatch(/VERIFY_INVALID/);
    expect(await errorOf(verify(FU, randomUUID(), "crm_status", "not_found"))).toMatch(/VERIFY_NOT_FOUND/);
    expect((await verify(FU, s3, "branch", bBranch)).rows[0].r.changed).toBe(true);
  });

  it("an Index Number already used is saved with a warning (other submissions, customers in this system)", async () => {
    const r = (await verify(FU, s2, "index_number", "12345678")).rows[0].r;
    expect(r).toMatchObject({ changed: true, other_submissions: 1, customer: false });
    const customer = (await db.query<{ id: string }>(
      "insert into public.customers (full_name, city_id, created_by) select 'Test Customer', id, $1 from public.cities where name = 'Hargeisa' returning id", [SA])).rows[0].id;
    await db.query("insert into public.customer_identifiers (customer_id, kind, value) values ($1, 'index', '87654321')", [customer]);
    expect((await verify(FU, s3, "index_number", "87654321")).rows[0].r).toMatchObject({ other_submissions: 0, customer: true });
  });

  it("branch choices are the survey city's active branches", async () => {
    const names = (await call<{ name: string }>(FU, "select name from public.survey_branches('hargeisa')")).rows.map((r) => r.name);
    expect(names).toContain("Test Branch H");
    expect(names).not.toContain("Test Branch B");
    expect(names).not.toContain("Closed Branch H");
  });

  it("every change is in the activity log and the before/after change log; Kobo answers are untouched", async () => {
    const acts = (await db.query<{ n: number }>("select count(*)::int as n from public.activity_log where action = 'survey.verification_changed' and entity_id = $1", [s1])).rows[0].n;
    expect(acts).toBeGreaterThanOrEqual(5);
    const logged = (await db.query<{ n: number }>("select count(*)::int as n from public.change_log where table_name = 'survey_verifications'")).rows[0].n;
    expect(logged).toBeGreaterThan(0);
    expect((await db.query<{ d: Row; edits: number }>("select data as d, edits from public.survey_submissions where id = $1", [s1])).rows[0]).toEqual({ d: { _id: 1 }, edits: 0 });
  });
});

describe("access (D-54)", () => {
  it("only Super Admin and Follow-up Team record values; agents, Finance and anon are refused", async () => {
    for (const user of [AG, FIN]) {
      expect(await errorOf(verify(user, s2, "crm_status", "not_found")), user).toMatch(/not allowed/);
      expect(await errorOf(call(user, "select * from public.survey_verification_list('hargeisa', $1)", [[s1]])), user).toMatch(/not allowed/);
      expect(await errorOf(call(user, "select * from public.survey_branches('hargeisa')")), user).toMatch(/not allowed/);
      expect((await call<{ n: number }>(user, "select count(*)::int as n from public.survey_verifications")).rows[0].n, user).toBe(0);
    }
    expect(await errorOf(verify(null, s2, "crm_status", "not_found"))).toMatch(/permission denied/);
    expect(await errorOf(call(null, "select count(*) from public.survey_verifications"))).toMatch(/permission denied/);
  });

  it("nobody writes the table directly — only through survey_verify", async () => {
    for (const user of [SA, FU]) {
      expect(await errorOf(call(user, "update public.survey_verifications set crm_status = 'not_found'")), user).toMatch(/permission denied/);
      expect(await errorOf(call(user, "insert into public.survey_verifications (submission_id, project_key) values ($1, 'hargeisa')", [s2])), user).toMatch(/permission denied/);
      expect(await errorOf(call(user, "delete from public.survey_verifications")), user).toMatch(/permission denied/);
    }
  });

  it("Follow-up Team sees submissions and form designs, but not dashboards, sync or exports", async () => {
    expect((await call<{ n: number }>(FU, "select count(*)::int as n from public.survey_submissions")).rows[0].n).toBe(3);
    expect((await call(FU, "select count(*) from public.survey_form_versions")).rows).toHaveLength(1);
    expect(await errorOf(call(FU, "select * from public.survey_totals()"))).toMatch(/not allowed/);
    expect(await errorOf(call(FU, "select * from public.survey_overview()"))).toMatch(/not allowed/);
    expect(await errorOf(call(FU, "select public.survey_log_export('hargeisa', 'submissions', 'csv', '{}', 1)"))).toMatch(/not allowed/);
    expect(await errorOf(call(FU, "select public.survey_mark_test($1, true)", [s1]))).toMatch(/not allowed/);
    expect(await errorOf(call(FU, "select public.survey_set_enabled('hargeisa', false)"))).toMatch(/not allowed/);
  });
});
