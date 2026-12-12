import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/** Voucher Management V1 — campaigns and voucher generation (owner spec 11 Dec 2026, D-58, T-54). Made-up data only. */
let db: PGlite;

const SA = "f4000000-0000-4000-8000-000000000001"; // Super Admin
const AG = "f4000000-0000-4000-8000-000000000002"; // Sales Agent
const VM = "f4000000-0000-4000-8000-000000000003"; // Auditor given vouchers.manage for this test (not Super Admin)

type Row = Record<string, unknown>;
const call = <T extends Row = Row>(user: string | null, sql: string, params: unknown[] = []) =>
  as(db, user ? "authenticated" : "anon", user, () => db.query<T>(sql, params));
const J = (p: Row) => JSON.stringify(p);
let typeId = "";

const create = (user: string | null, p: Row) => call<{ id: string }>(user, "select public.voucher_campaign_create($1::jsonb) as id", [J(p)]);
const campaign = (name: string, quantity: number, extra: Row = {}) => ({
  name, quantity, customer_type: "new", voucher_type_id: typeId, start_date: "2027-03-01", expiry_date: "2027-04-30", ...extra,
});
const summary = async (id: string) =>
  (await call<Row>(SA, "select * from public.voucher_campaign_summary() where campaign_id = $1", [id])).rows[0];

beforeAll(async () => {
  db = await createTestDatabase();
  for (const [user, role] of [[SA, "super_admin"], [AG, "agent"], [VM, "auditor"]] as const) {
    await createUser(db, { id: user, type: role === "agent" ? "temporary" : "permanent", otpVerified: true, fullName: `Person ${user.slice(-2)}` });
    await db.query("insert into public.user_roles (user_id, role_key) values ($1, $2)", [user, role]);
  }
  await db.query("insert into public.role_permissions (role_key, permission_key, scope) values ('auditor', 'vouchers.manage', 'all'), ('auditor', 'vouchers.read', 'all')");
  typeId = (await db.query<{ id: string }>("select id from public.voucher_types where code = 'pay2_get1'")).rows[0].id;
}, 60_000);

describe("creating a campaign generates exactly the approved quantity", () => {
  it("300 vouchers, each with a unique code and QR identity", async () => {
    const id = (await create(SA, campaign("Ramadan Promotion 2027", 300))).rows[0].id;
    const v = await db.query<{ n: number; codes: number; qrs: number; seqs: number }>(
      "select count(*)::int as n, count(distinct code)::int as codes, count(distinct qr_token)::int as qrs, max(seq)::int as seqs from public.vouchers where campaign_id = $1", [id]);
    expect(v.rows[0]).toEqual({ n: 300, codes: 300, qrs: 300, seqs: 300 });
    const sample = (await db.query<{ code: string }>("select code from public.vouchers where campaign_id = $1 limit 1", [id])).rows[0].code;
    expect(sample).toMatch(/^SG-[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    expect(await summary(id)).toMatchObject({ approved: 300, generated: 300, unallocated: 300, allocated: 0, distributed: 0, redeemed: 0, remaining: 300 });
  });

  it("refuses a missing or wrong quantity, a duplicate name, an end before the start, and an inactive offer", async () => {
    expect(await errorOf(create(SA, campaign("No quantity", 0)))).toMatch(/VOUCHER_QUANTITY/);
    expect(await errorOf(create(SA, { ...campaign("No quantity 2", 5), quantity: null }))).toMatch(/VOUCHER_QUANTITY/);
    expect(await errorOf(create(SA, campaign("Too many", 50001)))).toMatch(/VOUCHER_QUANTITY/);
    expect(await errorOf(create(SA, campaign("Ramadan Promotion 2027", 5)))).toMatch(/VOUCHER_NAME_TAKEN/);
    expect(await errorOf(create(SA, campaign("Backwards", 5, { expiry_date: "2027-02-01" })))).toMatch(/VOUCHER_INVALID/);
    const off = (await db.query<{ id: string }>("insert into public.voucher_types (code, name, is_active) values ('old_offer', 'Old offer', false) returning id")).rows[0].id;
    expect(await errorOf(create(SA, campaign("Old offer campaign", 5, { voucher_type_id: off })))).toMatch(/VOUCHER_TYPE/);
  });

  it("a campaign can be for all customers; an unknown customer type is refused", async () => {
    const id = (await create(SA, campaign("All customers offer", 2, { customer_type: "all" }))).rows[0].id;
    expect(await summary(id)).toMatchObject({ customer_type: "all", generated: 2 });
    expect(await errorOf(create(SA, campaign("Wrong type", 2, { customer_type: "vip" })))).toBeTruthy();
  });

  it("never generates more than the approved quantity, even when asked directly", async () => {
    const id = (await create(SA, campaign("Small one", 3))).rows[0].id;
    expect(await errorOf(db.query("select app.voucher_generate($1, 4)", [id]))).toMatch(/VOUCHER_OVER_QUANTITY/);
    expect((await db.query<{ n: number }>("select app.voucher_generate($1, 3) as n", [id])).rows[0].n).toBe(0);
    expect((await summary(id)).generated).toBe(3);
  });
});

describe("raising the quantity", () => {
  it("needs Super Admin and a reason; it is recorded and the new vouchers are generated", async () => {
    const id = (await create(SA, campaign("Eid Offer 2027", 10))).rows[0].id;
    expect(await errorOf(call(SA, "select public.voucher_campaign_increase($1, 15, '')", [id]))).toMatch(/VOUCHER_REASON/);
    expect(await errorOf(call(SA, "select public.voucher_campaign_increase($1, 8, 'Smaller please')", [id]))).toMatch(/VOUCHER_QUANTITY/);
    expect(await errorOf(call(VM, "select public.voucher_campaign_increase($1, 15, 'More demand in Burco')", [id]))).toMatch(/not allowed/);
    expect((await call<{ n: number }>(SA, "select public.voucher_campaign_increase($1, 15, 'More demand in Burco') as n", [id])).rows[0].n).toBe(5);
    expect(await summary(id)).toMatchObject({ approved: 15, generated: 15 });
    const log = (await db.query<Row>("select from_quantity, to_quantity, reason, changed_by from public.voucher_quantity_changes where campaign_id = $1", [id])).rows;
    expect(log).toEqual([{ from_quantity: 10, to_quantity: 15, reason: "More demand in Burco", changed_by: SA }]);
    expect(await errorOf(db.query("delete from public.voucher_quantity_changes"))).toBeTruthy();
    expect(await errorOf(db.query("delete from public.vouchers where campaign_id = $1", [id]))).toBeTruthy();
  });
});

describe("who can do what", () => {
  it("agents and anon cannot create, read or change campaigns", async () => {
    expect(await errorOf(create(AG, campaign("Agent campaign", 5)))).toMatch(/not allowed/);
    expect(await errorOf(create(null, campaign("Anon campaign", 5)))).toMatch(/permission denied/);
    expect((await call(AG, "select * from public.vouchers")).rows).toEqual([]);
    expect((await call(AG, "select * from public.voucher_campaigns")).rows).toEqual([]);
    expect(await errorOf(call(AG, "select * from public.voucher_campaign_summary()"))).toMatch(/not allowed/);
    expect(await errorOf(call(SA, "update public.vouchers set status = 'redeemed'"))).toMatch(/permission denied/);
  });

  it("terms (customer type, offer) can change only while no voucher has left stock; name and dates any time", async () => {
    const id = (await create(SA, campaign("Terms test", 2))).rows[0].id;
    await call(SA, "select public.voucher_campaign_update($1, $2::jsonb)", [id, J({ customer_type: "expired", expiry_date: "2027-05-31" })]);
    expect(await summary(id)).toMatchObject({ customer_type: "expired" });
    await db.query("update public.vouchers set status = 'allocated', agent_id = $2 where campaign_id = $1 and seq = 1", [id, AG]);
    expect(await errorOf(call(SA, "select public.voucher_campaign_update($1, $2::jsonb)", [id, J({ customer_type: "new" })]))).toMatch(/VOUCHER_TERMS_LOCKED/);
    await call(SA, "select public.voucher_campaign_update($1, $2::jsonb)", [id, J({ name: "Terms test renamed" })]);
    expect(await summary(id)).toMatchObject({ name: "Terms test renamed", allocated: 1, unallocated: 1 });
  });

  it("offers (voucher types) are managed in Settings by Super Admin", async () => {
    const tid = (await call<{ id: string }>(SA, "select public.voucher_type_save(null, 'double_data', 'Double Data for 1 Month', true) as id")).rows[0].id;
    expect(tid).toBeTruthy();
    expect(await errorOf(call(SA, "select public.voucher_type_save(null, 'double_data', 'Again', true)"))).toMatch(/VOUCHER_TYPE_TAKEN/);
    expect(await errorOf(call(AG, "select public.voucher_type_save(null, 'agent_offer', 'Agent offer', true)"))).toMatch(/not allowed/);
  });
});
