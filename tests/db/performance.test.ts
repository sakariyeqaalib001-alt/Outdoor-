import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/**
 * Phase 19 — performance and recognition (FR-PERF-01…04, SDD §14.4, D-19; owner decisions D-56, D-57; UAT-27, UAT-39).
 * Made-up sales are inserted directly (triggers off) in past months; months are frozen with app.freeze_rankings, the
 * step payroll_finalize runs.
 */
let db: PGlite;

const SA = "f3000000-0000-4000-8000-000000000001"; // Super Admin
const TL = "f3000000-0000-4000-8000-000000000002"; // Team Leader who also sells (left out, D-57)
const A = "f3000000-0000-4000-8000-000000000003"; // agent, Team A
const B = "f3000000-0000-4000-8000-000000000004"; // agent, Team A
const C = "f3000000-0000-4000-8000-000000000005"; // agent, no team
const D = "f3000000-0000-4000-8000-000000000006"; // agent, no team
const E = "f3000000-0000-4000-8000-000000000007"; // agent with a Confirmed Issue case in February
const FIN = "f3000000-0000-4000-8000-000000000008"; // Finance: no performance.read

const ids: Record<string, string> = {};
type Row = Record<string, unknown>;
const call = <T extends Row = Row>(user: string | null, sql: string, params: unknown[] = []) =>
  as(db, user ? "authenticated" : "anon", user, () => db.query<T>(sql, params));

let phoneSeq = 7000000;
let indexSeq = 70000000;
/** n approved FTTA sales for an agent, submitted on day 10 of the month and approved at the given time that day. */
async function sales(agent: string, month: string, n: number, o: { amount?: number; at?: string; product?: string } = {}) {
  const product = o.product ?? "FTTA";
  for (let i = 0; i < n; i++) {
    const customer = (await db.query<{ id: string }>(
      "insert into public.customers (full_name, city_id, created_by) values ('Test Customer', $1, $2) returning id", [ids.hargeisa, agent])).rows[0].id;
    await db.query("insert into public.customer_identifiers (customer_id, kind, value, is_current) values ($1, 'phone', $2, true), ($1, 'index', $3, true)",
      [customer, `+25263${phoneSeq++}`, String(indexSeq++)]);
    await db.query(
      `insert into public.sales (client_request_id, customer_id, customer_name, agent_id, team_id, customer_type, product_id, plan_id,
         plan_price_id, unit_price, installation_fee, months_paid, free_month, amount_collected, city_id, district_id, area_text, branch_id, status,
         submitted_at, approved_at, approved_by)
       values ($1, $2, 'Test Customer', $3, $4, 'new', $5, $6, $7, $8, 0, 1, false, $8, $9, $10, 'Market', $11, 'approved',
         $12::timestamptz, $13::timestamptz, $14)`,
      [randomUUID(), customer, agent, agent === A || agent === B ? ids.teamA : null, ids[product], ids[`plan_${product}`], ids[`price_${product}`],
        o.amount ?? 25, ids.hargeisa, ids.district, ids.hq, `${month}-10 09:00+03`, `${month}-10 ${o.at ?? "10:00"}+03`, SA]);
  }
}

async function freeze(month: string) {
  const run = (await db.query<{ id: string }>(
    "insert into public.payroll_runs (month, status, finalized_at) values ($1::date, 'finalized', now()) returning id", [`${month}-01`])).rows[0].id;
  await db.query("select app.freeze_rankings($1, $2::date)", [run, `${month}-01`]);
}

const ranking = async (month: string) =>
  (await db.query<{ agent_id: string; rank: number; eligible_units: number; streak_months: number; title: string | null }>(
    "select agent_id, rank, eligible_units, streak_months, title from public.monthly_rankings where month = $1::date order by rank", [`${month}-01`])).rows;

beforeAll(async () => {
  db = await createTestDatabase();
  const id = async (sql: string, p: unknown[] = []) => (await db.query<{ id: string }>(sql, p)).rows[0].id;
  ids.hargeisa = await id("select id from public.cities where name = 'Hargeisa'");
  ids.hq = await id("select id from public.branches where name = 'HQ' and city_id = $1", [ids.hargeisa]);
  ids.district = await id("insert into public.districts (city_id, name) values ($1, 'Test District') returning id", [ids.hargeisa]);
  for (const code of ["FTTA", "FTTH"]) {
    ids[code] = await id("select id from public.products where code = $1", [code]);
    const r = (await db.query<{ plan: string; price: string }>(
      "select pl.id as plan, pp.id as price from public.plans pl join public.plan_prices pp on pp.plan_id = pl.id where pl.product_id = $1 limit 1", [ids[code]])).rows[0];
    ids[`plan_${code}`] = r.plan;
    ids[`price_${code}`] = r.price;
  }
  for (const [user, role] of [[SA, "super_admin"], [TL, "team_leader"], [A, "agent"], [B, "agent"], [C, "agent"], [D, "agent"], [E, "agent"], [FIN, "finance"]] as const) {
    await createUser(db, { id: user, type: role === "agent" ? "temporary" : "permanent", otpVerified: true, fullName: `Person ${user.slice(-2)}` });
    await db.query("insert into public.user_roles (user_id, role_key) values ($1, $2)", [user, role]);
    await db.query("update public.user_profiles set city_id = $2 where id = $1", [user, ids.hargeisa]);
  }
  await db.query("insert into public.user_roles (user_id, role_key) values ($1, 'agent')", [TL]); // a Team Leader who is also an agent
  ids.teamA = await id("insert into public.teams (name, city_id, team_leader_id) values ('Team A', $1, $2) returning id", [ids.hargeisa, TL]);
  await db.query("insert into public.team_members (user_id, team_id) values ($1, $3), ($2, $3)", [A, B, ids.teamA]);

  await db.exec("set session_replication_role = replica");
  // Streak fixture (UAT-39): A is #1 from January to May, B is #1 in June.
  for (const m of ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05"]) {
    await sales(A, m, 3);
    await sales(B, m, 2, { product: "FTTH" });
  }
  await sales(A, "2026-06", 2);
  await sales(B, "2026-06", 3);
  await sales(TL, "2026-01", 5); // more than A, but Team Leaders are not ranked
  await sales(E, "2026-02", 6); // more than A, but E has a Confirmed Issue case opened in February
  const kase = await id(
    "insert into public.audit_cases (title, status, outcome, opened_at) values ('Test case', 'confirmed_issue', 'confirmed_issue', '2026-02-15 12:00+03') returning id");
  await db.query("insert into public.audit_case_links (case_id, entity_type, entity_id) values ($1, 'user_profiles', $2)", [kase, E]);
  // Ties: July — same units, C has more revenue. August — same units and revenue, D's last unit approved earlier.
  await sales(C, "2026-07", 2, { amount: 30 });
  await sales(D, "2026-07", 2, { amount: 20 });
  await sales(C, "2026-08", 2, { at: "15:00" });
  await sales(D, "2026-08", 2, { at: "11:00" });
  await db.exec("set session_replication_role = origin");

  for (const m of ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08"]) await freeze(m);
}, 120_000);

describe("titles from the frozen ranking (D-19, UAT-39)", () => {
  it("#1 for 1, 2, 3, 4, 5 months then not #1: Best Agent, Best Agent, Hall of Fame, Champion, Champion, reset", async () => {
    const months = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06"];
    const a = await Promise.all(months.map(async (m) => (await ranking(m)).find((r) => r.agent_id === A)!));
    expect(a.map((r) => r.rank)).toEqual([1, 1, 1, 1, 1, 2]);
    expect(a.map((r) => r.streak_months)).toEqual([1, 2, 3, 4, 5, 0]);
    expect(a.map((r) => r.title)).toEqual(["best_agent", "best_agent", "hall_of_fame", "champion", "champion", null]);
    const june = await ranking("2026-06");
    expect(june[0]).toMatchObject({ agent_id: B, rank: 1, streak_months: 1, title: "best_agent" });
  });

  it("Team Leaders are not ranked (D-57) and an agent with a Confirmed Issue case that month is left out (FR-PERF-03)", async () => {
    expect((await ranking("2026-01")).map((r) => r.agent_id)).toEqual([A, B]);
    expect((await ranking("2026-02")).map((r) => r.agent_id)).toEqual([A, B]);
  });

  it("ties: higher revenue first, then the earlier approval of the last counted unit; one agent per place", async () => {
    expect((await ranking("2026-07")).map((r) => [r.agent_id, r.rank])).toEqual([[C, 1], [D, 2]]);
    expect((await ranking("2026-08")).map((r) => [r.agent_id, r.rank])).toEqual([[D, 1], [C, 2]]);
  });

  it("frozen rows never change", async () => {
    expect(await errorOf(db.query("update public.monthly_rankings set rank = 9 where agent_id = $1", [A]))).toMatch(/append-only|not allowed|change/i);
  });
});

describe("who sees what (D-56)", () => {
  const board = (user: string | null, month: string) =>
    call<{ agent_id: string; rank: number; title: string | null; frozen: boolean }>(user, "select * from public.performance_leaderboard($1::date)", [`${month}-01`]);

  it("Super Admin sees everyone; an agent only themselves; a Team Leader their team", async () => {
    expect((await board(SA, "2026-01")).rows.map((r) => r.agent_id)).toEqual([A, B]);
    expect((await board(B, "2026-01")).rows.map((r) => [r.agent_id, r.rank])).toEqual([[B, 2]]);
    expect((await board(TL, "2026-07")).rows).toEqual([]); // C and D are not in Team A
    expect((await board(TL, "2026-01")).rows.map((r) => r.agent_id)).toEqual([A, B]);
  });

  it("the frozen month shows the stored ranking and titles", async () => {
    const r = (await board(SA, "2026-03")).rows[0];
    expect(r).toMatchObject({ agent_id: A, rank: 1, title: "hall_of_fame", frozen: true });
  });

  it("people without performance.read, anon, and future months are refused", async () => {
    expect(await errorOf(board(FIN, "2026-01"))).toMatch(/not allowed/);
    expect(await errorOf(board(null, "2026-01"))).toMatch(/permission denied/);
    expect(await errorOf(board(SA, "2099-01"))).toMatch(/PERIOD_INVALID/);
  });

  it("the frozen ranking table itself is read within the scope (an agent sees only their own rows)", async () => {
    const mine = (await call<{ agent_id: string }>(B, "select agent_id from public.monthly_rankings")).rows;
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((r) => r.agent_id === B)).toBe(true);
    expect((await call<{ n: number }>(SA, "select count(*)::int as n from public.monthly_rankings")).rows[0].n).toBe(16);
  });

  it("titles by month and top product / branch follow the same scope", async () => {
    const all = (await call<{ agent_id: string; title: string }>(SA, "select * from public.performance_titles('2026-01-01', '2026-06-01')")).rows;
    expect(all.map((r) => r.title)).toEqual(["best_agent", "champion", "champion", "hall_of_fame", "best_agent", "best_agent"]);
    const own = (await call<{ agent_id: string }>(B, "select * from public.performance_titles('2026-01-01', '2026-06-01')")).rows;
    expect(own.map((r) => r.agent_id)).toEqual([B]);
    const tops = (await call<{ kind: string; name: string; eligible_units: number }>(SA, "select * from public.performance_tops('2026-01-01', '2026-01-01')")).rows;
    expect(tops.find((t) => t.kind === "product")).toMatchObject({ name: "FTTA", eligible_units: 8 });
    expect(tops.find((t) => t.kind === "branch")).toMatchObject({ name: "HQ" });
    const bTops = (await call<{ kind: string; name: string; eligible_units: number }>(B, "select * from public.performance_tops('2026-01-01', '2026-01-01')")).rows;
    expect(bTops.find((t) => t.kind === "product")).toMatchObject({ name: "FTTH", eligible_units: 2 });
  });
});

describe("this month so far (provisional)", () => {
  it("is computed live, not frozen, with only a provisional Best Agent", async () => {
    await db.exec("set session_replication_role = replica");
    const now = (await db.query<{ m: string }>("select to_char(app.business_month(now()), 'YYYY-MM') as m")).rows[0].m;
    const customer = (await db.query<{ id: string }>("insert into public.customers (full_name, city_id, created_by) values ('Test Customer', $1, $2) returning id", [ids.hargeisa, C])).rows[0].id;
    await db.query("insert into public.customer_identifiers (customer_id, kind, value, is_current) values ($1, 'phone', '+252639999999', true), ($1, 'index', '79999999', true)", [customer]);
    await db.query(
      `insert into public.sales (client_request_id, customer_id, customer_name, agent_id, customer_type, product_id, plan_id, plan_price_id, unit_price,
         installation_fee, months_paid, free_month, amount_collected, city_id, district_id, area_text, branch_id, status, submitted_at, approved_at, approved_by)
       values ($1, $2, 'Test Customer', $3, 'new', $4, $5, $6, 25, 0, 1, false, 25, $7, $8, 'Market', $9, 'approved', now(), now(), $10)`,
      [randomUUID(), customer, C, ids.FTTA, ids.plan_FTTA, ids.price_FTTA, ids.hargeisa, ids.district, ids.hq, SA]);
    await db.exec("set session_replication_role = origin");
    const rows = (await call<{ agent_id: string; rank: number; title: string | null; frozen: boolean }>(SA, "select * from public.performance_leaderboard($1::date)", [`${now}-01`])).rows;
    expect(rows[0]).toMatchObject({ agent_id: C, rank: 1, title: "best_agent", frozen: false });
  });
});
