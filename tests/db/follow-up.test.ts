import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/** Phase 13 — customer follow-up (BRD §6.7 FR-FUP-01…07, D-17; SDD §13; UAT-13, UAT-24). */
let db: PGlite;

const SA = "d0000000-0000-4000-8000-000000000001"; // Super Admin
const TL = "d0000000-0000-4000-8000-000000000002"; // leads team A
const AG = "d0000000-0000-4000-8000-000000000003"; // agent, team A
const TL2 = "d0000000-0000-4000-8000-000000000004"; // leads team B
const AG2 = "d0000000-0000-4000-8000-000000000005"; // agent, team B
const FU = "d0000000-0000-4000-8000-000000000006"; // Follow-up Team
const STK = "d0000000-0000-4000-8000-000000000007"; // Stock Officer
const FIN = "d0000000-0000-4000-8000-000000000008"; // Finance

let district: string;
let branch: string;
let fttaBasic: string;
let router: string;

type Row = Record<string, unknown>;
const call = <T extends Row = Row>(user: string | null, sql: string, params: unknown[] = []) =>
  as(db, user ? "authenticated" : "anon", user, () => db.query<T>(sql, params));
const one = async <T extends Row = Row>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];

const EAT = "Africa/Mogadishu";
const CUR = `date_trunc('month', now() at time zone '${EAT}')::date`;
const monthsAgo = (n: number) => `(${CUR} - interval '${n} months')::date`;

let seq = 4000000;
let idx = 80000000;
async function sale(agent = AG, leader: string | null = TL, name = "Hodan Warsame"): Promise<{ sale: string; customer: string }> {
  const input = {
    client_request_id: randomUUID(), customer_type: "new", full_name: name, phone: `063${seq++}`, index: String(idx++),
    district_id: district, area: "Market", branch_id: branch, plan_id: fttaBasic, months_paid: 1, free_month: false,
  };
  const r = (await call<{ r: { sale_id: string } }>(agent, "select public.create_sale($1::jsonb) as r", [JSON.stringify(input)])).rows[0].r;
  if (leader) await approve(leader, r.sale_id);
  const c = await one<{ c: string }>("select customer_id as c from public.sales where id = $1", [r.sale_id]);
  return { sale: r.sale_id, customer: c.c };
}
const approve = (leader: string, saleId: string) =>
  call(leader, "select public.approve_sale($1, $2::jsonb)", [saleId, JSON.stringify([{ item_id: router, quantity: 1 }])]);
/** Move a sale (and its approval) n months back, without firing triggers. */
async function backdate(saleId: string, n: number) {
  await db.exec("set session_replication_role = replica");
  await db.query(
    `update public.sales set submitted_at = submitted_at - interval '${n} months',
            approved_at = case when approved_at is null then null else approved_at - interval '${n} months' end where id = $1`,
    [saleId]
  );
  await db.exec("set session_replication_role = origin");
}
const refresh = (user = FU) => call<{ n: number }>(user, "select public.follow_ups_refresh() as n").then((q) => q.rows[0].n);
const list = (user: string, month: string) => call<Row>(user, `select * from public.follow_up_list(${month})`).then((q) => q.rows);
const record = (user: string, id: string, outcome: string | null, note: string | null = null) =>
  call(user, "select public.record_follow_up($1, $2, $3)", [id, outcome, note]);
const itemOf = async (customer: string) =>
  (await one<{ id: string; due_month: string }>("select id, due_month::text from public.follow_ups where customer_id = $1", [customer]));

beforeAll(async () => {
  db = await createTestDatabase();
  const id = async (sql: string, p: unknown[] = []) => (await one<{ id: string }>(sql, p)).id;
  const hargeisa = await id("select id from public.cities where name = 'Hargeisa'");
  for (const [user, type, role] of [
    [SA, "permanent", "super_admin"], [TL, "permanent", "team_leader"], [AG, "temporary", "agent"], [TL2, "permanent", "team_leader"],
    [AG2, "temporary", "agent"], [FU, "permanent", "follow_up"], [STK, "permanent", "stock_officer"], [FIN, "permanent", "finance"],
  ] as const) {
    await createUser(db, { id: user, type, otpVerified: true, fullName: `User ${user.slice(-1)}` });
    await db.query("insert into public.user_roles (user_id, role_key) values ($1, $2)", [user, role]);
  }
  await db.query("update public.user_profiles set city_id = $1", [hargeisa]);
  const teamA = await id("insert into public.teams (name, city_id, team_leader_id) values ('Team A', $1, $2) returning id", [hargeisa, TL]);
  const teamB = await id("insert into public.teams (name, city_id, team_leader_id) values ('Team B', $1, $2) returning id", [hargeisa, TL2]);
  await db.query("insert into public.team_members (user_id, team_id) values ($1, $2), ($3, $4)", [AG, teamA, AG2, teamB]);
  district = await id("insert into public.districts (city_id, name) values ($1, '26 June') returning id", [hargeisa]);
  branch = await id("select id from public.branches where name = 'HQ'");
  fttaBasic = await id("select pl.id from public.plans pl join public.products p on p.id = pl.product_id where p.code = 'FTTA' and pl.name = 'SO-Basic'");
  router = await id("select id from public.stock_items where code = 'WIFI_ROUTER'");
  for (const team of [teamA, teamB]) {
    const loc = await id("select id from public.stock_locations where team_id = $1", [team]);
    await db.query("insert into public.stock_movements (movement_type, item_id, quantity, to_location_id) values ('transfer_in', $1, 50, $2)", [router, loc]);
  }
}, 60_000);

describe("generating the due list (FR-FUP-01, FR-FUP-07)", () => {
  let lastMonth: { sale: string; customer: string };
  let thisMonth: { sale: string; customer: string };
  let pending: { sale: string; customer: string };
  let rejected: { sale: string; customer: string };

  beforeAll(async () => {
    lastMonth = await sale();
    await backdate(lastMonth.sale, 1);
    thisMonth = await sale();
    pending = await sale(AG, null);
    await backdate(pending.sale, 1);
    rejected = await sale(AG, null);
    await call(TL, "select public.reject_sale($1, 'Wrong details')", [rejected.sale]);
    await backdate(rejected.sale, 1);
  });

  it("a customer whose approved sale was last month is due this month — once, however often the job runs", async () => {
    expect(await refresh()).toBe(1);
    const item = await itemOf(lastMonth.customer);
    expect(item.due_month).toBe((await one<{ m: string }>(`select ${CUR}::text as m`)).m);
    expect(await refresh()).toBe(0);
    expect(await refresh(SA)).toBe(0);
    expect((await one<{ n: number }>(`select app.generate_follow_ups(${CUR}) as n`)).n).toBe(0);
    expect((await one<{ n: number }>("select count(*)::int as n from public.follow_ups where customer_id = $1", [lastMonth.customer])).n).toBe(1);
    const a = await one<{ action: string; details: { created: number } }>(
      "select action, details from public.activity_log where action = 'followup.generate' order by occurred_at desc limit 1");
    expect(a.details.created).toBe(1);
  });

  it("this month's sales are due next month; pending and rejected sales are not due", async () => {
    for (const c of [thisMonth.customer, pending.customer, rejected.customer]) expect(await itemOf(c)).toBeUndefined();
  });

  it("a sale approved late still joins its due list on the next run", async () => {
    await approve(TL, pending.sale);
    await backdate(pending.sale, 0);
    expect(await refresh()).toBe(1);
    expect(await itemOf(pending.customer)).toBeDefined();
  });

  it("the database refuses a second item for the same customer and month", async () => {
    const err = await errorOf(db.query(
      `insert into public.follow_ups (customer_id, sale_id, agent_id, city_id, branch_id, product_id, customer_type, sale_month, due_month)
       select customer_id, sale_id, agent_id, city_id, branch_id, product_id, customer_type, sale_month, due_month from public.follow_ups where customer_id = $1`,
      [lastMonth.customer]));
    expect(err).toMatch(/follow_ups_one_per_month/);
  });

  it("refreshing needs a signed-in active user", async () => {
    expect(await errorOf(as(db, "anon", null, () => db.query("select public.follow_ups_refresh()")))).toMatch(/permission denied/);
  });
});

describe("the Follow-up Team's list (FR-FUP-02; UAT-13 gate: no other fields)", () => {
  let customer: string;

  beforeAll(async () => {
    const s = await sale(AG2, TL2, "Ayaan Ali");
    await backdate(s.sale, 1);
    customer = s.customer;
    await refresh();
  });

  it("shows only name, Index, phone, branch, city, customer type, the month sold in (D-44) and the outcome fields", async () => {
    const rows = await list(FU, CUR);
    const row = rows.find((r) => r.customer_name === "Ayaan Ali")!;
    expect(Object.keys(row).sort()).toEqual(
      ["city", "completed_at", "completed_by", "customer_name", "customer_type", "due_month", "sale_month", "branch", "id", "index_number", "note", "outcome", "phone", "state"].sort());
    expect(row).toMatchObject({ branch: "HQ", city: "Hargeisa", customer_type: "new", outcome: null, state: "due" });
    expect(String((row.sale_month as Date).toISOString()).slice(0, 7)).toBe(
      (await one<{ m: string }>(`select to_char(${monthsAgo(1)}, 'YYYY-MM') as m`)).m);
    expect(row.phone).toMatch(/^\+25263/);
    expect(row.index_number).toMatch(/^\d{8}$/);
  });

  it("the Follow-up Team cannot read the table, the sale, the customer record or the identifiers directly", async () => {
    for (const table of ["follow_ups", "sales", "customers", "customer_identifiers", "sale_items"]) {
      expect((await call<{ n: number }>(FU, `select count(*)::int as n from public.${table}`)).rows[0].n, table).toBe(0);
    }
  });

  it("people without followup.read cannot open the list; anon is refused", async () => {
    for (const user of [AG, TL, STK, FIN]) {
      expect(await errorOf(list(user, CUR)), user).toMatch(/not allowed/);
      expect(await errorOf(call(user, "select * from public.follow_up_overdue()")), user).toMatch(/not allowed/);
    }
    expect(await errorOf(as(db, "anon", null, () => db.query(`select * from public.follow_up_list(${CUR})`)))).toMatch(/permission denied/);
  });

  it("Team Leaders read only their own team's items directly; Super Admin and Finance read all", async () => {
    const seen = async (user: string) => (await call<{ c: string }>(user, "select customer_id as c from public.follow_ups")).rows.map((r) => r.c);
    expect(await seen(TL)).not.toContain(customer);
    expect(await seen(TL2)).toContain(customer);
    expect(await seen(AG)).not.toContain(customer);
    expect(await seen(SA)).toContain(customer);
    expect(await seen(FIN)).toContain(customer);
    expect(await seen(STK)).toEqual([]);
  });
});

describe("recording outcomes (FR-FUP-03, FR-FUP-05; UAT-13)", () => {
  let item: string;

  beforeAll(async () => {
    const s = await sale(AG, TL, "Sahra Yusuf");
    await backdate(s.sale, 1);
    await refresh();
    item = (await itemOf(s.customer)).id;
  });

  it("the Follow-up Team records Active with who and when; the list shows it as done", async () => {
    await record(FU, item, "active", "Using the service");
    const f = await one("select outcome, note, completed_by, completed_at is not null as at from public.follow_ups where id = $1", [item]);
    expect(f).toEqual({ outcome: "active", note: "Using the service", completed_by: FU, at: true });
    const row = (await list(FU, CUR)).find((r) => r.id === item)!;
    expect(row).toMatchObject({ outcome: "active", state: "done", completed_by: "User 6" });
    expect((await one<{ n: number }>("select count(*)::int as n from public.activity_log where action = 'followup.record' and entity_id = $1", [item])).n).toBe(1);
  });

  it("a later change is allowed and logged with the previous outcome and the before/after history", async () => {
    await record(SA, item, "expire");
    const f = await one("select outcome, note, completed_by from public.follow_ups where id = $1", [item]);
    expect(f).toEqual({ outcome: "expire", note: null, completed_by: SA });
    const a = await one<{ details: Row }>("select details from public.activity_log where action = 'followup.change' and entity_id = $1", [item]);
    expect(a.details).toMatchObject({ outcome: "expire", previous: "active", late: false });
    const h = await one<{ n: number }>(
      "select count(*)::int as n from public.change_log where table_name = 'follow_ups' and record_key = $1 and operation = 'UPDATE'", [item]);
    expect(h.n).toBe(2);
  });

  it("only Active, Expire or Not Reached; notes up to 500 characters", async () => {
    for (const bad of [null, "", "moved", "ACTIVE"]) expect(await errorOf(record(FU, item, bad))).toMatch(/OUTCOME_REQUIRED/);
    expect(await errorOf(record(FU, item, "not_reached", "x".repeat(501)))).toMatch(/NOTE_TOO_LONG/);
    await record(FU, item, "not_reached", "No answer after three calls");
    expect((await one<{ o: string }>("select outcome as o from public.follow_ups where id = $1", [item])).o).toBe("not_reached");
  });

  it("nobody without followup.update records an outcome, and nobody writes the table directly", async () => {
    for (const user of [AG, TL, STK, FIN]) expect(await errorOf(record(user, item, "active")), user).toMatch(/not allowed/);
    expect(await errorOf(record(FU, randomUUID(), "active"))).toMatch(/NOT_FOUND/);
    for (const user of [FU, SA, TL]) {
      expect(await errorOf(call(user, "update public.follow_ups set outcome = 'active' where id = $1", [item])), user).toMatch(/permission denied/);
      expect(await errorOf(call(user, "delete from public.follow_ups where id = $1", [item])), user).toMatch(/permission denied/);
    }
    expect(await errorOf(as(db, "anon", null, () => db.query("select public.record_follow_up($1, 'active')", [item])))).toMatch(/permission denied/);
  });

  it("the database keeps the item itself fixed: no edits, no deletes, no clearing an outcome", async () => {
    expect(await errorOf(db.query("update public.follow_ups set due_month = due_month + interval '1 month' where id = $1", [item]))).toMatch(/cannot be edited/);
    expect(await errorOf(db.query("update public.follow_ups set outcome = null, completed_by = null, completed_at = null where id = $1", [item])))
      .toMatch(/cannot be cleared/);
    expect(await errorOf(db.query("delete from public.follow_ups where id = $1", [item]))).toMatch(/cannot be deleted/);
  });
});

describe("Not Reviewed and the overdue list (FR-FUP-06; UAT-24)", () => {
  let late: string;
  let done: string;

  beforeAll(async () => {
    const a = await sale(AG, TL, "Late Customer");
    const b = await sale(AG, TL, "Done Customer");
    await backdate(a.sale, 2);
    await backdate(b.sale, 2);
    await refresh();
    late = (await itemOf(a.customer)).id;
    done = (await itemOf(b.customer)).id;
    // The done one was completed during its due month (last month).
    await db.exec("set session_replication_role = replica");
    await db.query("update public.follow_ups set outcome = 'active', completed_by = $2, completed_at = now() - interval '1 month' where id = $1", [done, FU]);
    await db.exec("set session_replication_role = origin");
  });

  it("an item without an outcome after its due month is Not Reviewed and on the overdue list", async () => {
    const rows = await list(FU, monthsAgo(1));
    expect(rows.find((r) => r.id === late)).toMatchObject({ state: "not_reviewed", outcome: null });
    expect(rows.find((r) => r.id === done)).toMatchObject({ state: "done" });
    const overdue = (await call<Row>(FU, "select * from public.follow_up_overdue()")).rows;
    expect(overdue.map((r) => r.id)).toContain(late);
    expect(overdue.map((r) => r.id)).not.toContain(done);
    expect(overdue.find((r) => r.id === late)).toMatchObject({ customer_name: "Late Customer", state: "not_reviewed" });
  });

  it("All months (null) lists every due month together, newest first", async () => {
    const rows = await list(FU, "null");
    const total = await one<{ n: number }>("select count(*)::int as n from public.follow_ups");
    expect(rows.length).toBe(total.n);
    expect(rows.map((r) => r.id)).toEqual(expect.arrayContaining([late, done]));
    const months = rows.map((r) => (r.due_month as Date).getTime());
    expect(months).toEqual([...months].sort((a, b) => b - a));
  });

  it("Not Reviewed is derived, never stored, and the items stay one per customer and month", async () => {
    expect((await one<{ o: string | null }>("select outcome as o from public.follow_ups where id = $1", [late])).o).toBeNull();
  });

  it("an overdue item can still be recorded; it then leaves the overdue list and the log marks it late", async () => {
    await record(FU, late, "not_reached");
    const overdue = (await call<Row>(FU, "select id from public.follow_up_overdue()")).rows.map((r) => r.id);
    expect(overdue).not.toContain(late);
    const a = await one<{ details: Row }>("select details from public.activity_log where action = 'followup.record' and entity_id = $1", [late]);
    expect(a.details).toMatchObject({ late: true });
  });
});

describe("dashboard outcome counts (FR-FUP-04, FR-REP-02)", () => {
  type Count = { due_month: string; customer_type: string; due: number; active: number; expire: number; not_reached: number; open: number; not_reviewed: number };
  const counts = async (user: string, p: Row) =>
    (await call<Count>(user, "select due_month::text, customer_type, due, active, expire, not_reached, open, not_reviewed from public.dashboard_follow_up($1::jsonb)",
      [JSON.stringify(p)])).rows;
  const sum = (rows: Count[], k: keyof Count) => rows.reduce((s, r) => s + Number(r[k]), 0);

  it("Super Admin sees every item due in the period, split by outcome", async () => {
    const rows = await counts(SA, { period: "month" });
    const all = (await one<{ due: number; done: number; open: number }>(
      `select count(*)::int as due, count(outcome)::int as done, (count(*) - count(outcome))::int as open from public.follow_ups where due_month = ${CUR}`));
    expect(sum(rows, "due")).toBe(all.due);
    expect(sum(rows, "active") + sum(rows, "expire") + sum(rows, "not_reached")).toBe(all.done);
    expect(sum(rows, "open")).toBe(all.open);
    expect(sum(rows, "not_reviewed")).toBe(0);
  });

  it("last month's items without an outcome count as Not Reviewed", async () => {
    const rows = await counts(SA, { period: "prev_month" });
    const open = await one<{ n: number }>(`select count(*)::int as n from public.follow_ups where due_month = ${monthsAgo(1)} and outcome is null`);
    expect(sum(rows, "not_reviewed")).toBe(open.n);
    expect(sum(rows, "open")).toBe(0);
  });

  it("follows the caller's dashboard scope and filters; the Follow-up Team has no dashboard", async () => {
    const team = await one<{ n: number }>(`select count(*)::int as n from public.follow_ups where due_month = ${CUR} and agent_id = $1`, [AG2]);
    expect(sum(await counts(TL2, { period: "month" }), "due")).toBe(team.n);
    expect(sum(await counts(AG2, { period: "month" }), "due")).toBe(team.n);
    expect(sum(await counts(SA, { period: "month", agent_id: AG2 }), "due")).toBe(team.n);
    expect(await errorOf(counts(FU, { period: "month" }))).toMatch(/not allowed/);
    expect(await errorOf(counts(STK, { period: "month" }))).toMatch(/not allowed/);
  });
});

describe("FOLLOWUP_SKEW (SDD §11.2)", () => {
  const events = async () =>
    Number((await one<{ n: number }>("select count(*)::int as n from public.audit_events where rule_code = 'FOLLOWUP_SKEW' and context ->> 'agent_id' = $1", [AG2])).n);
  let items: string[] = [];

  beforeAll(async () => {
    const created = [];
    for (let i = 0; i < 4; i++) created.push(await sale(AG2, TL2, `Skew Customer ${i}`));
    for (const c of created) await backdate(c.sale, 1);
    await refresh();
    items = await Promise.all(created.map(async (c) => (await itemOf(c.customer)).id));
  });

  it("is off by default and raises nothing", async () => {
    expect(await one("select enabled, threshold from public.audit_rules where code = 'FOLLOWUP_SKEW'"))
      .toEqual({ enabled: false, threshold: { percent: 80, completed: 10 } });
    for (const i of items.slice(0, 3)) await record(FU, i, "expire");
    expect(await events()).toBe(0);
  });

  it("when switched on, raises one event per agent and month once one outcome dominates", async () => {
    await call(SA, "select public.audit_rule_update('FOLLOWUP_SKEW', true, '{\"percent\": 75, \"completed\": 3}'::jsonb)");
    await record(FU, items[3], "expire");
    expect(await events()).toBe(1);
    await record(FU, items[2], "expire", "Changed the note");
    expect(await events()).toBe(1);
    const e = await one<{ attempted_values: Row }>("select attempted_values from public.audit_events where rule_code = 'FOLLOWUP_SKEW'");
    expect(e.attempted_values).toMatchObject({ outcome: "expire" });
  });

  it("checks its thresholds and only Super Admin changes them", async () => {
    for (const bad of [{ percent: 40, completed: 10 }, { percent: 80, completed: 1 }, { percent: "x", completed: 10 }, {}]) {
      expect(await errorOf(call(SA, "select public.audit_rule_update('FOLLOWUP_SKEW', true, $1::jsonb)", [JSON.stringify(bad)]))).toMatch(/THRESHOLD_INVALID/);
    }
    expect(await errorOf(call(FU, "select public.audit_rule_update('FOLLOWUP_SKEW', false, '{\"percent\": 80, \"completed\": 10}'::jsonb)"))).toMatch(/not allowed/);
  });
});
