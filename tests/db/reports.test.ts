import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/**
 * Phase 15 — reports and exports (BRD §6.14, §9.2; SDD §14.3; UAT-18, UAT-28).
 * Sales are inserted directly (triggers off) in the current EAT month; identifiers are added so masking can be tested.
 */
let db: PGlite;

const SA = "f0000000-0000-4000-8000-000000000001"; // Super Admin
const TL = "f0000000-0000-4000-8000-000000000002"; // leads Team A
const AG1 = "f0000000-0000-4000-8000-000000000003"; // Team A
const AG2 = "f0000000-0000-4000-8000-000000000004"; // Team A
const TL2 = "f0000000-0000-4000-8000-000000000005"; // leads Team B
const AG3 = "f0000000-0000-4000-8000-000000000006"; // Team B (Berbera)
const FIN = "f0000000-0000-4000-8000-000000000007"; // Finance
const AUD = "f0000000-0000-4000-8000-000000000008"; // Auditor
const STK = "f0000000-0000-4000-8000-000000000009"; // Stock Officer
const FU = "f0000000-0000-4000-8000-000000000010"; // Follow-up Team

const ids: Record<string, string> = {};
type Row = Record<string, unknown>;
const call = <T extends Row = Row>(user: string | null, sql: string, params: unknown[] = []) =>
  as(db, user ? "authenticated" : "anon", user, () => db.query<T>(sql, params));
const one = async <T extends Row = Row>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];
const J = (p: Row) => JSON.stringify(p);

let phoneSeq = 5000000;
let indexSeq = 60000000;
async function insertSales(
  n: number,
  o: { agent: string; team: string; city?: string; branch?: string; product?: string; type?: string; amount?: number; status?: string; free?: boolean }
) {
  const city = o.city ?? "hargeisa";
  const product = o.product ?? "FTTA";
  for (let i = 0; i < n; i++) {
    const customer = (await db.query<{ id: string }>(
      "insert into public.customers (full_name, city_id, created_by) values ('Test Customer', $1, $2) returning id", [ids[city], o.agent])).rows[0].id;
    await db.query("insert into public.customer_identifiers (customer_id, kind, value, is_current) values ($1, 'phone', $2, true), ($1, 'index', $3, true)",
      [customer, `+25263${phoneSeq++}`, String(indexSeq++)]);
    const status = o.status ?? "approved";
    const approved = status === "approved" || status === "reversed";
    const amount = o.amount ?? 25;
    const free = o.free ?? false;
    await db.query(
      `insert into public.sales (client_request_id, customer_id, customer_name, agent_id, team_id, customer_type, product_id, plan_id,
         plan_price_id, unit_price, installation_fee, months_paid, free_month, amount_collected, city_id, district_id, area_text, branch_id, status,
         submitted_at, approved_at, approved_by)
       values ($1, $2, 'Test Customer', $3, $4, $5, $6, $7, $8, $9, 0, $10, $11, $12, $13, $14, 'Market', $15, $16, now(),
         ${approved ? "now()" : "null"}, ${approved ? `'${SA}'` : "null"})`,
      [randomUUID(), customer, o.agent, ids[o.team], o.type ?? "new", ids[product], ids[`plan_${product}`], ids[`price_${product}`],
        free ? amount / 2 : amount, free ? 2 : 1, free, amount, ids[city], ids[`district_${city}`], ids[o.branch ?? (city === "hargeisa" ? "hq" : "berberaBranch")], status]);
  }
}

const summary = (user: string, p: Row, group = "total", free = false) =>
  call<{ key: string; label: string; units: number; revenue: string; new_units: number; retention_units: number; free_month_units: number }>(
    user, "select * from public.report_sales_summary($1::jsonb, $2, $3)", [J(p), group, free]).then((q) => q.rows);
const figures = (user: string, p: Row) =>
  call<{ bucket: string; dim: string; units: number; revenue: string }>(user, "select bucket, dim, units, revenue from public.dashboard_figures($1::jsonb)", [J(p)])
    .then((q) => q.rows.find((r) => r.bucket === "period" && r.dim === "total") ?? { units: 0, revenue: "0" });

beforeAll(async () => {
  db = await createTestDatabase();
  const id = async (sql: string, p: unknown[] = []) => (await db.query<{ id: string }>(sql, p)).rows[0].id;
  ids.hargeisa = await id("select id from public.cities where name = 'Hargeisa'");
  ids.berbera = await id("select id from public.cities where name = 'Berbera'");
  ids.hq = await id("select id from public.branches where name = 'HQ' and city_id = $1", [ids.hargeisa]);
  ids.berberaBranch = await id("select id from public.branches where city_id = $1 order by name limit 1", [ids.berbera]);
  ids.district_hargeisa = await id("insert into public.districts (city_id, name) values ($1, '26 June') returning id", [ids.hargeisa]);
  ids.district_berbera = await id("insert into public.districts (city_id, name) values ($1, 'Port') returning id", [ids.berbera]);
  for (const code of ["FTTA", "FTTH", "FTTB", "LTE"]) {
    ids[code] = await id("select id from public.products where code = $1", [code]);
    const r = (await db.query<{ plan: string; price: string }>(
      "select pl.id as plan, pp.id as price from public.plans pl join public.plan_prices pp on pp.plan_id = pl.id where pl.product_id = $1 limit 1", [ids[code]])).rows[0];
    ids[`plan_${code}`] = r.plan;
    ids[`price_${code}`] = r.price;
  }
  for (const [user, role, city] of [
    [SA, "super_admin", "hargeisa"], [TL, "team_leader", "hargeisa"], [AG1, "agent", "hargeisa"], [AG2, "agent", "hargeisa"],
    [TL2, "team_leader", "berbera"], [AG3, "agent", "berbera"], [FIN, "finance", "hargeisa"], [AUD, "auditor", "hargeisa"],
    [STK, "stock_officer", "hargeisa"], [FU, "follow_up", "hargeisa"],
  ] as const) {
    await createUser(db, { id: user, type: role === "agent" ? "temporary" : "permanent", otpVerified: true, fullName: `Person ${user.slice(-2)}` });
    await db.query("insert into public.user_roles (user_id, role_key) values ($1, $2)", [user, role]);
    await db.query("update public.user_profiles set city_id = $2 where id = $1", [user, ids[city]]);
  }
  ids.teamA = await id("insert into public.teams (name, city_id, team_leader_id) values ('Team A', $1, $2) returning id", [ids.hargeisa, TL]);
  ids.teamB = await id("insert into public.teams (name, city_id, team_leader_id) values ('Team B', $1, $2) returning id", [ids.berbera, TL2]);
  await db.query("insert into public.team_members (user_id, team_id) values ($1, $3), ($2, $3), ($4, $5)", [AG1, AG2, ids.teamA, AG3, ids.teamB]);

  await db.exec("set session_replication_role = replica");
  await insertSales(5, { agent: AG1, team: "teamA" });
  await insertSales(2, { agent: AG1, team: "teamA", product: "FTTH", type: "retention", amount: 30 });
  await insertSales(3, { agent: AG2, team: "teamA", product: "LTE", amount: 20 });
  await insertSales(1, { agent: AG2, team: "teamA", free: true, amount: 50 });
  await insertSales(4, { agent: AG3, team: "teamB", city: "berbera" });
  await insertSales(1, { agent: AG1, team: "teamA", status: "pending_approval" });
  await insertSales(1, { agent: AG1, team: "teamA", status: "rejected" });
  await insertSales(1, { agent: AG3, team: "teamB", city: "berbera", status: "reversed" });
  await db.query("insert into public.audit_events (rule_code, actor_id, attempted_values) values ('DUP_PHONE', $1, $2)", [AG1, J({ phone: "+252634445556", full_name: "X" })]);
  const router = await id("select id from public.stock_items where code = 'WIFI_ROUTER'");
  await db.query("insert into public.stock_movements (movement_type, item_id, quantity, to_location_id) values ('receipt', $1, 10, app.location_of('central'))", [router]);
  for (const team of [ids.teamA, ids.teamB]) {
    await db.query("insert into public.stock_movements (movement_type, item_id, quantity, to_location_id) values ('transfer_in', $1, 5, (select id from public.stock_locations where team_id = $2))", [router, team]);
  }
  await db.exec("set session_replication_role = origin");
}, 60_000);

describe("report totals equal dashboard totals for the same filters (UAT-18 gate)", () => {
  it("this month, nationwide and by city, for Super Admin", async () => {
    for (const p of [{ period: "month" }, { period: "month", city_id: ids.berbera }, { period: "month", product_id: ids.LTE }]) {
      const [total] = await summary(SA, p);
      const dash = await figures(SA, p);
      expect(total.units, JSON.stringify(p)).toBe(dash.units);
      expect(Number(total.revenue)).toBe(Number(dash.revenue));
    }
    expect((await summary(SA, { period: "month" }))[0]).toMatchObject({ units: 15, new_units: 13, retention_units: 2, free_month_units: 1 });
  });

  it("this week (date basis) equals the dashboard's week", async () => {
    const [total] = await summary(SA, { period: "week" });
    expect(total.units).toBe((await figures(SA, { period: "week" })).units);
  });

  it("for a Team Leader the report covers only their team, like their dashboard", async () => {
    const [total] = await summary(TL, { period: "month" });
    expect(total.units).toBe(11);
    expect(total.units).toBe((await figures(TL, { period: "month" })).units);
  });

  it("groups add up to the total (city, branch, product, plan, agent, month)", async () => {
    for (const g of ["city", "branch", "product", "plan", "agent", "month"]) {
      const rows = await summary(SA, { period: "month" }, g);
      expect(rows.reduce((s, r) => s + r.units, 0), g).toBe(15);
      expect(rows.every((r) => r.label), g).toBe(true);
    }
    expect((await summary(SA, { period: "month", plan_id: ids.plan_LTE }))[0].units).toBe(3);
  });

  it("free-month report counts only free-month sales", async () => {
    expect((await summary(SA, { period: "month" }, "agent", true))).toMatchObject([{ key: AG2, units: 1, free_month_units: 1 }]);
  });
});

describe("periods (FR-REP-01, FR-REP-05)", () => {
  const period = (p: Row) => one<{ basis: string; from_date: string; to_date: string; from_month: string | null; to_month: string | null }>(
    "select basis, from_date::text, to_date::text, from_month::text, to_month::text from app.report_period($1::jsonb)", [J(p)]);

  it("quarter, six months and year around the chosen month; custom dates; future months refused", async () => {
    expect(await period({ period: "quarter", at: "2026-05-01" })).toEqual({ basis: "month", from_date: "2026-04-01", to_date: "2026-06-30", from_month: "2026-04-01", to_month: "2026-06-01" });
    expect(await period({ period: "half", at: "2026-08-01" })).toEqual({ basis: "month", from_date: "2026-07-01", to_date: "2026-12-31", from_month: "2026-07-01", to_month: "2026-12-01" });
    expect(await period({ period: "year", at: "2026-03-01" })).toMatchObject({ from_month: "2026-01-01", to_month: "2026-12-01" });
    expect(await period({ period: "month", at: "2026-02-01" })).toMatchObject({ from_date: "2026-02-01", to_date: "2026-02-28" });
    expect(await period({ period: "custom", from: "2026-01-10", to: "2026-01-20" })).toMatchObject({ basis: "date", from_date: "2026-01-10" });
    expect(await errorOf(period({ period: "month", at: "2999-01-01" }))).toMatch(/PERIOD_INVALID/);
    expect(await errorOf(period({ period: "decade" }))).toMatch(/PERIOD_INVALID/);
  });
});

describe("who may open which report (UAT-28 gate: permissions)", () => {
  const catalogue = (user: string) => call<{ report: string; can_export: boolean }>(user, "select * from public.report_catalogue()").then((q) => q.rows);

  it("each role gets only its reports", async () => {
    // KoboToolbox surveys (T-50): reports.read + surveys.read — Super Admin only at release (D-51).
    // Vouchers (V5, T-58): reports.read + vouchers.read wider than own — Super Admin and Team Leaders (their team).
    // Leads (L4, T-62): reports.read + leads.read wider than own (or a Branch Manager's branch) — Super Admin, Team Leaders.
    expect((await catalogue(SA)).map((r) => r.report)).toEqual(["sales", "classification", "agents", "free_month", "refunds", "follow_up", "stock", "audit", "leave", "surveys", "vouchers", "leads", "export_log"]);
    expect((await catalogue(AUD)).length).toBe(9); // every report except Leave (Super Admin only, Phase 17)
    expect((await catalogue(FIN)).map((r) => r.report)).toEqual(["sales", "classification", "agents", "free_month", "refunds", "follow_up", "stock"]);
    expect((await catalogue(STK)).map((r) => r.report)).toEqual(["stock"]);
    expect((await catalogue(TL)).map((r) => r.report)).toEqual(["sales", "classification", "agents", "free_month", "refunds", "follow_up", "stock", "vouchers", "leads"]);
    expect(await catalogue(AG1)).toEqual([]);
    expect(await catalogue(FU)).toEqual([]);
  });

  it("calling a report without its permission is refused, by any role and by anon", async () => {
    expect(await errorOf(summary(STK, { period: "month" }))).toMatch(/not allowed/);
    expect(await errorOf(summary(AG1, { period: "month" }))).toMatch(/not allowed/);
    expect(await errorOf(call(FIN, "select * from public.report_audit('{}'::jsonb)"))).toMatch(/not allowed/);
    expect(await errorOf(call(TL, "select * from public.report_export_log('{}'::jsonb)"))).toMatch(/not allowed/);
    expect(await errorOf(call(FU, "select * from public.report_follow_up('{}'::jsonb)"))).toMatch(/not allowed/);
    expect(await errorOf(as(db, "anon", null, () => db.query("select * from public.report_sales_summary('{}'::jsonb)")))).toMatch(/permission denied/);
  });
});

describe("masking of phone and Index (SDD §23.2)", () => {
  const rows = (user: string) =>
    call<{ phone: string; index_number: string; agent: string }>(user, "select phone, index_number, agent from public.report_sales_rows($1::jsonb)", [J({ period: "month" })])
      .then((q) => q.rows);

  it("Finance sees masked values; Super Admin, Auditor and the Team Leader (own team) see them in full", async () => {
    const fin = await rows(FIN);
    expect(fin.length).toBe(15);
    expect(fin.every((r) => r.phone.startsWith("••••") && r.index_number.startsWith("••••"))).toBe(true);
    for (const user of [SA, AUD, TL]) expect((await rows(user)).every((r) => /^\+252\d+$/.test(r.phone) && /^\d{8}$/.test(r.index_number)), user).toBe(true);
    expect((await rows(TL)).length).toBe(11);
  });

  it("audit attempts mask phone and Index for anyone without full customer access", async () => {
    const audit = (await call<{ attempted: Row }>(AUD, "select attempted from public.report_audit($1::jsonb)", [J({ period: "month" })])).rows;
    expect(audit[0].attempted).toMatchObject({ phone: "+252634445556" });
    await db.query("update public.role_permissions set scope = 'team' where role_key = 'auditor' and permission_key = 'customers.read'");
    const masked = (await call<{ attempted: Row }>(AUD, "select attempted from public.report_audit($1::jsonb)", [J({ period: "month" })])).rows;
    expect(masked[0].attempted).toMatchObject({ phone: "••••556", full_name: "X" });
    await db.query("update public.role_permissions set scope = 'all' where role_key = 'auditor' and permission_key = 'customers.read'");
  });
});

describe("other catalogue reports", () => {
  it("customer classification: New vs Retention with follow-up outcomes", async () => {
    const r = (await call<{ customer_type: string; units: number }>(SA, "select customer_type, units from public.report_classification($1::jsonb)", [J({ period: "month" })])).rows;
    expect(r).toEqual([{ customer_type: "new", units: 13 }, { customer_type: "retention", units: 2 }]);
  });

  it("agent performance: rank, product mix and a band only for a single month", async () => {
    const month = (await call<{ agent_id: string; units: number; ftth: number; band: string | null; rank: number }>(
      SA, "select agent_id, units, ftth, band, rank from public.report_agents($1::jsonb)", [J({ period: "month" })])).rows;
    expect(month.find((r) => r.agent_id === AG1)).toMatchObject({ units: 7, ftth: 2, band: "underperforming", rank: 1 });
    const quarter = (await call<{ band: string | null }>(SA, "select band from public.report_agents($1::jsonb)", [J({ period: "quarter" })])).rows;
    expect(quarter.every((r) => r.band === null)).toBe(true);
    expect((await call<{ agent_id: string }>(TL2, "select agent_id from public.report_agents($1::jsonb)", [J({ period: "month" })])).rows.map((r) => r.agent_id).sort())
      .toEqual([TL2, AG3].sort());
  });

  it("stock reconciliation: the Stock Officer sees every location", async () => {
    const r = (await call<{ location: string }>(STK, "select location from public.report_stock($1::jsonb)", [J({ period: "month" })])).rows;
    expect(r.map((x) => x.location)).toEqual(expect.arrayContaining(["Central Store", "Team A", "Team B"]));
    const tl = (await call<{ location: string }>(TL, "select distinct location from public.report_stock($1::jsonb)", [J({ period: "month" })])).rows;
    expect(tl.map((x) => x.location)).toEqual(["Team A"]);
  });
});

describe("export log (FR-REP-04; UAT-28 gate: exports logged)", () => {
  const log = (user: string, report: string, format = "csv", rows = 5) =>
    call<{ id: string }>(user, "select public.log_export($1, $2, $3::jsonb, $4) as id", [report, format, J({ period: "month" }), rows]);

  it("records who exported what, when, with which filters and how many rows", async () => {
    await log(SA, "sales", "xlsx", 16);
    const r = await one("select user_id, report, format, filters, row_count from public.export_log order by created_at desc limit 1");
    expect(r).toEqual({ user_id: SA, report: "sales", format: "xlsx", filters: { period: "month" }, row_count: 16 });
  });

  it("only people allowed to export that report may log (and so download) it", async () => {
    await log(STK, "stock");
    await log(TL, "sales");
    await log(FIN, "refunds");
    expect(await errorOf(log(STK, "sales"))).toMatch(/not allowed/);
    expect(await errorOf(log(FIN, "audit"))).toMatch(/not allowed/);
    expect(await errorOf(log(AG1, "sales"))).toMatch(/not allowed/);
    expect(await errorOf(log(FU, "follow_up"))).toMatch(/not allowed/);
    expect(await errorOf(log(SA, "sales", "docx"))).toMatch(/EXPORT_INVALID/);
    await log(SA, "sales", "pdf", 2000); // D-45: PDF allowed too
  });

  it("the log cannot be changed, and only Auditor / Super Admin read all of it", async () => {
    for (const user of [SA, AUD, FIN]) {
      expect(await errorOf(call(user, "update public.export_log set row_count = 0")), user).toMatch(/permission denied/);
      expect(await errorOf(call(user, "insert into public.export_log (user_id, report, format, row_count) values ($1, 'sales', 'csv', 1)", [user])), user).toMatch(/permission denied/);
    }
    expect(await errorOf(db.query("delete from public.export_log"))).toMatch(/append-only|cannot/i);
    const total = (await one<{ n: number }>("select count(*)::int as n from public.export_log")).n;
    expect((await call<{ n: number }>(AUD, "select count(*)::int as n from public.export_log")).rows[0].n).toBe(total);
    expect((await call<{ user_id: string }>(FIN, "select user_id from public.export_log")).rows.every((r) => r.user_id === FIN)).toBe(true);
    expect((await call<Row>(AUD, "select * from public.report_export_log($1::jsonb)", [J({ period: "month" })])).rows.length).toBe(total);
  });
});

describe("volume (UAT-28 gate: 3× expected volume)", () => {
  it("3× a month's expected sales (2,760) are listed page by page in a few seconds", async () => {
    await db.exec("set session_replication_role = replica");
    await db.query(
      `with c as (
         insert into public.customers (full_name, city_id, created_by)
         select 'Bulk Customer', $1, $2 from generate_series(1, 2760) returning id)
       insert into public.sales (client_request_id, customer_id, customer_name, agent_id, team_id, customer_type, product_id, plan_id,
         plan_price_id, unit_price, installation_fee, months_paid, amount_collected, city_id, district_id, area_text, branch_id, status,
         submitted_at, approved_at, approved_by)
       select gen_random_uuid(), c.id, 'Bulk Customer', $2, $3, 'new', $4, $5, $6, 25, 0, 1, 25, $1, $7, 'Market', $8, 'approved', now(), now(), $9 from c`,
      [ids.hargeisa, AG2, ids.teamA, ids.FTTA, ids.plan_FTTA, ids.price_FTTA, ids.district_hargeisa, ids.hq, SA]);
    await db.exec("set session_replication_role = origin");
    const started = Date.now();
    let fetched = 0;
    for (let offset = 0; ; offset += 1000) {
      const page = (await call(SA, "select sale_id from public.report_sales_rows($1::jsonb) limit 1000 offset $2", [J({ period: "month" }), offset])).rows;
      fetched += page.length;
      if (page.length < 1000) break;
    }
    expect(fetched).toBe(2760 + 15);
    expect(Date.now() - started).toBeLessThan(30_000);
    expect((await summary(SA, { period: "month" }))[0].units).toBe(2775);
  }, 120_000);
});
