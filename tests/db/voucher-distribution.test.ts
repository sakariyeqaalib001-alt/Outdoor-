import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/** Voucher Management V2 — allocation, handing out, take-back, cancel, revoke (D-58, T-55). Made-up data only. */
let db: PGlite;

const SA = "f5000000-0000-4000-8000-000000000001"; // Super Admin
const TL = "f5000000-0000-4000-8000-000000000002"; // Team Leader of team A (agent A)
const A = "f5000000-0000-4000-8000-000000000003"; // agent in team A
const B = "f5000000-0000-4000-8000-000000000004"; // agent in no team
const FIN = "f5000000-0000-4000-8000-000000000005"; // Finance: cannot hand vouchers out

type Row = Record<string, unknown>;
const call = <T extends Row = Row>(user: string | null, sql: string, params: unknown[] = []) =>
  as(db, user ? "authenticated" : "anon", user, () => db.query<T>(sql, params));
const ids: Record<string, string> = {};

async function campaign(name: string, quantity: number, customerType = "all", dates = ["2026-12-01", "2027-06-30"]) {
  return (await call<{ id: string }>(SA, "select public.voucher_campaign_create($1::jsonb) as id", [JSON.stringify({
    name, quantity, customer_type: customerType, voucher_type_id: ids.offer, start_date: dates[0], expiry_date: dates[1],
  })])).rows[0].id;
}
const allocate = (user: string, c: string, agent: string, n: number) =>
  call<{ first_seq: number; last_seq: number }>(user, "select * from public.voucher_allocate($1, $2, $3)", [c, agent, n]);
const give = (user: string, code: string, phone: string, name = "Test Customer") =>
  call<{ id: string }>(user, "select public.voucher_distribute($1, $2, $3, $4) as id", [code, name, phone, ids.hargeisa]);
const codeOf = async (c: string, seq: number) =>
  (await db.query<{ code: string; id: string }>("select code, id from public.vouchers where campaign_id = $1 and seq = $2", [c, seq])).rows[0];
const statusOf = async (id: string) => (await db.query<Row>("select status, agent_id, customer_phone, customer_name from public.vouchers where id = $1", [id])).rows[0];

let phoneSeq = 4000000;
/** A customer with an approved sale; with `expired`, their latest follow-up says Expire. */
async function customerWithSale(expired = false) {
  const phone = `+25263${phoneSeq++}`;
  await db.query("set session_replication_role = replica");
  const customer = (await db.query<{ id: string }>(
    "insert into public.customers (full_name, city_id, created_by) values ('Existing Customer', $1, $2) returning id", [ids.hargeisa, A])).rows[0].id;
  await db.query("insert into public.customer_identifiers (customer_id, kind, value, is_current) values ($1, 'phone', $2, true)", [customer, phone]);
  const sale = (await db.query<{ id: string }>(
    `insert into public.sales (client_request_id, customer_id, customer_name, agent_id, customer_type, product_id, plan_id, plan_price_id,
       unit_price, installation_fee, months_paid, free_month, amount_collected, city_id, district_id, area_text, branch_id, status,
       submitted_at, approved_at, approved_by)
     values ($1, $2, 'Existing Customer', $3, 'new', $4, $5, $6, 25, 0, 1, false, 25, $7, $8, 'Market', $9, 'approved',
       '2026-10-10 09:00+03', '2026-10-10 10:00+03', $10) returning id`,
    [randomUUID(), customer, A, ids.product, ids.plan, ids.price, ids.hargeisa, ids.district, ids.hq, SA])).rows[0].id;
  if (expired) {
    await db.query(
      `insert into public.follow_ups (customer_id, sale_id, agent_id, city_id, branch_id, product_id, customer_type, sale_month, due_month,
         outcome, completed_by, completed_at)
       values ($1, $2, $3, $4, $5, $6, 'new', '2026-10-01', '2026-11-01', 'expire', $7, '2026-11-15 10:00+03')`,
      [customer, sale, A, ids.hargeisa, ids.hq, ids.product, SA]);
  }
  await db.query("set session_replication_role = origin");
  return `0${phone.slice(4)}`; // as an agent types it: 063…
}

beforeAll(async () => {
  db = await createTestDatabase();
  const id = async (sql: string, p: unknown[] = []) => (await db.query<{ id: string }>(sql, p)).rows[0].id;
  ids.hargeisa = await id("select id from public.cities where name = 'Hargeisa'");
  ids.hq = await id("select id from public.branches where name = 'HQ' and city_id = $1", [ids.hargeisa]);
  ids.district = await id("insert into public.districts (city_id, name) values ($1, 'Voucher District') returning id", [ids.hargeisa]);
  ids.product = await id("select id from public.products where code = 'FTTA'");
  const r = (await db.query<{ plan: string; price: string }>(
    "select pl.id as plan, pp.id as price from public.plans pl join public.plan_prices pp on pp.plan_id = pl.id where pl.product_id = $1 limit 1", [ids.product])).rows[0];
  ids.plan = r.plan;
  ids.price = r.price;
  ids.offer = await id("select id from public.voucher_types where code = 'pay2_get1'");
  for (const [user, role] of [[SA, "super_admin"], [TL, "team_leader"], [A, "agent"], [B, "agent"], [FIN, "finance"]] as const) {
    await createUser(db, { id: user, type: role === "agent" ? "temporary" : "permanent", otpVerified: true, fullName: `Person ${user.slice(-2)}` });
    await db.query("insert into public.user_roles (user_id, role_key) values ($1, $2)", [user, role]);
    await db.query("update public.user_profiles set city_id = $2 where id = $1", [user, ids.hargeisa]);
  }
  const team = await id("insert into public.teams (name, city_id, team_leader_id) values ('Voucher Team', $1, $2) returning id", [ids.hargeisa, TL]);
  await db.query("insert into public.team_members (user_id, team_id) values ($1, $2)", [A, team]);
}, 60_000);

describe("allocating vouchers to agents", () => {
  let c = "";
  beforeAll(async () => { c = await campaign("Allocation test", 10); });

  it("gives the next cards in order and records each one", async () => {
    expect((await allocate(SA, c, A, 4)).rows[0]).toEqual({ first_seq: 1, last_seq: 4 });
    expect((await allocate(SA, c, B, 3)).rows[0]).toEqual({ first_seq: 5, last_seq: 7 });
    const ev = await db.query<{ n: number }>("select count(*)::int as n from public.voucher_events where campaign_id = $1 and action = 'allocated'", [c]);
    expect(ev.rows[0].n).toBe(7);
    expect(await errorOf(db.query("delete from public.voucher_events"))).toBeTruthy();
  });

  it("a Team Leader allocates only to their own team; agents and Finance cannot allocate", async () => {
    expect((await allocate(TL, c, A, 1)).rows[0]).toEqual({ first_seq: 8, last_seq: 8 });
    expect(await errorOf(allocate(TL, c, B, 1))).toMatch(/not allowed/);
    expect(await errorOf(allocate(A, c, A, 1))).toMatch(/not allowed/);
    expect(await errorOf(allocate(FIN, c, A, 1))).toMatch(/not allowed/);
    expect(await errorOf(as(db, "anon", null, () => db.query("select * from public.voucher_allocate($1, $2, 1)", [c, A])))).toMatch(/permission denied/);
  });

  it("refuses more than is in stock, someone who cannot hand out, and an ended campaign", async () => {
    expect(await errorOf(allocate(SA, c, A, 3))).toMatch(/VOUCHER_NOT_ENOUGH/);
    expect(await errorOf(allocate(SA, c, FIN, 1))).toMatch(/VOUCHER_AGENT/);
    expect(await errorOf(allocate(SA, c, SA, 1))).toMatch(/VOUCHER_AGENT/); // Super Admins do not sell
    const old = await campaign("Ended campaign", 2, "all", ["2026-01-01", "2026-02-28"]);
    expect(await errorOf(allocate(SA, old, A, 1))).toMatch(/VOUCHER_CAMPAIGN_ENDED/);
  });
});

describe("handing a voucher to a customer", () => {
  let c = "";
  beforeAll(async () => {
    c = await campaign("Handout test", 6);
    await allocate(SA, c, A, 3);
    await allocate(SA, c, B, 2);
  });

  it("the holding agent gives a card; the code can be typed loosely", async () => {
    const { code, id } = await codeOf(c, 1);
    await give(A, code.toLowerCase().replace(/-/g, " "), "063 410 0001", "Amina Test");
    expect(await statusOf(id)).toEqual({ status: "distributed", agent_id: A, customer_phone: "+252634100001", customer_name: "Amina Test" });
  });

  it("refuses someone else's card, a card already given, a second card for the same customer, and a wrong phone", async () => {
    expect(await errorOf(give(B, (await codeOf(c, 2)).code, "063 410 0002"))).toMatch(/VOUCHER_NOT_YOURS/);
    expect(await errorOf(give(A, (await codeOf(c, 1)).code, "063 410 0003"))).toMatch(/VOUCHER_NOT_HELD/);
    expect(await errorOf(give(A, (await codeOf(c, 2)).code, "+252634100001"))).toMatch(/VOUCHER_ALREADY_GIVEN/);
    expect(await errorOf(give(A, (await codeOf(c, 2)).code, "090 410 0002"))).toMatch(/PHONE_PREFIX/);
    expect(await errorOf(give(A, "SG-AAAAA-AAAAA", "063 410 0002"))).toMatch(/VOUCHER_NOT_YOURS/);
    expect(await errorOf(give(FIN, (await codeOf(c, 2)).code, "063 410 0002"))).toMatch(/not allowed/);
  });

  it("checks the customer type: New, Existing, Expired, All", async () => {
    const existing = await customerWithSale();
    const expired = await customerWithSale(true);
    const kinds: Record<string, string> = {};
    for (const k of ["new", "existing", "expired"]) {
      kinds[k] = await campaign(`Type ${k}`, 3, k);
      await allocate(SA, kinds[k], A, 3);
    }
    const card = async (k: string, seq: number) => (await codeOf(kinds[k], seq)).code;
    expect(await errorOf(give(A, await card("new", 1), existing))).toMatch(/VOUCHER_CUSTOMER_TYPE/);
    await give(A, await card("new", 1), "063 410 0050");
    expect(await errorOf(give(A, await card("existing", 1), "063 410 0051"))).toMatch(/VOUCHER_CUSTOMER_TYPE/);
    await give(A, await card("existing", 1), existing);
    expect(await errorOf(give(A, await card("expired", 1), existing))).toMatch(/VOUCHER_CUSTOMER_TYPE/);
    await give(A, await card("expired", 1), expired);
    // the voucher links to the customer found by phone
    const linked = await db.query<{ customer_id: string | null }>("select customer_id from public.vouchers where code = $1", [await card("expired", 1)]);
    expect(linked.rows[0].customer_id).toBeTruthy();
    await give(A, (await codeOf(c, 3)).code, existing); // "all" campaign: anyone
  });
});

describe("take back, cancel a handout, revoke", () => {
  let c = "";
  beforeAll(async () => {
    c = await campaign("Corrections test", 8);
    await allocate(SA, c, A, 5);
  });

  it("the Team Leader takes back unused cards (latest first) with a reason", async () => {
    expect(await errorOf(call(TL, "select public.voucher_take_back($1, $2, 2, '')", [c, A]))).toMatch(/VOUCHER_REASON/);
    expect(await errorOf(call(A, "select public.voucher_take_back($1, $2, 2, 'Agent left the team')", [c, A]))).toMatch(/not allowed/);
    expect((await call<{ n: number }>(TL, "select public.voucher_take_back($1, $2, 2, 'Agent left the team') as n", [c, A])).rows[0].n).toBe(2);
    const held = await db.query<{ seq: number }>("select seq from public.vouchers where campaign_id = $1 and agent_id = $2 order by seq", [c, A]);
    expect(held.rows.map((r) => r.seq)).toEqual([1, 2, 3]);
    expect(await errorOf(call(TL, "select public.voucher_take_back($1, $2, 9, 'Too many back')", [c, A]))).toMatch(/VOUCHER_NOT_ENOUGH/);
    // returned cards are the next to be allocated
    expect((await allocate(SA, c, B, 1)).rows[0]).toEqual({ first_seq: 4, last_seq: 4 });
  });

  it("the Team Leader cancels a wrong handout; the card goes back to the agent and the mistake is kept", async () => {
    const { code, id } = await codeOf(c, 1);
    await give(A, code, "063 410 0100", "Wrong Person");
    expect(await errorOf(call(A, "select public.voucher_cancel_handout($1, 'Wrong customer')", [id]))).toMatch(/not allowed/);
    await call(TL, "select public.voucher_cancel_handout($1, 'Wrong customer')", [id]);
    expect(await statusOf(id)).toEqual({ status: "allocated", agent_id: A, customer_phone: null, customer_name: null });
    const ev = (await db.query<{ details: { customer_name: string } }>(
      "select details from public.voucher_events where voucher_id = $1 and action = 'handout_cancelled'", [id])).rows[0];
    expect(ev.details.customer_name).toBe("Wrong Person");
    await give(A, code, "063 410 0100", "Right Person"); // the same phone can now receive a card again
  });

  it("only Super Admin revokes, with a reason; a revoked card can never be used", async () => {
    const { code, id } = await codeOf(c, 2);
    expect(await errorOf(call(TL, "select public.voucher_revoke($1, 'Card lost in Burco')", [id]))).toMatch(/not allowed/);
    expect(await errorOf(call(SA, "select public.voucher_revoke($1, 'no')", [id]))).toMatch(/VOUCHER_REASON/);
    await call(SA, "select public.voucher_revoke($1, 'Card lost in Burco')", [id]);
    expect((await statusOf(id)).status).toBe("revoked");
    expect(await errorOf(give(A, code, "063 410 0101"))).toMatch(/VOUCHER_NOT_HELD/);
    expect(await errorOf(call(SA, "select public.voucher_revoke($1, 'Card lost again')", [id]))).toMatch(/VOUCHER_NOT_REVOCABLE/);
  });
});

describe("who sees what", () => {
  it("an agent sees only their own cards and campaigns; a Team Leader their team; anon nothing", async () => {
    const mine = await call<{ agent_id: string }>(A, "select agent_id from public.vouchers");
    expect(mine.rows.length).toBeGreaterThan(0);
    expect(mine.rows.every((r) => r.agent_id === A)).toBe(true);
    const bs = await call<{ agent_id: string }>(B, "select agent_id from public.vouchers");
    expect(bs.rows.every((r) => r.agent_id === B)).toBe(true);
    const team = await call<{ agent_id: string }>(TL, "select distinct agent_id from public.vouchers");
    expect(team.rows.map((r) => r.agent_id)).toEqual([A]);
    const campaigns = await call<{ name: string }>(B, "select name from public.voucher_campaigns order by name");
    expect(campaigns.rows.map((r) => r.name)).not.toContain("Type new");
    expect(await errorOf(call(A, "select * from public.voucher_campaign_summary()"))).toMatch(/not allowed/);
    expect(await errorOf(as(db, "anon", null, () => db.query("select * from public.vouchers")))).toMatch(/permission denied/);
  });

  it("My Vouchers counts and the per-agent table follow the same scope", async () => {
    const my = await call<{ name: string; holding: number; distributed: number }>(A,
      "select name, holding, distributed from public.voucher_my_campaigns() where name = 'Handout test'");
    expect(my.rows[0]).toMatchObject({ holding: 1, distributed: 2 });
    const c = (await db.query<{ id: string }>("select id from public.voucher_campaigns where name = 'Handout test'")).rows[0].id;
    expect((await call<{ agent_id: string }>(TL, "select agent_id from public.voucher_campaign_agents($1)", [c])).rows.map((r) => r.agent_id)).toEqual([A]);
    expect((await call(SA, "select agent_id from public.voucher_campaign_agents($1)", [c])).rows).toHaveLength(2);
    const people = await call<{ id: string }>(TL, "select id from public.voucher_allocatable_agents()");
    expect(people.rows.map((r) => r.id).sort()).toEqual([A, TL].sort());
    expect((await call<{ id: string }>(SA, "select id from public.voucher_allocatable_agents()")).rows.map((r) => r.id)).not.toContain(SA);
    expect(await errorOf(call(A, "select * from public.voucher_allocatable_agents()"))).toMatch(/not allowed/);
  });
});
