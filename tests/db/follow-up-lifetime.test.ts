import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/**
 * Follow-up report → Every Customer (D-61, T-70): months with us, times and months expired (Expire outcome until the
 * next approved sale), status now. Also confirms the duplicate rule for the SAME agent (owner question, 16 Dec 2026).
 * Sales go through create_sale / approve_sale and are then moved back in time without triggers.
 */
let db: PGlite;

const SA = "e7000000-0000-4000-8000-000000000001"; // Super Admin
const TL = "e7000000-0000-4000-8000-000000000002"; // leads team A
const AG = "e7000000-0000-4000-8000-000000000003"; // agent, team A
const TL2 = "e7000000-0000-4000-8000-000000000004"; // leads team B
const AG2 = "e7000000-0000-4000-8000-000000000005"; // agent, team B
const FU = "e7000000-0000-4000-8000-000000000006"; // Follow-up Team

let district: string;
let branch: string;
let fttaBasic: string;
let router: string;

type Row = Record<string, unknown>;
const call = <T extends Row = Row>(user: string | null, sql: string, params: unknown[] = []) =>
  as(db, user ? "authenticated" : "anon", user, () => db.query<T>(sql, params));
const one = async <T extends Row = Row>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];

let seq = 4400000;
let idx = 84000000;
type Customer = { phone: string; index: string; name: string; customer?: string };
const newCustomer = (name: string): Customer => ({ phone: `063${seq++}`, index: String(idx++), name });

/** A sale for this customer (New the first time, Retention after), approved by the agent's leader, moved n months back. */
async function sell(c: Customer, monthsBack: number, agent = AG, leader = TL) {
  const input = {
    client_request_id: randomUUID(), customer_type: c.customer ? "retention" : "new", full_name: c.name, phone: c.phone, index: c.index,
    district_id: district, area: "Market", branch_id: branch, plan_id: fttaBasic, months_paid: 1, free_month: false,
  };
  const r = (await call<{ r: { status: string; sale_id: string } }>(agent, "select public.create_sale($1::jsonb) as r", [JSON.stringify(input)])).rows[0].r;
  expect(r.status, JSON.stringify(r)).toBe("ok");
  await call(leader, "select public.approve_sale($1, $2::jsonb)", [r.sale_id, JSON.stringify([{ item_id: router, quantity: 1 }])]);
  c.customer = (await one<{ c: string }>("select customer_id as c from public.sales where id = $1", [r.sale_id])).c;
  await db.exec("set session_replication_role = replica");
  await db.query(
    `update public.sales set submitted_at = submitted_at - interval '${monthsBack} months', approved_at = approved_at - interval '${monthsBack} months' where id = $1`,
    [r.sale_id]);
  await db.exec("set session_replication_role = origin");
}
/** Record the outcome of the customer's item due n months back (0 = this month). */
async function outcome(c: Customer, monthsBack: number, value: string) {
  await call(FU, "select public.follow_ups_refresh()");
  const item = await one<{ id: string }>(
    `select id from public.follow_ups where customer_id = $1 and due_month = (app.business_month(now()) - interval '${monthsBack} months')::date`, [c.customer]);
  await call(FU, "select public.record_follow_up($1, $2)", [item.id, value]);
}
const month = async (back: number) => (await one<{ m: string }>(`select (app.business_month(now()) - interval '${back} months')::date::text as m`)).m;

type Life = {
  full_name: string; index_number: string; first_sale: string; latest_sale: string; approved_sales: number; months_with_us: number;
  times_expired: number; months_expired: number; expired_months: string[]; status_now: string;
};
const P = async () => {
  const today = (await one<{ d: string }>("select (now() at time zone 'Africa/Mogadishu')::date::text as d")).d;
  const from = (await one<{ d: string }>("select (app.business_month(now()) - interval '6 months')::date::text as d")).d;
  return JSON.stringify({ period: "custom", from, to: today });
};
const lifetime = async (user: string) =>
  (await call<Life>(user, "select full_name, index_number, first_sale::text, latest_sale::text, approved_sales, months_with_us, times_expired, months_expired, expired_months::text[], status_now from public.report_follow_up_customers($1::jsonb)", [await P()])).rows;
const row = (rows: Life[], name: string) => rows.find((r) => r.full_name === name)!;

const cameBack = newCustomer("Came Back");
const stillExpired = newCustomer("Still Expired");
const sameMonth = newCustomer("Same Month");
const notReached = newCustomer("Not Reached");
const otherTeam = newCustomer("Other Team");

beforeAll(async () => {
  db = await createTestDatabase();
  const id = async (sql: string, p: unknown[] = []) => (await one<{ id: string }>(sql, p)).id;
  const hargeisa = await id("select id from public.cities where name = 'Hargeisa'");
  for (const [user, type, role] of [
    [SA, "permanent", "super_admin"], [TL, "permanent", "team_leader"], [AG, "temporary", "agent"], [TL2, "permanent", "team_leader"],
    [AG2, "temporary", "agent"], [FU, "permanent", "follow_up"],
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

  // Came back: bought 4 months ago, Expire 3 months ago, bought again last month → expired 3 and 2 months ago.
  await sell(cameBack, 4);
  await outcome(cameBack, 3, "expire");
  await sell(cameBack, 1);
  // Still expired: bought 3 months ago, Expire 2 months ago, nothing since → expired 2, 1 months ago and this month.
  await sell(stillExpired, 3);
  await outcome(stillExpired, 2, "expire");
  // Same month: Expire last month and bought again the same month → that one month.
  await sell(sameMonth, 2);
  await outcome(sameMonth, 1, "expire");
  await sell(sameMonth, 1);
  // Not reached: never counted as expired.
  await sell(notReached, 2);
  await outcome(notReached, 1, "not_reached");
  // Another team's customer, expired.
  await sell(otherTeam, 2, AG2, TL2);
  await outcome(otherTeam, 1, "expire");
  await call(FU, "select public.follow_ups_refresh()");
}, 120_000);

describe("Every Customer: lifetime and expired months (D-61)", () => {
  it("expired from the Expire month until the month before the next sale", async () => {
    const r = row(await lifetime(SA), "Came Back");
    expect(r).toMatchObject({ approved_sales: 2, months_with_us: 5, times_expired: 1, months_expired: 2, status_now: "unknown" });
    expect(r.first_sale).toBe(await month(4));
    expect(r.latest_sale).toBe(await month(1));
    expect(r.expired_months).toEqual([await month(3), await month(2)]);
  });

  it("a customer who has not come back is still expired, up to this month", async () => {
    const r = row(await lifetime(SA), "Still Expired");
    expect(r).toMatchObject({ approved_sales: 1, months_with_us: 4, times_expired: 1, months_expired: 3, status_now: "expired" });
    expect(r.expired_months).toEqual([await month(2), await month(1), await month(0)]);
  });

  it("coming back in the Expire month still counts that one month; Not Reached is never expired", async () => {
    const rows = await lifetime(SA);
    const same = row(rows, "Same Month");
    expect(same).toMatchObject({ times_expired: 1, months_expired: 1 });
    expect(same.expired_months).toEqual([await month(1)]);
    expect(row(rows, "Not Reached")).toMatchObject({ times_expired: 0, months_expired: 0, expired_months: [], status_now: "unknown" });
  });

  it("this month's Active follow-up makes the status Active; most-expired customers come first", async () => {
    await outcome(cameBack, 0, "active");
    const rows = await lifetime(SA);
    expect(row(rows, "Came Back").status_now).toBe("active");
    expect(rows[0].full_name).toBe("Still Expired");
    expect(rows.map((r) => r.months_expired)).toEqual([...rows.map((r) => r.months_expired)].sort((a, b) => b - a));
  });

  it("a Team Leader sees only their team's customers; the Follow-up Team and anon are refused", async () => {
    const names = (await lifetime(TL)).map((r) => r.full_name);
    expect(names).toContain("Came Back");
    expect(names).not.toContain("Other Team");
    expect((await lifetime(TL2)).map((r) => r.full_name)).toEqual(["Other Team"]);
    expect(await errorOf(call(FU, "select * from public.report_follow_up_customers('{}'::jsonb)"))).toMatch(/not allowed/);
    expect(await errorOf(call(null, "select * from public.report_follow_up_customers('{}'::jsonb)"))).toMatch(/permission denied/);
  });
});

describe("duplicate phone / Index: the same agent is blocked too (BR-01, owner question 16 Dec 2026)", () => {
  it("the agent who registered the customer cannot register the phone or the Index again as New", async () => {
    const c = newCustomer("Hodan Warsame");
    await sell(c, 0);
    const again = async (o: Row) =>
      (await call<{ r: { status: string; rule: string } }>(AG, "select public.create_sale($1::jsonb) as r", [JSON.stringify({
        client_request_id: randomUUID(), customer_type: "new", full_name: "Hodan Warsame", phone: `063${seq++}`, index: String(idx++),
        district_id: district, area: "Market", branch_id: branch, plan_id: fttaBasic, months_paid: 1, free_month: false, ...o,
      })])).rows[0].r;
    expect(await again({ phone: c.phone })).toMatchObject({ status: "duplicate", rule: "DUP_PHONE" });
    expect(await again({ index: c.index })).toMatchObject({ status: "duplicate", rule: "DUP_INDEX" });
    expect(await again({ phone: c.phone, index: c.index })).toMatchObject({ status: "duplicate", rule: "DUP_PHONE" });
    // a waiting (not yet approved) sale reserves the numbers as well
    const w = newCustomer("Waiting Sale");
    const first = await again({ phone: w.phone, index: w.index });
    expect(first.status).toBe("ok");
    expect(await again({ phone: w.phone })).toMatchObject({ status: "duplicate", rule: "DUP_PHONE" });
    expect((await one<{ n: number }>("select count(*)::int as n from public.audit_events where rule_code in ('DUP_PHONE', 'DUP_INDEX') and actor_id = $1", [AG])).n)
      .toBeGreaterThanOrEqual(4);
  });
});
