import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/**
 * Phase 14 — targets, KPIs and performance bands (BRD FR-CONF-02, 04, 06, 07, BR-14, BR-19; SDD §14.5; UAT-26, UAT-38).
 * Sales are inserted directly (triggers off) in the current EAT month, so every expected figure is counted by hand.
 */
let db: PGlite;

const SA = "e0000000-0000-4000-8000-000000000001"; // Super Admin
const TL = "e0000000-0000-4000-8000-000000000002"; // leads Team A
const A14 = "e0000000-0000-4000-8000-000000000003"; // Team A — 14 eligible units
const A15 = "e0000000-0000-4000-8000-000000000004"; // Team A — 15
const A19 = "e0000000-0000-4000-8000-000000000005"; // Team A — 19
const A20 = "e0000000-0000-4000-8000-000000000006"; // Team B — 20 (+ pending, rejected, refunded, Confirmed issue)
const TL2 = "e0000000-0000-4000-8000-000000000007"; // leads Team B
const AUD = "e0000000-0000-4000-8000-000000000008"; // Auditor
const FIN = "e0000000-0000-4000-8000-000000000009"; // Finance
const STK = "e0000000-0000-4000-8000-000000000010"; // Stock Officer
const FU = "e0000000-0000-4000-8000-000000000011"; // Follow-up Team

const ids: Record<string, string> = {};
type Row = Record<string, unknown>;
const call = <T extends Row = Row>(user: string | null, sql: string, params: unknown[] = []) =>
  as(db, user ? "authenticated" : "anon", user, () => db.query<T>(sql, params));
const one = async <T extends Row = Row>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];

const EAT = "Africa/Mogadishu";
const CUR = `date_trunc('month', now() at time zone '${EAT}')::date`;
let curMonth = ""; // 'YYYY-MM-01'
let prevMonth = "";
let nextMonth = "";

async function insertSales(agent: string, team: string, n: number, o: { status?: string; type?: string; amount?: number } = {}) {
  const made: string[] = [];
  for (let i = 0; i < n; i++) {
    const customer = (await db.query<{ id: string }>(
      "insert into public.customers (full_name, city_id, created_by) values ('Test Customer', $1, $2) returning id", [ids.hargeisa, agent])).rows[0].id;
    const status = o.status ?? "approved";
    const approved = status === "approved" || status === "reversed";
    const r = await db.query<{ id: string }>(
      `insert into public.sales (client_request_id, customer_id, customer_name, agent_id, team_id, customer_type, product_id, plan_id,
         plan_price_id, unit_price, installation_fee, months_paid, amount_collected, city_id, district_id, area_text, branch_id, status,
         submitted_at, approved_at, approved_by)
       values ($1, $2, 'Test Customer', $3, $4, $5, $6, $7, $8, $9, 0, 1, $9, $10, $11, 'Market', $12, $13, now(),
         ${approved ? "now()" : "null"}, ${approved ? `'${SA}'` : "null"}) returning id`,
      [randomUUID(), customer, agent, team, o.type ?? "new", ids.FTTA, ids.plan, ids.price, o.amount ?? 25, ids.hargeisa, ids.district, ids.hq, status]);
    made.push(r.rows[0].id);
  }
  return made;
}

const save = (user: string, p: Row) => call<{ id: string }>(user, "select public.save_target($1::jsonb) as id", [JSON.stringify(p)]).then((q) => q.rows[0].id);
const progress = (user: string, month = curMonth) =>
  call<Row>(user, "select id, scope, agent_id, team_id, team_name, kpi, target_value::float as target_value, achieved::float as achieved from public.target_progress($1)", [month])
    .then((q) => q.rows);
const bands = (user: string, month = curMonth) =>
  call<{ agent_id: string; units: number; band: string; units_target: string | null; team_name: string | null }>(
    user, "select agent_id, units, band, units_target, team_name from public.agent_month_bands($1)", [month]).then((q) => q.rows);

beforeAll(async () => {
  db = await createTestDatabase();
  const id = async (sql: string, p: unknown[] = []) => (await db.query<{ id: string }>(sql, p)).rows[0].id;
  ids.hargeisa = await id("select id from public.cities where name = 'Hargeisa'");
  ids.hq = await id("select id from public.branches where name = 'HQ'");
  ids.district = await id("insert into public.districts (city_id, name) values ($1, '26 June') returning id", [ids.hargeisa]);
  ids.FTTA = await id("select id from public.products where code = 'FTTA'");
  const pr = (await db.query<{ plan: string; price: string }>(
    "select pl.id as plan, pp.id as price from public.plans pl join public.plan_prices pp on pp.plan_id = pl.id where pl.product_id = $1 limit 1", [ids.FTTA])).rows[0];
  ids.plan = pr.plan;
  ids.price = pr.price;
  for (const [user, role] of [
    [SA, "super_admin"], [TL, "team_leader"], [A14, "agent"], [A15, "agent"], [A19, "agent"], [A20, "agent"], [TL2, "team_leader"],
    [AUD, "auditor"], [FIN, "finance"], [STK, "stock_officer"], [FU, "follow_up"],
  ] as const) {
    await createUser(db, { id: user, type: role === "agent" ? "temporary" : "permanent", otpVerified: true, fullName: `Person ${user.slice(-1)}` });
    await db.query("insert into public.user_roles (user_id, role_key) values ($1, $2)", [user, role]);
  }
  await db.query("update public.user_profiles set city_id = $1", [ids.hargeisa]);
  ids.teamA = await id("insert into public.teams (name, city_id, team_leader_id) values ('Team A', $1, $2) returning id", [ids.hargeisa, TL]);
  ids.teamB = await id("insert into public.teams (name, city_id, team_leader_id) values ('Team B', $1, $2) returning id", [ids.hargeisa, TL2]);
  await db.query("insert into public.team_members (user_id, team_id) values ($1, $5), ($2, $5), ($3, $5), ($4, $6)", [A14, A15, A19, A20, ids.teamA, ids.teamB]);

  const m = await one<{ cur: string; prev: string; next: string }>(
    `select ${CUR}::text as cur, (${CUR} - interval '1 month')::date::text as prev, (${CUR} + interval '1 month')::date::text as next`);
  curMonth = m.cur;
  prevMonth = m.prev;
  nextMonth = m.next;

  await db.exec("set session_replication_role = replica");
  await insertSales(A14, ids.teamA, 14);
  await insertSales(A15, ids.teamA, 13);
  await insertSales(A15, ids.teamA, 2, { type: "retention", amount: 30 });
  await insertSales(A19, ids.teamA, 19);
  await insertSales(A20, ids.teamB, 20);
  // Never eligible (BR-14): waiting, rejected, refunded, Confirmed issue.
  await insertSales(A20, ids.teamB, 1, { status: "pending_approval" });
  await insertSales(A20, ids.teamB, 1, { status: "rejected" });
  await insertSales(A20, ids.teamB, 1, { status: "reversed" });
  const [issue] = await insertSales(A20, ids.teamB, 1);
  const c = await id("insert into public.audit_cases (title, status, outcome, resolved_at) values ('Fake sale', 'resolved', 'confirmed_issue', now()) returning id");
  await db.query("insert into public.audit_case_links (case_id, entity_type, entity_id) values ($1, 'sales', $2)", [c, issue]);
  await db.exec("set session_replication_role = origin");
}, 60_000);

describe("performance bands (FR-CONF-07, BR-19; UAT-38)", () => {
  it("14 → Underperforming, 15 → Baseline, 19 → Baseline, 20 → Target met", async () => {
    const rows = await bands(SA);
    const band = (a: string) => rows.find((r) => r.agent_id === a);
    expect(band(A14)).toMatchObject({ units: 14, band: "underperforming" });
    expect(band(A15)).toMatchObject({ units: 15, band: "baseline" });
    expect(band(A19)).toMatchObject({ units: 19, band: "baseline" });
    expect(band(A20)).toMatchObject({ units: 20, band: "target_met" });
    expect(band(TL)).toMatchObject({ units: 0, band: "underperforming", team_name: "Team A" });
  });

  it("pending, rejected, refunded and Confirmed-issue sales are not counted (UAT-26)", async () => {
    expect((await bands(SA)).find((r) => r.agent_id === A20)!.units).toBe(20);
  });

  it("changing the Settings target / baseline changes the bands (no month is frozen before payroll)", async () => {
    await call(SA, "select public.admin_set_setting('performance_baseline_units', '14'::jsonb)");
    await call(SA, "select public.admin_set_setting('performance_target_units', '19'::jsonb)");
    const rows = await bands(SA);
    expect(rows.find((r) => r.agent_id === A14)!.band).toBe("baseline");
    expect(rows.find((r) => r.agent_id === A19)!.band).toBe("target_met");
    await call(SA, "select public.admin_set_setting('performance_target_units', '20'::jsonb)");
    await call(SA, "select public.admin_set_setting('performance_baseline_units', '15'::jsonb)");
    expect((await bands(SA)).find((r) => r.agent_id === A14)!.band).toBe("underperforming");
  });

  it("only Super Admin changes the band settings", async () => {
    for (const user of [TL, A20, AUD, FIN]) {
      expect(await errorOf(call(user, "select public.admin_set_setting('performance_target_units', '25'::jsonb)")), user).toMatch(/not allowed/);
    }
  });

  it("scope: an agent sees only themself, a Team Leader their team, Auditor everyone; others are refused", async () => {
    expect((await bands(A15)).map((r) => r.agent_id)).toEqual([A15]);
    expect((await bands(TL)).map((r) => r.agent_id).sort()).toEqual([TL, A14, A15, A19].sort());
    expect((await bands(TL2)).map((r) => r.agent_id).sort()).toEqual([TL2, A20].sort());
    expect((await bands(AUD)).length).toBe(6);
    for (const user of [FIN, STK, FU]) expect(await errorOf(bands(user)), user).toMatch(/not allowed/);
    expect(await errorOf(as(db, "anon", null, () => db.query("select * from public.agent_month_bands(now()::date)")))).toMatch(/permission denied/);
  });
});

describe("targets and progress (FR-CONF-02, 04, 06; UAT-26)", () => {
  let unitsA15: string;

  it("Super Admin sets a monthly units target; progress counts eligible sales only", async () => {
    unitsA15 = await save(SA, { scope: "agent", agent_id: A15, kpi: "units", start_month: curMonth, end_month: curMonth, value: 20 });
    const p = (await progress(SA)).find((r) => r.id === unitsA15)!;
    expect(p).toMatchObject({ scope: "agent", agent_id: A15, kpi: "units", target_value: 20, achieved: 15, team_name: "Team A" });
    expect((await bands(SA)).find((r) => r.agent_id === A15)!.units_target).toBe("20.00");
  });

  it("revenue and Retention-units targets use the same eligible sales", async () => {
    await save(SA, { scope: "agent", agent_id: A15, kpi: "revenue", start_month: curMonth, end_month: curMonth, value: 500 });
    await save(SA, { scope: "agent", agent_id: A15, kpi: "retention_units", start_month: curMonth, end_month: curMonth, value: 5 });
    const rows = (await progress(SA)).filter((r) => r.agent_id === A15);
    expect(rows.find((r) => r.kpi === "revenue")!.achieved).toBe(13 * 25 + 2 * 30);
    expect(rows.find((r) => r.kpi === "retention_units")!.achieved).toBe(2);
  });

  it("a team target adds up the team's eligible sales; a refunded or Confirmed-issue sale never counts", async () => {
    const team = await save(SA, { scope: "team", team_id: ids.teamB, kpi: "units", start_month: curMonth, end_month: curMonth, value: 30 });
    expect((await progress(SA)).find((r) => r.id === team)).toMatchObject({ scope: "team", team_name: "Team B", achieved: 20 });
  });

  it("period boundaries: a target counts only its own months; a quarter shows in each of its months", async () => {
    const next = await save(SA, { scope: "agent", agent_id: A19, kpi: "units", start_month: nextMonth, end_month: nextMonth, value: 20 });
    expect((await progress(SA)).map((r) => r.id)).not.toContain(next);
    expect((await progress(SA, nextMonth)).find((r) => r.id === next)).toMatchObject({ achieved: 0 });
    const quarter = await save(SA, { scope: "agent", agent_id: A20, kpi: "units", start_month: prevMonth, end_month: nextMonth, value: 60 });
    for (const m of [prevMonth, curMonth, nextMonth]) expect((await progress(SA, m)).find((r) => r.id === quarter)).toMatchObject({ achieved: 20 });
    // A quarter target is not a one-month target, so it is not the agent's monthly units target.
    expect((await bands(SA)).find((r) => r.agent_id === A20)!.units_target).toBeNull();
  });

  it("zero is allowed (shown as no target set)", async () => {
    const z = await save(SA, { scope: "agent", agent_id: A14, kpi: "units", start_month: curMonth, end_month: curMonth, value: 0 });
    expect((await progress(SA)).find((r) => r.id === z)).toMatchObject({ target_value: 0, achieved: 14 });
  });

  it("refuses overlaps, bad periods, bad values and unknown owners", async () => {
    const base = { scope: "agent", agent_id: A15, kpi: "units", start_month: curMonth, end_month: curMonth, value: 10 };
    expect(await errorOf(save(SA, base))).toMatch(/TARGET_OVERLAP/);
    expect(await errorOf(save(SA, { ...base, start_month: prevMonth }))).toMatch(/TARGET_OVERLAP/);
    expect(await errorOf(save(SA, { ...base, agent_id: A19, start_month: nextMonth, end_month: curMonth }))).toMatch(/TARGET_PERIOD/);
    expect(await errorOf(save(SA, { ...base, agent_id: A19, end_month: `${Number(curMonth.slice(0, 4)) + 1}${curMonth.slice(4)}` }))).toMatch(/TARGET_PERIOD/);
    for (const value of [-1, 2.5, "x"]) expect(await errorOf(save(SA, { ...base, agent_id: A19, start_month: prevMonth, end_month: prevMonth, value }))).toMatch(/TARGET_VALUE|TARGET_INVALID/);
    expect(await errorOf(save(SA, { ...base, kpi: "profit" }))).toMatch(/TARGET_KPI/);
    expect(await errorOf(save(SA, { ...base, agent_id: FIN }))).toMatch(/TARGET_OWNER/);
    expect(await errorOf(save(SA, { scope: "team", team_id: randomUUID(), kpi: "units", start_month: curMonth, end_month: curMonth, value: 5 }))).toMatch(/TARGET_OWNER/);
    expect(await errorOf(save(SA, { ...base, kpi: "revenue", agent_id: A19, start_month: prevMonth, end_month: prevMonth, value: 99.999 }))).toMatch(/TARGET_VALUE/);
  });

  it("editing and deleting are logged with the earlier value", async () => {
    await save(SA, { id: unitsA15, scope: "agent", agent_id: A15, kpi: "units", start_month: curMonth, end_month: curMonth, value: 22 });
    const a = await one<{ details: Row }>("select details from public.activity_log where action = 'target.update' and entity_id = $1", [unitsA15]);
    expect(a.details).toMatchObject({ value_before: 20, value: 22 });
    const tmp = await save(SA, { scope: "agent", agent_id: A19, kpi: "revenue", start_month: prevMonth, end_month: prevMonth, value: 100 });
    await call(SA, "select public.delete_target($1)", [tmp]);
    expect(await one("select id from public.targets where id = $1", [tmp])).toBeUndefined();
    expect((await one<{ n: number }>("select count(*)::int as n from public.change_log where table_name = 'targets' and record_key = $1", [tmp])).n).toBe(2);
  });

  it("only Super Admin creates, edits or deletes targets — by function or directly", async () => {
    for (const user of [TL, A15, AUD, FIN, STK, FU]) {
      expect(await errorOf(save(user, { scope: "agent", agent_id: A15, kpi: "units", start_month: nextMonth, end_month: nextMonth, value: 5 })), user).toMatch(/not allowed/);
      expect(await errorOf(call(user, "select public.delete_target($1)", [unitsA15])), user).toMatch(/not allowed/);
      expect(await errorOf(call(user, "update public.targets set target_value = 1 where id = $1", [unitsA15])), user).toMatch(/permission denied/);
      expect(await errorOf(call(user, "delete from public.targets where id = $1", [unitsA15])), user).toMatch(/permission denied/);
    }
    expect(await errorOf(as(db, "anon", null, () => db.query("select public.save_target('{}'::jsonb)")))).toMatch(/permission denied/);
  });

  it("who sees which targets: own (agent), team (Team Leader, team members), all (Auditor); others nothing", async () => {
    const owners = async (user: string) => (await call<{ agent_id: string | null; team_id: string | null }>(user, "select agent_id, team_id from public.targets")).rows;
    expect((await owners(A15)).every((r) => r.agent_id === A15)).toBe(true);
    expect((await owners(A20)).map((r) => r.team_id ?? r.agent_id)).toEqual(expect.arrayContaining([ids.teamB, A20]));
    expect((await owners(TL)).every((r) => [A14, A15, A19, TL].includes(r.agent_id ?? "") || r.team_id === ids.teamA)).toBe(true);
    expect((await owners(TL)).some((r) => r.team_id === ids.teamB)).toBe(false);
    expect((await owners(AUD)).length).toBe((await one<{ n: number }>("select count(*)::int as n from public.targets")).n);
    for (const user of [FIN, STK, FU]) {
      expect((await owners(user)).length, user).toBe(0);
      expect(await errorOf(progress(user)), user).toMatch(/not allowed/);
    }
  });
});

describe("dashboard personal targets (D-42)", () => {
  it("returns one-month units targets of the people in the dashboard scope", async () => {
    const rows = (await call<{ user_id: string; units_target: string }>(SA, "select user_id, units_target from public.dashboard_unit_targets($1)", [curMonth])).rows;
    expect(rows.find((r) => r.user_id === A15)?.units_target).toBe("22.00");
    expect(rows.find((r) => r.user_id === A20)).toBeUndefined(); // quarter target only
    const own = (await call<{ user_id: string }>(A14, "select user_id from public.dashboard_unit_targets($1)", [curMonth])).rows;
    expect(own.every((r) => r.user_id === A14)).toBe(true);
    expect(await errorOf(call(FU, "select * from public.dashboard_unit_targets($1)", [curMonth]))).toMatch(/not allowed/);
  });
});
