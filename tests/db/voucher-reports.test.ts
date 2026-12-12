import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/** Voucher Management V5 — dashboards and reports (D-58, T-58). Made-up data only. */
let db: PGlite;

const SA = "f7000000-0000-4000-8000-000000000001"; // Super Admin
const TL = "f7000000-0000-4000-8000-000000000002"; // Team Leader of agent A
const A = "f7000000-0000-4000-8000-000000000003"; // agent (team)
const B = "f7000000-0000-4000-8000-000000000004"; // agent (no team)
const BS = "f7000000-0000-4000-8000-000000000005"; // Branch Staff at HQ
const BM = "f7000000-0000-4000-8000-000000000006"; // Branch Manager at HQ
const BM2 = "f7000000-0000-4000-8000-000000000007"; // Branch Manager at West
const FIN = "f7000000-0000-4000-8000-000000000008"; // Finance (reports, no vouchers)

type Row = Record<string, unknown>;
const call = <T extends Row = Row>(user: string | null, sql: string, params: unknown[] = []) =>
  as(db, user ? "authenticated" : "anon", user, () => db.query<T>(sql, params));
const ids: Record<string, string> = {};

let phoneSeq = 6000000;
const nextPhone = () => `063${phoneSeq++}`;

async function campaign(name: string, quantity = 10) {
  return (await call<{ id: string }>(SA, "select public.voucher_campaign_create($1::jsonb) as id", [JSON.stringify({
    name, quantity, customer_type: "all", voucher_type_id: ids.offer, start_date: "2026-12-01", expiry_date: "2027-06-30",
  })])).rows[0].id;
}
async function handOut(c: string, agent = A, phone = nextPhone()) {
  const r = (await call<{ first_seq: number }>(SA, "select * from public.voucher_allocate($1, $2, 1)", [c, agent])).rows[0];
  const card = (await db.query<{ id: string; code: string; seq: number }>(
    "select id, code, seq from public.vouchers where campaign_id = $1 and seq = $2", [c, r.first_seq])).rows[0];
  await call(agent, "select public.voucher_distribute($1, 'Report Customer', $2, $3)", [card.code, phone, ids.hargeisa]);
  return { ...card, phone };
}
const attempt = (user: string, voucher: string, phone: string, branch: string | null = null) =>
  call<{ r: Record<string, unknown> }>(user, "select public.voucher_redeem_attempt($1, $2, $3) as r", [voucher, phone, branch]).then((x) => x.rows[0].r);
const verify = (user: string, input: string) => call(user, "select public.voucher_verify($1)", [input]);
const branchBoard = (user: string, branch: string | null = null) =>
  call<{ r: Record<string, unknown> }>(user, "select public.voucher_branch_dashboard(current_date - 30, current_date + 1, $1) as r", [branch])
    .then((x) => x.rows[0].r);

beforeAll(async () => {
  db = await createTestDatabase();
  const id = async (sql: string, p: unknown[] = []) => (await db.query<{ id: string }>(sql, p)).rows[0].id;
  ids.hargeisa = await id("select id from public.cities where name = 'Hargeisa'");
  ids.hq = await id("select id from public.branches where name = 'HQ' and city_id = $1", [ids.hargeisa]);
  ids.west = await id("insert into public.branches (name, city_id) values ('Report West', $1) returning id", [ids.hargeisa]);
  ids.district = await id("insert into public.districts (city_id, name) values ($1, 'Report District') returning id", [ids.hargeisa]);
  ids.plan = await id("select pl.id from public.plans pl join public.products p on p.id = pl.product_id where p.code = 'FTTH' and pl.name = 'SO-Home'");
  ids.offer = await id("select id from public.voucher_types where code = 'pay2_get1'");
  const people: [string, string[]][] = [
    [SA, ["super_admin"]], [TL, ["team_leader"]], [A, ["agent"]], [B, ["agent"]], [BS, ["branch_staff"]],
    [BM, ["branch_manager"]], [BM2, ["branch_manager"]], [FIN, ["finance"]],
  ];
  for (const [user, roles] of people) {
    await createUser(db, { id: user, type: roles.includes("agent") ? "temporary" : "permanent", otpVerified: true, fullName: `Person ${user.slice(-2)}` });
    for (const role of roles) await db.query("insert into public.user_roles (user_id, role_key) values ($1, $2)", [user, role]);
    await db.query("update public.user_profiles set city_id = $2 where id = $1", [user, ids.hargeisa]);
  }
  const team = await id("insert into public.teams (name, city_id, team_leader_id) values ('Report Team', $1, $2) returning id", [ids.hargeisa, TL]);
  await db.query("insert into public.team_members (user_id, team_id) values ($1, $2)", [A, team]);
  for (const [user, branch] of [[BS, ids.hq], [BM, ids.hq], [BM2, ids.west]]) {
    await call(SA, "select public.admin_set_user_branch($1, $2)", [user, branch]);
  }
}, 60_000);

describe("refused redemptions are recorded", () => {
  it("a wrong phone is refused, returned as an error and kept in the log with the reason and branch", async () => {
    const c = await campaign("Refusal test", 3);
    const card = await handOut(c);
    expect(await attempt(BS, card.id, "0639999999")).toEqual({ error: "VOUCHER_PHONE_MISMATCH" });
    expect(await attempt(BS, card.id, "12")).toEqual({ error: "INVALID_PHONE" });
    const log = await db.query<{ actor_id: string; entity_id: string; details: Row }>(
      "select actor_id, entity_id, details from public.activity_log where action = 'voucher.redeem_refused' order by details ->> 'reason'");
    expect(log.rows).toEqual([
      { actor_id: BS, entity_id: card.id, details: { reason: "phone_invalid", branch: ids.hq } },
      { actor_id: BS, entity_id: card.id, details: { reason: "phone_mismatch", branch: ids.hq } },
    ]);
    expect((await db.query<{ status: string }>("select status from public.vouchers where id = $1", [card.id])).rows[0].status).toBe("distributed");
    expect(await attempt(BS, card.id, card.phone)).toMatchObject({ code: card.code, branch: "HQ" });
  });

  it("the old redeem function cannot be called directly; people without the permission are refused and nothing is logged", async () => {
    expect(await errorOf(call(BS, "select public.voucher_redeem($1, '0630000000', null)", [randomUUID()]))).toMatch(/permission denied/);
    const before = (await db.query<{ n: number }>("select count(*)::int as n from public.activity_log where action = 'voucher.redeem_refused'")).rows[0].n;
    expect(await errorOf(attempt(A, randomUUID(), "0630000000"))).toMatch(/not allowed/);
    expect(await errorOf(as(db, "anon", null, () => db.query("select public.voucher_redeem_attempt($1, 'x', null)", [randomUUID()])))).toMatch(/permission denied/);
    const after = (await db.query<{ n: number }>("select count(*)::int as n from public.activity_log where action = 'voucher.redeem_refused'")).rows[0].n;
    expect(after).toBe(before);
  });
});

describe("branch dashboard", () => {
  it("counts checks, valid, rejected with reasons and redemptions; the confirmation check after redeeming is not counted", async () => {
    const c = await campaign("Branch board", 4);
    const card = await handOut(c);
    const before = await branchBoard(BS);
    await verify(BS, card.code); // valid
    await verify(BS, "SG-AAAAA-AAAAA"); // not found
    await attempt(BS, card.id, "0639999998"); // refused: wrong phone
    await attempt(BS, card.id, card.phone); // redeemed
    await verify(BS, card.code); // the confirmation screen: not counted
    const after = await branchBoard(BS);
    const diff = (k: string) => Number(after[k]) - Number(before[k]);
    expect([diff("checked"), diff("valid"), diff("rejected"), diff("refused"), diff("redeemed")]).toEqual([2, 1, 2, 1, 1]);
    expect(after.campaigns).toContainEqual({ campaign: "Branch board", checked: 1, redeemed: 1 });
    const reasons = Object.fromEntries((after.reasons as { reason: string; n: number }[]).map((r) => [r.reason, r.n]));
    expect(reasons.not_found).toBeGreaterThanOrEqual(1);
    expect(reasons.phone_mismatch).toBeGreaterThanOrEqual(1);
  });

  it("Branch Staff see their own work, a Branch Manager their branch, Super Admin every branch or one", async () => {
    const c = await campaign("Branch scope", 4);
    const one = await handOut(c);
    const two = await handOut(c);
    await attempt(BM, one.id, one.phone);
    await attempt(BM2, two.id, two.phone);
    const camp = async (user: string, branch: string | null = null) =>
      ((await branchBoard(user, branch)).campaigns as { campaign: string; redeemed: number }[]).find((x) => x.campaign === "Branch scope")?.redeemed ?? 0;
    expect(await camp(BS)).toBe(0); // not their redemption
    expect(await camp(BM)).toBe(1);
    expect(await camp(BM2)).toBe(1);
    expect(await camp(SA)).toBe(2);
    expect(await camp(SA, ids.west)).toBe(1);
    expect(await errorOf(branchBoard(BS, ids.west))).toMatch(/not allowed/);
    expect(await errorOf(branchBoard(A))).toMatch(/not allowed/);
    expect(await errorOf(call(BS, "select public.voucher_branch_dashboard(current_date - 500, current_date, null)"))).toMatch(/VOUCHER_INVALID/);
  });

  it("the redemptions download is logged for a Branch Manager and Super Admin only", async () => {
    await call(BM, "select public.voucher_redemptions_log_export('xlsx', '{\"month\":\"2026-12\"}'::jsonb, 3)");
    await call(SA, "select public.voucher_redemptions_log_export('csv', '{}'::jsonb, 0)");
    expect(await errorOf(call(BS, "select public.voucher_redemptions_log_export('csv', '{}'::jsonb, 1)"))).toMatch(/not allowed/);
    expect(await errorOf(call(BM, "select public.voucher_redemptions_log_export('pdf', '{}'::jsonb, 1)"))).toMatch(/EXPORT_INVALID/);
    const log = await db.query<{ user_id: string; format: string }>("select user_id, format from public.export_log where report = 'voucher_redemptions' order by created_at");
    expect(log.rows).toEqual([{ user_id: BM, format: "xlsx" }, { user_id: SA, format: "csv" }]);
    expect(await errorOf(call(BM, "insert into public.export_log (user_id, report, format, row_count) values ($1, 'voucher_redemptions', 'csv', 1)", [BM]))).toMatch(/permission denied/);
  });
});

describe("campaign dashboard", () => {
  let c = "";
  const cards: { id: string; code: string; seq: number; phone: string }[] = [];
  let sale = "";
  beforeAll(async () => {
    c = await campaign("Dashboard test", 10);
    cards.push(await handOut(c, A), await handOut(c, A), await handOut(c, B));
    await call(SA, "select * from public.voucher_allocate($1, $2, 2)", [c, A]); // 2 more with A, not handed out
    await attempt(BS, cards[0].id, cards[0].phone);
    await attempt(BS, cards[2].id, cards[2].phone);
    const r = (await call<{ r: { sale_id: string } }>(A, "select public.voucher_create_sale($1, $2::jsonb) as r", [cards[0].id, JSON.stringify({
      client_request_id: randomUUID(), full_name: "Report Customer", index: "62000001", district_id: ids.district, area: "Near the market",
      plan_id: ids.plan, months_paid: 1,
    })])).rows[0].r;
    sale = r.sale_id;
    // A print batch marked Printed holding the first two cards, and a cancelled one (not counted).
    const batch = async (status: string, vouchers: string[]) => {
      const b = (await db.query<{ id: string }>(
        `insert into public.voucher_print_batches (campaign_id, kind, personalised, design, layout, content, card_count, status, printed_at,
           printed_quantity, cancelled_at, cancel_reason, created_by)
         values ($1, 'original', false, '{}', '{}', '{}', $2::int, $3::text, case when $3::text = 'printed' then now() end,
           case when $3::text = 'printed' then $2::int end, case when $3::text = 'cancelled' then now() end,
           case when $3::text = 'cancelled' then 'Wrong artwork' end, $4) returning id`,
        [c, vouchers.length, status, SA])).rows[0];
      for (const [i, v] of vouchers.entries()) {
        await db.query("insert into public.voucher_print_items (batch_id, voucher_id, print_order) values ($1, $2, $3)", [b.id, v, i + 1]);
      }
    };
    await batch("printed", [cards[0].id, cards[1].id]);
    await batch("cancelled", [cards[2].id]);
  });

  it("shows printed, handed out and the sales from redeemed vouchers", async () => {
    const row = (await call<Row>(SA, "select * from public.voucher_campaign_dashboard($1)", [c])).rows;
    expect(row).toEqual([{ campaign_id: c, printed: 2, handed_out: 3, sales_pending: 1, sales_approved: 0, sales_open: 1, sales_missed: 0 }]);
    const all = (await call<Row>(SA, "select * from public.voucher_campaign_dashboard()")).rows;
    expect(all.some((r) => r.campaign_id === c)).toBe(true);
    expect((await call(TL, "select * from public.voucher_campaign_dashboard($1)", [c])).rows.length).toBe(1);
    expect(await errorOf(call(A, "select * from public.voucher_campaign_dashboard($1)", [c]))).toMatch(/not allowed/);
    expect(await errorOf(call(BS, "select * from public.voucher_campaign_dashboard($1)", [c]))).toMatch(/not allowed/);
  });

  it("breaks the campaign down by city, print batch and agent sales; a Team Leader counts only their team", async () => {
    expect((await call<Row>(SA, "select * from public.voucher_campaign_cities($1)", [c])).rows).toEqual([{ city: "Hargeisa", handed_out: 3, redeemed: 2 }]);
    expect((await call<Row>(TL, "select * from public.voucher_campaign_cities($1)", [c])).rows).toEqual([{ city: "Hargeisa", handed_out: 2, redeemed: 1 }]);
    const batches = (await call<Row>(SA, "select kind, status, card_count, printed_quantity, handed_out, redeemed from public.voucher_campaign_batches($1)", [c])).rows;
    expect(batches).toEqual([
      { kind: "original", status: "printed", card_count: 2, printed_quantity: 2, handed_out: 2, redeemed: 1 },
      { kind: "original", status: "cancelled", card_count: 1, printed_quantity: null, handed_out: 1, redeemed: 1 },
    ]);
    expect((await call<Row>(SA, "select * from public.voucher_campaign_agent_sales($1)", [c])).rows).toEqual([{ agent_id: A, sales: 1, sales_approved: 0 }]);
    expect((await call<Row>(TL, "select * from public.voucher_campaign_agent_sales($1)", [c])).rows.length).toBe(1);
    expect(await errorOf(call(A, "select * from public.voucher_campaign_cities($1)", [c]))).toMatch(/not allowed/);
    expect(await errorOf(call(A, "select * from public.voucher_campaign_agent_sales($1)", [c]))).toMatch(/not allowed/);
  });

  describe("the Vouchers report", () => {
    const p = () => JSON.stringify({ period: "month", campaign: c });

    it("is in the catalogue for Super Admin and Team Leaders, not for Finance or agents", async () => {
      const cat = (user: string) => call<{ report: string; can_export: boolean }>(user, "select * from public.report_catalogue()").then((r) => r.rows);
      expect((await cat(SA)).find((r) => r.report === "vouchers")).toEqual({ report: "vouchers", can_export: true });
      expect((await cat(TL)).find((r) => r.report === "vouchers")).toEqual({ report: "vouchers", can_export: true });
      expect((await cat(FIN)).some((r) => r.report === "vouchers")).toBe(false);
      expect((await cat(A)).some((r) => r.report === "vouchers")).toBe(false);
      expect(await errorOf(call(FIN, "select * from public.report_vouchers($1::jsonb, 'campaign')", [p()]))).toMatch(/not allowed/);
      expect(await errorOf(call(A, "select * from public.report_voucher_cards($1::jsonb)", [p()]))).toMatch(/not allowed/);
      expect(await errorOf(call(BM, "select * from public.report_voucher_cards($1::jsonb)", [p()]))).toMatch(/not allowed/);
    });

    it("totals by campaign keep issued, printed, handed out and redeemed apart", async () => {
      const rows = (await call<Row>(SA, "select * from public.report_vouchers($1::jsonb, 'campaign')", [p()])).rows;
      expect(rows).toEqual([{
        label: "Dashboard test", detail: "1 Dec 2026 – 30 Jun 2027", kind: null, cards: 10, printed: 2, in_stock: 5, with_agents: 2,
        handed_out: 3, redeemed: 2, active: 1, expired: 0, revoked: 0, sales: 1, sales_approved: 0,
      }]);
      const total = (await call<Row>(SA, "select label, cards from public.report_vouchers($1::jsonb, 'total')", [p()])).rows;
      expect(total).toEqual([{ label: null, cards: 10 }]);
      expect(await errorOf(call(SA, "select * from public.report_vouchers($1::jsonb, 'product')", [p()]))).toMatch(/PERIOD_INVALID/);
    });

    it("groups by agent, city, branch and print batch, with the rest under an empty label last", async () => {
      const by = (g: string, user = SA) => call<Row>(user, "select label, detail, kind, cards, redeemed from public.report_vouchers($1::jsonb, $2)", [p(), g]).then((r) => r.rows);
      expect(await by("agent")).toEqual([
        { label: "Person 03", detail: "Report Team", kind: null, cards: 4, redeemed: 1 },
        { label: "Person 04", detail: null, kind: null, cards: 1, redeemed: 1 },
        { label: null, detail: null, kind: null, cards: 5, redeemed: 0 },
      ]);
      expect(await by("branch")).toEqual([
        { label: "HQ", detail: "Hargeisa", kind: null, cards: 2, redeemed: 2 },
        { label: null, detail: null, kind: null, cards: 8, redeemed: 0 },
      ]);
      const batches = await by("batch");
      expect(batches.map((r) => [r.detail, r.kind, r.cards])).toEqual([["Dashboard test", "original", 2], [null, null, 8]]);
      expect(String(batches[0].label)).toMatch(/^#\d+$/);
      // A Team Leader: only their team's cards (agent A's four).
      expect(await by("agent", TL)).toEqual([{ label: "Person 03", detail: "Report Team", kind: null, cards: 4, redeemed: 1 }]);
    });

    it("one row per card: states, batches, redemption and sale; phone in full for Super Admin, masked for a Team Leader", async () => {
      const rows = (await call<Row>(SA, "select * from public.report_voucher_cards($1::jsonb)", [p()])).rows;
      expect(rows.length).toBe(10);
      const first = rows.find((r) => r.code === cards[0].code)!;
      expect(first).toMatchObject({
        campaign: "Dashboard test", state: "redeemed", agent: "Person 03", team: "Report Team", customer_name: "Report Customer",
        phone: `+252${cards[0].phone.slice(1)}`, city: "Hargeisa", printed: true, branch: "HQ", redeemed_by: "Person 05", sale_state: "pending",
      });
      expect(String(first.batches)).toMatch(/^#\d+$/);
      expect(rows.find((r) => r.code === cards[2].code)).toMatchObject({ printed: false, batches: null, sale_state: "open" });
      expect(rows.filter((r) => r.state === "unallocated").length).toBe(5);
      const tl = (await call<Row>(TL, "select code, phone from public.report_voucher_cards($1::jsonb)", [p()])).rows;
      expect(tl.length).toBe(4);
      expect(tl.find((r) => r.code === cards[1].code)?.phone).toBe(`063 ••• ${cards[1].phone.slice(-4)}`);
      void sale;
    });

    it("without a campaign, the period picks campaigns running in it; filters narrow the cards; an ended campaign shows Expired", async () => {
      const count = (q: Record<string, unknown>) =>
        call<{ n: number }>(SA, "select count(*)::int as n from public.report_voucher_cards($1::jsonb) where campaign = 'Dashboard test'", [JSON.stringify(q)])
          .then((r) => r.rows[0].n);
      expect(await count({ period: "custom", from: "2026-01-01", to: "2026-01-31" })).toBe(0);
      expect(await count({ period: "custom", from: "2026-12-01", to: "2026-12-05" })).toBe(10);
      expect(await count({ period: "month", campaign: c, agent_id: B })).toBe(1);
      expect(await count({ period: "month", campaign: c, branch_id: ids.hq })).toBe(2);
      expect(await count({ period: "month", campaign: c, city_id: ids.hargeisa })).toBe(3);
      expect(await errorOf(count({ period: "month", campaign: "not-a-uuid" }))).toMatch(/PERIOD_INVALID/);

      const ended = await campaign("Ended test", 2);
      await handOut(ended, A);
      await db.query("update public.voucher_campaigns set start_date = '2026-01-01', expiry_date = '2026-01-31' where id = $1", [ended]);
      const states = (await call<{ state: string }>(SA, "select state from public.report_voucher_cards($1::jsonb) order by seq",
        [JSON.stringify({ period: "month", campaign: ended })])).rows.map((r) => r.state);
      expect(states).toEqual(["expired", "expired"]);
    });

    it("exports are logged for those allowed; Finance is refused", async () => {
      await call(TL, "select public.log_export('vouchers', 'xlsx', $1::jsonb, 4)", [p()]);
      expect(await errorOf(call(FIN, "select public.log_export('vouchers', 'csv', $1::jsonb, 4)", [p()]))).toMatch(/not allowed/);
      expect((await db.query("select * from public.export_log where report = 'vouchers'")).rows.length).toBe(1);
    });
  });
});
