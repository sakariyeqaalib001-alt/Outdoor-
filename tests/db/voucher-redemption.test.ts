import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/** Voucher Management V4 — branch staff, redemption, undo, sale from a redeemed voucher (D-58, T-57). Made-up data only. */
let db: PGlite;

const SA = "f6000000-0000-4000-8000-000000000001"; // Super Admin
const TL = "f6000000-0000-4000-8000-000000000002"; // Team Leader of agent A
const A = "f6000000-0000-4000-8000-000000000003"; // agent (team)
const B = "f6000000-0000-4000-8000-000000000004"; // agent (no team)
const BS = "f6000000-0000-4000-8000-000000000005"; // Branch Staff at HQ
const BM = "f6000000-0000-4000-8000-000000000006"; // Branch Manager at HQ
const BM2 = "f6000000-0000-4000-8000-000000000007"; // Branch Manager at West
const NOB = "f6000000-0000-4000-8000-000000000008"; // Branch Staff without a branch
const BOTH = "f6000000-0000-4000-8000-000000000009"; // agent who is also Branch Staff at HQ

type Row = Record<string, unknown>;
const call = <T extends Row = Row>(user: string | null, sql: string, params: unknown[] = []) =>
  as(db, user ? "authenticated" : "anon", user, () => db.query<T>(sql, params));
const ids: Record<string, string> = {};

let phoneSeq = 5000000;
const nextPhone = () => `063${phoneSeq++}`;
let indexSeq = 61000000;

async function campaign(name: string, customerType = "all", dates = ["2026-12-01", "2027-06-30"], quantity = 20) {
  return (await call<{ id: string }>(SA, "select public.voucher_campaign_create($1::jsonb) as id", [JSON.stringify({
    name, quantity, customer_type: customerType, voucher_type_id: ids.offer, start_date: dates[0], expiry_date: dates[1],
  })])).rows[0].id;
}
/** Allocate the next card of a campaign to an agent and hand it to a new phone; returns the card. */
async function handOut(c: string, agent = A, phone = nextPhone()) {
  const r = (await call<{ first_seq: number }>(SA, "select * from public.voucher_allocate($1, $2, 1)", [c, agent])).rows[0];
  const card = (await db.query<{ id: string; code: string; qr_token: string }>(
    "select id, code, qr_token from public.vouchers where campaign_id = $1 and seq = $2", [c, r.first_seq])).rows[0];
  await call(agent, "select public.voucher_distribute($1, 'Voucher Customer', $2, $3)", [card.code, phone, ids.hargeisa]);
  return { ...card, phone };
}
const verify = (user: string, input: string) =>
  call<{ r: Record<string, unknown> }>(user, "select public.voucher_verify($1) as r", [input]).then((x) => x.rows[0].r);
/** Redeem through voucher_redeem_attempt (V5): a refusal comes back as {error}, thrown here so errorOf sees the code. */
const redeem = async (user: string, voucher: string, phone: string, branch: string | null = null) => {
  const r = (await call<{ r: Record<string, unknown> }>(user, "select public.voucher_redeem_attempt($1, $2, $3) as r", [voucher, phone, branch])).rows[0].r;
  if (typeof r?.error === "string") throw new Error(r.error);
  return r;
};
const reverse = (user: string, voucher: string, reason = "Redeemed by mistake") =>
  call(user, "select public.voucher_redemption_reverse($1, $2)", [voucher, reason]);
const statusOf = async (id: string) =>
  (await db.query<Row>("select status, redeemed_branch_id, redeemed_by from public.vouchers where id = $1", [id])).rows[0];
const saleInput = (overrides: Record<string, unknown> = {}) => ({
  client_request_id: randomUUID(), full_name: "Voucher Customer", index: String(indexSeq++), district_id: ids.district,
  area: "Near the market", plan_id: ids.plan, months_paid: 1, ...overrides,
});
const voucherSale = (user: string, voucher: string, input: Record<string, unknown>) =>
  call<{ r: Record<string, unknown> }>(user, "select public.voucher_create_sale($1, $2::jsonb) as r", [voucher, JSON.stringify(input)])
    .then((x) => x.rows[0].r);

beforeAll(async () => {
  db = await createTestDatabase();
  const id = async (sql: string, p: unknown[] = []) => (await db.query<{ id: string }>(sql, p)).rows[0].id;
  ids.hargeisa = await id("select id from public.cities where name = 'Hargeisa'");
  ids.hq = await id("select id from public.branches where name = 'HQ' and city_id = $1", [ids.hargeisa]);
  ids.west = await id("insert into public.branches (name, city_id) values ('Voucher West', $1) returning id", [ids.hargeisa]);
  ids.closed = await id("insert into public.branches (name, city_id, is_active) values ('Closed Branch', $1, false) returning id", [ids.hargeisa]);
  ids.district = await id("insert into public.districts (city_id, name) values ($1, 'Redemption District') returning id", [ids.hargeisa]);
  ids.plan = await id("select pl.id from public.plans pl join public.products p on p.id = pl.product_id where p.code = 'FTTH' and pl.name = 'SO-Home'");
  ids.offer = await id("select id from public.voucher_types where code = 'pay2_get1'");
  const people: [string, string[]][] = [
    [SA, ["super_admin"]], [TL, ["team_leader"]], [A, ["agent"]], [B, ["agent"]], [BS, ["branch_staff"]],
    [BM, ["branch_manager"]], [BM2, ["branch_manager"]], [NOB, ["branch_staff"]], [BOTH, ["agent", "branch_staff"]],
  ];
  for (const [user, roles] of people) {
    await createUser(db, { id: user, type: roles.includes("agent") ? "temporary" : "permanent", otpVerified: true, fullName: `Person ${user.slice(-2)}` });
    for (const role of roles) await db.query("insert into public.user_roles (user_id, role_key) values ($1, $2)", [user, role]);
    await db.query("update public.user_profiles set city_id = $2 where id = $1", [user, ids.hargeisa]);
  }
  const team = await id("insert into public.teams (name, city_id, team_leader_id) values ('Redemption Team', $1, $2) returning id", [ids.hargeisa, TL]);
  await db.query("insert into public.team_members (user_id, team_id) values ($1, $2)", [A, team]);
  for (const [user, branch] of [[BS, ids.hq], [BM, ids.hq], [BM2, ids.west], [BOTH, ids.hq]]) {
    await call(SA, "select public.admin_set_user_branch($1, $2)", [user, branch]);
  }
}, 60_000);

describe("branch staff and their branch", () => {
  it("adds the two roles and their permissions; Super Admin holds both new permissions", async () => {
    const roles = await db.query<{ key: string }>("select key from public.roles where key like 'branch_%' order by sort_order");
    expect(roles.rows.map((r) => r.key)).toEqual(["branch_staff", "branch_manager"]);
    const grants = await db.query<{ role_key: string; permission_key: string; scope: string }>(
      "select role_key, permission_key, scope from public.role_permissions where permission_key in ('vouchers.redeem', 'vouchers.reverse') order by 1, 2");
    expect(grants.rows).toEqual([
      { role_key: "branch_manager", permission_key: "vouchers.redeem", scope: "own" },
      { role_key: "branch_manager", permission_key: "vouchers.reverse", scope: "own" },
      { role_key: "branch_staff", permission_key: "vouchers.redeem", scope: "own" },
      { role_key: "super_admin", permission_key: "vouchers.redeem", scope: "all" },
      { role_key: "super_admin", permission_key: "vouchers.reverse", scope: "all" },
    ]);
  });

  it("only users.manage sets a branch; it must be active; people read only their own", async () => {
    expect(await errorOf(call(TL, "select public.admin_set_user_branch($1, $2)", [NOB, ids.hq]))).toMatch(/not allowed/);
    expect(await errorOf(call(SA, "select public.admin_set_user_branch($1, $2)", [NOB, ids.closed]))).toMatch(/BRANCH_NOT_FOUND/);
    expect(await errorOf(as(db, "anon", null, () => db.query("select public.admin_set_user_branch($1, $2)", [NOB, ids.hq])))).toMatch(/permission denied/);
    const own = await call<{ branch_id: string }>(BS, "select branch_id from public.user_branches");
    expect(own.rows).toEqual([{ branch_id: ids.hq }]);
    expect((await call(A, "select * from public.user_branches")).rows).toEqual([]);
    expect((await call(SA, "select * from public.user_branches")).rows.length).toBe(4);
    expect(await errorOf(call(SA, "insert into public.user_branches (user_id, branch_id) values ($1, $2)", [NOB, ids.hq]))).toMatch(/permission denied/);
  });
});

describe("checking a voucher", () => {
  let c = "";
  beforeAll(async () => { c = await campaign("Verify test"); });

  it("finds a card by its QR identity or its typed code and says whether it can be used", async () => {
    const card = await handOut(c);
    const byQr = await verify(BS, card.qr_token);
    expect(byQr).toMatchObject({ found: true, code: card.code, verdict: "valid", customer_name: "Voucher Customer", my_branch: ids.hq, choose_branch: false });
    expect(byQr.phone_masked).toBe(`063 ••• ${card.phone.slice(-4)}`);
    const typed = card.code.toLowerCase().replace(/-/g, " ");
    expect((await verify(BS, typed)).id).toBe(card.id);
    expect(await verify(BS, "SG-AAAAA-AAAAA")).toEqual({ found: false });
    expect((await verify(SA, card.code)).choose_branch).toBe(true);
  });

  it("a card still with the agent is not valid and shows no customer", async () => {
    const r = (await call<{ first_seq: number }>(SA, "select * from public.voucher_allocate($1, $2, 1)", [c, A])).rows[0];
    const code = (await db.query<{ code: string }>("select code from public.vouchers where campaign_id = $1 and seq = $2", [c, r.first_seq])).rows[0].code;
    expect(await verify(BS, code)).toMatchObject({ verdict: "not_given", customer_name: null, phone_masked: null });
  });

  it("agents, Team Leaders and signed-out visitors cannot check vouchers", async () => {
    expect(await errorOf(verify(A, "SG-AAAAA-AAAAA"))).toMatch(/not allowed/);
    expect(await errorOf(verify(TL, "SG-AAAAA-AAAAA"))).toMatch(/not allowed/);
    expect(await errorOf(as(db, "anon", null, () => db.query("select public.voucher_verify('x')")))).toMatch(/permission denied/);
  });
});

describe("redeeming", () => {
  let c = "";
  beforeAll(async () => { c = await campaign("Redeem test"); });

  it("needs the customer's phone, records branch, person and time, tells the agent, and works once", async () => {
    const card = await handOut(c);
    expect(await errorOf(redeem(BS, card.id, "0639999999"))).toMatch(/VOUCHER_PHONE_MISMATCH/);
    expect(await errorOf(redeem(BS, card.id, "12"))).toMatch(/INVALID_PHONE/);
    await redeem(BS, card.id, card.phone);
    expect(await statusOf(card.id)).toEqual({ status: "redeemed", redeemed_branch_id: ids.hq, redeemed_by: BS });
    expect(await errorOf(redeem(BM, card.id, card.phone))).toMatch(/VOUCHER_ALREADY_REDEEMED/);
    expect(await verify(BM, card.code)).toMatchObject({ verdict: "redeemed", redeemed_branch: "HQ" });
    const note = await db.query<{ data: Record<string, string> }>(
      "select data from public.notifications where user_id = $1 and kind = 'voucher_redeemed' and entity_id = $2", [A, card.id]);
    expect(note.rows[0].data).toMatchObject({ code: card.code, branch: "HQ", customer: "Voucher Customer" });
    const ev = await db.query<{ action: string }>("select action from public.voucher_events where voucher_id = $1 order by occurred_at", [card.id]);
    expect(ev.rows.map((e) => e.action)).toEqual(["allocated", "distributed", "redeemed"]);
  });

  it("branch staff need a branch, redeem only at their own; Super Admin picks one", async () => {
    const card = await handOut(c);
    expect(await errorOf(redeem(NOB, card.id, card.phone))).toMatch(/VOUCHER_NO_BRANCH/);
    expect(await errorOf(redeem(BS, card.id, card.phone, ids.west))).toMatch(/not allowed/);
    expect(await errorOf(redeem(SA, card.id, card.phone))).toMatch(/VOUCHER_NO_BRANCH/);
    await redeem(SA, card.id, card.phone, ids.west);
    expect((await statusOf(card.id)).redeemed_branch_id).toBe(ids.west);
    expect(await errorOf(redeem(A, card.id, card.phone))).toMatch(/not allowed/);
  });

  it("nobody redeems a card they handed out themselves", async () => {
    const card = await handOut(c, BOTH);
    expect(await errorOf(redeem(BOTH, card.id, card.phone))).toMatch(/VOUCHER_SELF/);
  });

  it("a campaign accepted at chosen branches only (Super Admin sets it)", async () => {
    const limited = await campaign("Limited branches");
    expect(await errorOf(call(BM, "select public.voucher_campaign_set_branches($1, false, $2)", [limited, [ids.west]]))).toMatch(/not allowed/);
    expect(await errorOf(call(SA, "select public.voucher_campaign_set_branches($1, false, '{}')", [limited]))).toMatch(/VOUCHER_BRANCHES/);
    expect(await errorOf(call(SA, "select public.voucher_campaign_set_branches($1, false, $2)", [limited, [ids.closed]]))).toMatch(/VOUCHER_BRANCHES/);
    await call(SA, "select public.voucher_campaign_set_branches($1, false, $2)", [limited, [ids.west]]);
    const card = await handOut(limited);
    expect(await verify(BS, card.code)).toMatchObject({ verdict: "wrong_branch", all_branches: false, branches: [{ id: ids.west, name: "Voucher West" }] });
    expect(await errorOf(redeem(BS, card.id, card.phone))).toMatch(/VOUCHER_WRONG_BRANCH/);
    await redeem(BM2, card.id, card.phone);
    await call(SA, "select public.voucher_campaign_set_branches($1, true, null)", [limited]);
    expect((await db.query("select * from public.voucher_campaign_branches where campaign_id = $1", [limited])).rows).toEqual([]);
  });

  it("checks the dates again, and that the customer still fits (a New voucher once the customer has bought)", async () => {
    const later = await campaign("Starts later", "all", ["2027-03-01", "2027-06-30"]);
    const early = await handOut(later);
    expect(await errorOf(redeem(BS, early.id, early.phone))).toMatch(/VOUCHER_NOT_STARTED/);

    const fresh = await campaign("New customers only", "new");
    const card = await handOut(fresh);
    // The customer buys before coming to the branch.
    await db.query("set session_replication_role = replica");
    const customer = (await db.query<{ id: string }>("insert into public.customers (full_name, city_id, created_by) values ('Voucher Customer', $1, $2) returning id", [ids.hargeisa, B])).rows[0].id;
    await db.query("insert into public.customer_identifiers (customer_id, kind, value, is_current) values ($1, 'phone', $2, true)", [customer, `+252${card.phone.slice(1)}`]);
    const price = (await db.query<{ id: string; product_id: string }>("select pp.id, pl.product_id from public.plan_prices pp join public.plans pl on pl.id = pp.plan_id where pl.id = $1 limit 1", [ids.plan])).rows[0];
    await db.query(
      `insert into public.sales (client_request_id, customer_id, customer_name, agent_id, customer_type, product_id, plan_id, plan_price_id,
         unit_price, installation_fee, months_paid, free_month, amount_collected, city_id, district_id, area_text, branch_id, status, approved_at, approved_by)
       values ($1, $2, 'Voucher Customer', $3, 'new', $4, $5, $6, 25, 0, 1, false, 25, $7, $8, 'Market', $9, 'approved', now(), $10)`,
      [randomUUID(), customer, B, price.product_id, ids.plan, price.id, ids.hargeisa, ids.district, ids.hq, SA]);
    await db.query("set session_replication_role = origin");
    expect((await verify(BS, card.code)).verdict).toBe("customer_type");
    expect(await errorOf(redeem(BS, card.id, card.phone))).toMatch(/VOUCHER_CUSTOMER_TYPE/);
  });
});

describe("undoing a redemption", () => {
  let c = "";
  beforeAll(async () => { c = await campaign("Undo test"); });

  it("Branch Manager of that branch or Super Admin, with a reason; the card goes back to the customer", async () => {
    const card = await handOut(c);
    await redeem(BS, card.id, card.phone);
    expect(await errorOf(reverse(BS, card.id))).toMatch(/not allowed/);
    expect(await errorOf(reverse(BM2, card.id))).toMatch(/not allowed/);
    expect(await errorOf(reverse(BM, card.id, "no"))).toMatch(/VOUCHER_REASON/);
    await reverse(BM, card.id);
    expect(await statusOf(card.id)).toEqual({ status: "distributed", redeemed_branch_id: null, redeemed_by: null });
    expect(await errorOf(reverse(SA, card.id))).toMatch(/VOUCHER_NOT_REDEEMED/);
    const ev = await db.query<{ action: string; reason: string }>(
      "select action, reason from public.voucher_events where voucher_id = $1 and action = 'redemption_reversed'", [card.id]);
    expect(ev.rows).toEqual([{ action: "redemption_reversed", reason: "Redeemed by mistake" }]);
    await redeem(BS, card.id, card.phone); // usable again
  });
});

describe("the redemptions list", () => {
  it("Branch Staff see their own, a Branch Manager their branch, Super Admin every branch", async () => {
    const c = await campaign("List test");
    const one = await handOut(c);
    const two = await handOut(c);
    const three = await handOut(c);
    await redeem(BS, one.id, one.phone);
    await redeem(BM, two.id, two.phone);
    await redeem(BM2, three.id, three.phone);
    const list = (user: string) => call<{ code: string; can_reverse: boolean; sale_state: string }>(user,
      "select code, can_reverse, sale_state from public.voucher_redemptions(current_date - 30, current_date + 1) where campaign = 'List test'")
      .then((r) => r.rows);
    expect((await list(BS)).map((r) => r.code)).toEqual([one.code]);
    expect((await list(BS))[0]).toMatchObject({ can_reverse: false, sale_state: "open" });
    expect((await list(BM)).map((r) => r.code).sort()).toEqual([one.code, two.code].sort());
    expect((await list(BM)).every((r) => r.can_reverse)).toBe(true);
    expect((await list(BM2)).map((r) => r.code)).toEqual([three.code]);
    expect((await list(SA)).length).toBe(3);
    expect(await errorOf(list(A))).toMatch(/not allowed/);
  });
});

describe("registering the sale from a redeemed voucher", () => {
  let c = "";
  beforeAll(async () => { c = await campaign("Sale test", "new"); });

  it("fills New Sale from the voucher; only the agent who handed it out; one live sale; no Free month; branch fixed", async () => {
    const card = await handOut(c);
    expect(await errorOf(call(A, "select public.voucher_sale_prefill($1)", [card.id]))).toMatch(/VOUCHER_NOT_REDEEMED/);
    await redeem(BS, card.id, card.phone);
    const pre = (await call<{ p: Record<string, unknown> }>(A, "select public.voucher_sale_prefill($1) as p", [card.id])).rows[0].p;
    expect(pre).toMatchObject({ code: card.code, customer_type: "new", branch_id: ids.hq, branch: "HQ", phone: `+252${card.phone.slice(1)}`, index: null });
    expect(await errorOf(call(B, "select public.voucher_sale_prefill($1)", [card.id]))).toMatch(/VOUCHER_NOT_YOURS/);

    const input = saleInput({ customer_type: "retention", phone: "0631111111", branch_id: ids.west, free_month: true, months_paid: 2 });
    const r = await voucherSale(A, card.id, input);
    expect(r).toMatchObject({ status: "ok", sale_status: "pending_approval", existing: false });
    const sale = (await db.query<Row>("select customer_type, branch_id, free_month, months_paid from public.sales where id = $1", [r.sale_id])).rows[0];
    expect(sale).toEqual({ customer_type: "new", branch_id: ids.hq, free_month: false, months_paid: 2 });
    const phone = (await db.query<{ value: string }>(
      "select ci.value from public.customer_identifiers ci join public.sales s on s.customer_id = ci.customer_id where s.id = $1 and ci.kind = 'phone'", [r.sale_id])).rows[0];
    expect(phone.value).toBe(`+252${card.phone.slice(1)}`);
    expect((await db.query("select * from public.voucher_sales where voucher_id = $1", [card.id])).rows.length).toBe(1);

    expect((await voucherSale(A, card.id, input)).sale_id).toBe(r.sale_id); // the same form again
    expect(await errorOf(voucherSale(A, card.id, saleInput()))).toMatch(/VOUCHER_SALE_EXISTS/);
    expect(await errorOf(reverse(BM, card.id))).toMatch(/VOUCHER_HAS_SALE/);
    expect((await call<{ state: string; sale_id: string }>(A, "select state, sale_id from public.voucher_my_redeemed() where voucher_id = $1", [card.id])).rows[0])
      .toEqual({ state: "pending", sale_id: r.sale_id });
    // The sale's link is visible to those who see the sale, not to others.
    expect((await call(TL, "select * from public.voucher_sales where sale_id = $1", [r.sale_id])).rows.length).toBe(1);
    expect((await call(B, "select * from public.voucher_sales where sale_id = $1", [r.sale_id])).rows.length).toBe(0);

    // Rejected: the agent may register it again before the deadline.
    await call(TL, "select public.reject_sale($1, 'Wrong plan chosen')", [r.sale_id]);
    expect((await call<{ state: string }>(A, "select state from public.voucher_my_redeemed() where voucher_id = $1", [card.id])).rows[0].state).toBe("open");
    const again = await voucherSale(A, card.id, saleInput());
    expect(again).toMatchObject({ status: "ok", existing: false });
  });

  it("after the last day of the redemption month the sale can no longer be registered", async () => {
    const card = await handOut(c);
    await redeem(BS, card.id, card.phone);
    await db.query("set session_replication_role = replica");
    await db.query("update public.vouchers set redeemed_at = redeemed_at - interval '40 days' where id = $1", [card.id]);
    await db.query("set session_replication_role = origin");
    expect(await errorOf(voucherSale(A, card.id, saleInput()))).toMatch(/VOUCHER_SALE_DEADLINE/);
    expect((await call<{ state: string }>(A, "select state from public.voucher_my_redeemed() where voucher_id = $1", [card.id])).rows[0].state).toBe("missed");
  });

  it("nobody else can register it, and nothing can be written directly", async () => {
    const card = await handOut(c);
    await redeem(BS, card.id, card.phone);
    expect(await errorOf(voucherSale(B, card.id, saleInput()))).toMatch(/VOUCHER_NOT_YOURS/);
    expect(await errorOf(voucherSale(BS, card.id, saleInput()))).toMatch(/not allowed/);
    expect(await errorOf(call(A, "insert into public.voucher_sales (sale_id, voucher_id, created_by) values ($1, $2, $3)", [randomUUID(), card.id, A]))).toMatch(/permission denied/);
    expect(await errorOf(call(BS, "update public.vouchers set status = 'redeemed' where id = $1", [card.id]))).toMatch(/permission denied/);
    expect(await errorOf(db.query("delete from public.voucher_sales"))).toBeTruthy();
  });
});
