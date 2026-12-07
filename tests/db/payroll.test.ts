import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/**
 * Phase 16 — payroll (BRD §6.9; SDD §15; D-46; UAT-10, 11, 23, 31, 40, 41, 46).
 * The main fixture is the owner's November 2026 payroll sheet: 35 people, their units per product, New / Retention,
 * revenue, pay rule and ZAAD number. The system must produce the same Incentive, Salary and Gross Pay on every row and
 * the same totals ($1,135.00 / $3,376.92 / $4,511.92).
 */
let db: PGlite;

const SA = "a1000000-0000-4000-8000-000000000901";
const FIN = "a1000000-0000-4000-8000-000000000902";
const AUD = "a1000000-0000-4000-8000-000000000903";
const STK = "a1000000-0000-4000-8000-000000000904";
const TL = "a1000000-0000-4000-8000-000000000905";

type Row = Record<string, unknown>;
const call = <T extends Row = Row>(user: string | null, sql: string, params: unknown[] = []) =>
  as(db, user ? "authenticated" : "anon", user, () => db.query<T>(sql, params));
const one = async <T extends Row = Row>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];

type Person = {
  no: number; name: string; group: string; rule: "permanent" | "hargeisa" | "regional" | "fttb";
  ftta: number; fttb: number; ftth: number; lte: number; nu: number; ru: number; revenue: number;
  incentive: number; salary: number | null; gross: number; zaad: string | null; start?: string;
};
const H = "OutdoorSalesHargeisa", B = "OutdoorSalesBorama", F = "OutdoorFTTBHargeisa", E = "OutdoorSalesBerbera";
// The November 2026 sheet, row by row (sheet row numbers kept in `no`).
const NOVEMBER: Person[] = [
  { no: 1, name: "CABDISAMAD MAXAMUD CABDI", group: H, rule: "hargeisa", ftta: 10, fttb: 0, ftth: 5, lte: 0, nu: 11, ru: 4, revenue: 350, incentive: 75, salary: 100, gross: 175, zaad: "3033802" },
  { no: 2, name: "FARHAN AADAN CABDI", group: H, rule: "hargeisa", ftta: 14, fttb: 0, ftth: 7, lte: 0, nu: 15, ru: 6, revenue: 590, incentive: 105, salary: 100, gross: 205, zaad: "4765274" },
  { no: 3, name: "SUHAYB GULED CABDI", group: H, rule: "hargeisa", ftta: 4, fttb: 0, ftth: 1, lte: 0, nu: 4, ru: 1, revenue: 120, incentive: 0, salary: 100, gross: 100, zaad: "636529220" },
  { no: 4, name: "CAWO XAASHI IBRAHIM", group: H, rule: "hargeisa", ftta: 0, fttb: 0, ftth: 7, lte: 0, nu: 7, ru: 0, revenue: 160, incentive: 0, salary: 100, gross: 100, zaad: "637055837" },
  { no: 5, name: "ABDIRAHMAN YASSIN EIGE", group: H, rule: "hargeisa", ftta: 16, fttb: 1, ftth: 0, lte: 0, nu: 11, ru: 6, revenue: 390, incentive: 85, salary: 100, gross: 185, zaad: "4089303" },
  { no: 6, name: "MUKHTAR HASSAN ALI", group: H, rule: "hargeisa", ftta: 9, fttb: 6, ftth: 5, lte: 0, nu: 20, ru: 0, revenue: 640, incentive: 100, salary: 100, gross: 200, zaad: "3279880" },
  { no: 7, name: "NIMCO FOOSI MAXAMED", group: H, rule: "hargeisa", ftta: 9, fttb: 0, ftth: 2, lte: 0, nu: 9, ru: 2, revenue: 245, incentive: 0, salary: 100, gross: 100, zaad: "637631365" },
  { no: 9, name: "SHARMAARKE CABDI XIRSI", group: H, rule: "hargeisa", ftta: 5, fttb: 0, ftth: 0, lte: 0, nu: 3, ru: 2, revenue: 100, incentive: 0, salary: 100, gross: 100, zaad: "6261380" },
  { no: 10, name: "AMIN XASAN", group: H, rule: "hargeisa", ftta: 10, fttb: 0, ftth: 6, lte: 0, nu: 13, ru: 3, revenue: 435, incentive: 80, salary: 100, gross: 180, zaad: "4825734" },
  { no: 11, name: "ABOKOR MAXAMED YUSUF", group: H, rule: "hargeisa", ftta: 15, fttb: 0, ftth: 3, lte: 0, nu: 17, ru: 1, revenue: 420, incentive: 90, salary: 100, gross: 190, zaad: "4115961" },
  { no: 12, name: "MAXAMUD XASAN MAHDI", group: H, rule: "hargeisa", ftta: 11, fttb: 3, ftth: 2, lte: 0, nu: 15, ru: 1, revenue: 360, incentive: 80, salary: 100, gross: 180, zaad: "3929821" },
  { no: 13, name: "Kaltuun", group: H, rule: "hargeisa", ftta: 0, fttb: 0, ftth: 0, lte: 0, nu: 0, ru: 0, revenue: 0, incentive: 0, salary: 100, gross: 100, zaad: "3934491" },
  { no: 14, name: "Hoodo Abdulahi Ibrahim", group: H, rule: "hargeisa", ftta: 0, fttb: 0, ftth: 0, lte: 0, nu: 0, ru: 0, revenue: 0, incentive: 0, salary: 100, gross: 100, zaad: "4879988" },
  { no: 15, name: "Raadiya", group: H, rule: "hargeisa", ftta: 0, fttb: 0, ftth: 0, lte: 0, nu: 0, ru: 0, revenue: 0, incentive: 0, salary: 100, gross: 100, zaad: "6832724" },
  { no: 16, name: "Guuled Ali", group: H, rule: "permanent", ftta: 5, fttb: 1, ftth: 5, lte: 0, nu: 11, ru: 0, revenue: 295, incentive: 0, salary: null, gross: 0, zaad: null },
  { no: 17, name: "KHALID MAXAMED AADAM", group: H, rule: "permanent", ftta: 20, fttb: 0, ftth: 2, lte: 0, nu: 20, ru: 2, revenue: 655, incentive: 35, salary: null, gross: 35, zaad: "6097470" },
  { no: 18, name: "YAXYE CADBI", group: H, rule: "permanent", ftta: 16, fttb: 0, ftth: 5, lte: 0, nu: 15, ru: 6, revenue: 500, incentive: 30, salary: null, gross: 30, zaad: "3347884" },
  { no: 19, name: "CABDIQANI CUMAR", group: H, rule: "hargeisa", ftta: 10, fttb: 0, ftth: 0, lte: 0, nu: 9, ru: 1, revenue: 220, incentive: 0, salary: 100, gross: 100, zaad: "6314363" },
  { no: 20, name: "CABDISAMAD AADAN MAXAMED", group: H, rule: "hargeisa", ftta: 4, fttb: 0, ftth: 0, lte: 0, nu: 4, ru: 0, revenue: 80, incentive: 0, salary: 100, gross: 100, zaad: "3236294" },
  { no: 21, name: "Siciid ISMAIL", group: H, rule: "permanent", ftta: 25, fttb: 3, ftth: 3, lte: 0, nu: 24, ru: 7, revenue: 805, incentive: 80, salary: null, gross: 80, zaad: "3861878" },
  { no: 22, name: "Abdirashi", group: B, rule: "regional", ftta: 21, fttb: 1, ftth: 0, lte: 0, nu: 16, ru: 6, revenue: 520, incentive: 110, salary: 100, gross: 210, zaad: "4156944" },
  { no: 23, name: "Mohamed Ciise", group: B, rule: "permanent", ftta: 1, fttb: 0, ftth: 1, lte: 0, nu: 2, ru: 0, revenue: 60, incentive: 0, salary: null, gross: 0, zaad: null },
  { no: 24, name: "Abubakar dahir xuseen", group: B, rule: "regional", ftta: 7, fttb: 0, ftth: 0, lte: 0, nu: 4, ru: 3, revenue: 180, incentive: 35, salary: 100, gross: 135, zaad: "4528085" },
  { no: 25, name: "Maxamed Abdi", group: B, rule: "regional", ftta: 5, fttb: 0, ftth: 2, lte: 0, nu: 6, ru: 1, revenue: 165, incentive: 35, salary: 100, gross: 135, zaad: "634523791" },
  { no: 26, name: "C/raxman Osman cabdaliahi", group: F, rule: "fttb", ftta: 0, fttb: 6, ftth: 0, lte: 0, nu: 5, ru: 1, revenue: 195, incentive: 0, salary: 200, gross: 200, zaad: "8780671" },
  { no: 27, name: "Maxamed Abdi A/lahi", group: F, rule: "fttb", ftta: 0, fttb: 2, ftth: 0, lte: 0, nu: 2, ru: 0, revenue: 50, incentive: 0, salary: 200, gross: 200, zaad: "4473045" },
  { no: 28, name: "Cabdiqaadir muse warsame", group: F, rule: "fttb", ftta: 2, fttb: 1, ftth: 0, lte: 0, nu: 3, ru: 0, revenue: 65, incentive: 0, salary: 200, gross: 200, zaad: "4108866" },
  { no: 29, name: "Suhayb Cabdisamed Cabdilahi", group: F, rule: "fttb", ftta: 0, fttb: 1, ftth: 0, lte: 0, nu: 1, ru: 0, revenue: 25, incentive: 0, salary: 200, gross: 200, zaad: "4892348" },
  { no: 30, name: "Adirsaq", group: E, rule: "regional", ftta: 6, fttb: 0, ftth: 0, lte: 0, nu: 4, ru: 2, revenue: 150, incentive: 30, salary: 76.92, gross: 106.92, zaad: "3202742", start: "2026-11-08" },
  { no: 31, name: "Amina", group: E, rule: "regional", ftta: 6, fttb: 0, ftth: 0, lte: 0, nu: 5, ru: 1, revenue: 150, incentive: 30, salary: 100, gross: 130, zaad: "4991215" },
  { no: 32, name: "Adnan", group: E, rule: "regional", ftta: 3, fttb: 0, ftth: 0, lte: 0, nu: 3, ru: 0, revenue: 75, incentive: 15, salary: 100, gross: 115, zaad: "633907934" },
  { no: 33, name: "Mahmuud", group: E, rule: "regional", ftta: 6, fttb: 0, ftth: 0, lte: 0, nu: 5, ru: 1, revenue: 150, incentive: 30, salary: 100, gross: 130, zaad: "637679799" },
  { no: 34, name: "Warda", group: E, rule: "regional", ftta: 8, fttb: 0, ftth: 0, lte: 0, nu: 5, ru: 3, revenue: 190, incentive: 40, salary: 100, gross: 140, zaad: "4586557" },
  { no: 35, name: "Sakariye Saleeban", group: E, rule: "regional", ftta: 4, fttb: 0, ftth: 0, lte: 0, nu: 4, ru: 0, revenue: 100, incentive: 20, salary: 100, gross: 120, zaad: "4876835" },
  { no: 37, name: "Maxamed", group: E, rule: "regional", ftta: 6, fttb: 0, ftth: 0, lte: 0, nu: 5, ru: 1, revenue: 150, incentive: 30, salary: 100, gross: 130, zaad: "634689422" },
];
const idOf = (no: number) => `b1000000-0000-4000-8000-${String(100000 + no).padStart(12, "0")}`;
const NOV = "2026-11-01";
const ids: Record<string, string> = {};

async function addSales(agent: string, team: string | null, city: string, counts: Person, when = "2026-11-15 10:00:00+03") {
  const units: { code: string; type: string }[] = [];
  const total = counts.ftta + counts.fttb + counts.ftth + counts.lte;
  let newLeft = counts.nu;
  for (const [code, n] of [["FTTA", counts.ftta], ["FTTB", counts.fttb], ["FTTH", counts.ftth], ["LTE", counts.lte]] as const) {
    for (let i = 0; i < n; i++) units.push({ code, type: newLeft-- > 0 ? "new" : "retention" });
  }
  const cents = Math.round(counts.revenue * 100);
  const each = total ? Math.floor(cents / total) : 0;
  const sales: string[] = [];
  for (let i = 0; i < units.length; i++) {
    const amount = (i === units.length - 1 ? cents - each * (units.length - 1) : each) / 100;
    const c = (await db.query<{ id: string }>("insert into public.customers (full_name, city_id, created_by) values ('Customer', $1, $2) returning id", [ids[city], agent])).rows[0].id;
    const s = await db.query<{ id: string }>(
      `insert into public.sales (client_request_id, customer_id, customer_name, agent_id, team_id, customer_type, product_id, plan_id, plan_price_id,
         unit_price, installation_fee, months_paid, amount_collected, city_id, district_id, area_text, branch_id, status, submitted_at, approved_at, approved_by)
       values ($1, $2, 'Customer', $3, $4, $5, $6, $7, $8, $9, 0, 1, $9, $10, $11, 'Market', $12, 'approved', $13, $13, $14) returning id`,
      [randomUUID(), c, agent, team, units[i].type, ids[units[i].code], ids[`plan_${units[i].code}`], ids[`price_${units[i].code}`], amount, ids[city],
        ids[`district_${city}`], ids[`branch_${city}`], when, SA]);
    sales.push(s.rows[0].id);
  }
  return sales;
}

const calc = (user: string, month = NOV) => call(user, "select public.payroll_calculate($1)", [month]);
const lines = (user: string, month = NOV) =>
  call<{ user_id: string; line_no: number; full_name: string; group_name: string; pay_rule: string; ftta: number; fttb: number; ftth: number; lte: number;
    grand_total: number; new_units: number; retention_units: number; revenue: string; incentive: string; base_salary: string | null; gross: string;
    days_worked: number | null; zaad_number: string | null; adjustments: string; missing_profile: boolean; mismatch: boolean; on_hold: boolean }>(
    user, "select l.* from public.payroll_lines l join public.payroll_runs r on r.id = l.run_id where r.month = $1 order by l.line_no", [month]).then((q) => q.rows);

beforeAll(async () => {
  db = await createTestDatabase();
  const id = async (sql: string, p: unknown[] = []) => (await db.query<{ id: string }>(sql, p)).rows[0].id;
  for (const [key, name] of [["hargeisa", "Hargeisa"], ["borama", "Borama"], ["berbera", "Berbera"]] as const) {
    ids[key] = await id("select id from public.cities where name = $1", [name]);
    ids[`branch_${key}`] = await id("select id from public.branches where city_id = $1 order by name limit 1", [ids[key]]);
    ids[`district_${key}`] = await id("insert into public.districts (city_id, name) values ($1, 'Center') returning id", [ids[key]]);
  }
  for (const code of ["FTTA", "FTTB", "FTTH", "LTE"]) {
    ids[code] = await id("select id from public.products where code = $1", [code]);
    const r = (await db.query<{ plan: string; price: string }>(
      "select pl.id as plan, pp.id as price from public.plans pl join public.plan_prices pp on pp.plan_id = pl.id where pl.product_id = $1 limit 1", [ids[code]])).rows[0];
    ids[`plan_${code}`] = r.plan;
    ids[`price_${code}`] = r.price;
  }
  for (const [user, role] of [[SA, "super_admin"], [FIN, "finance"], [AUD, "auditor"], [STK, "stock_officer"], [TL, "team_leader"]] as const) {
    await createUser(db, { id: user, type: "permanent", otpVerified: true, fullName: role });
    await db.query("insert into public.user_roles (user_id, role_key) values ($1, $2)", [user, role]);
  }
  ids.teamH = await id("insert into public.teams (name, city_id, team_leader_id) values ('Hargeisa A', $1, $2) returning id", [ids.hargeisa, TL]);
  const groups = Object.fromEntries((await db.query<{ id: string; name: string }>("select id, name from public.payroll_groups")).rows.map((g) => [g.name, g.id]));

  const cityOf = (p: Person) => (p.group === B ? "borama" : p.group === E ? "berbera" : "hargeisa");
  for (const p of NOVEMBER) {
    const uid = idOf(p.no);
    await createUser(db, { id: uid, type: p.rule === "permanent" ? "permanent" : "temporary", otpVerified: true, fullName: p.name });
    await db.query("insert into public.user_roles (user_id, role_key) values ($1, 'agent')", [uid]);
    await db.query("update public.user_profiles set city_id = $2, start_date = $3 where id = $1", [uid, ids[cityOf(p)], p.start ?? "2026-01-01"]);
    if (cityOf(p) === "hargeisa") await db.query("insert into public.team_members (user_id, team_id) values ($1, $2)", [uid, ids.teamH]);
  }
  await db.exec("set session_replication_role = replica");
  for (const p of NOVEMBER) await addSales(idOf(p.no), cityOf(p) === "hargeisa" ? ids.teamH : null, cityOf(p), p);
  await db.exec("set session_replication_role = origin");
  for (const p of NOVEMBER) {
    await call(SA, "select public.save_payroll_profile($1::jsonb)", [JSON.stringify({
      user_id: idOf(p.no), effective_month: "2026-01-01", pay_rule: p.rule, group_id: groups[p.group], zaad_number: p.zaad, sort_position: p.no,
    })]);
  }
}, 120_000);

describe("the four pay rules (D-46) at their boundaries", () => {
  const inc = async (code: string, units: number) =>
    Number((await one<{ v: string }>("select app.pay_incentive(r.incentive_mode, r.threshold, r.rate, $2) as v from public.pay_rules r where r.code = $1", [code, units])).v);

  it("Permanent: only units above 15 × $5", async () => {
    for (const [u, v] of [[0, 0], [1, 0], [10, 0], [14, 0], [15, 0], [16, 5], [17, 10], [20, 25], [25, 50], [30, 75]]) expect(await inc("permanent", u), `${u}`).toBe(v);
  });
  it("Standard Hargeisa: below 15 nothing; from 15 every unit × $5", async () => {
    for (const [u, v] of [[0, 0], [1, 0], [5, 0], [14, 0], [15, 75], [16, 80], [17, 85], [20, 100], [25, 125], [30, 150]]) expect(await inc("hargeisa", u), `${u}`).toBe(v);
  });
  it("Regional: every unit × $5 from the first sale (12 is a target, not a threshold)", async () => {
    for (const [u, v] of [[0, 0], [1, 5], [3, 15], [5, 25], [8, 40], [11, 55], [12, 60], [15, 75], [20, 100]]) expect(await inc("regional", u), `${u}`).toBe(v);
  });
  it("FTTB team: below 8 nothing; from 8 every unit × $5", async () => {
    for (const [u, v] of [[0, 0], [1, 0], [7, 0], [8, 40], [9, 45], [12, 60]]) expect(await inc("fttb", u), `${u}`).toBe(v);
  });

  it("salary: full month in full; joined or left during the month = salary ÷ 26 × working days (no Fridays, no public holidays)", async () => {
    const sal = (full: number, start: string, end: string | null, month: string) =>
      one<{ days: number | null; amount: string }>("select * from app.salary_for_month($1, $2, $3, $4)", [full, start, end, month])
        .then((r) => ({ days: r.days, amount: Number(r.amount) }));
    expect(await sal(100, "2026-01-01", null, NOV)).toEqual({ days: null, amount: 100 });
    expect(await sal(100, "2026-11-08", null, NOV)).toEqual({ days: 20, amount: 76.92 }); // the sheet's Adirsaq
    expect(await sal(200, "2026-12-15", null, "2026-12-01")).toMatchObject({ days: 15, amount: 115.38 }); // joins 15 Dec
    expect(await sal(100, "2026-01-01", "2026-11-10", NOV)).toMatchObject({ days: 9 }); // leaves 10 Nov
    expect(await sal(100, "2027-01-01", null, NOV)).toEqual({ days: 0, amount: 0 });
    await db.query("insert into public.public_holidays (holiday_date, name) values ('2026-12-17', 'Test holiday')");
    expect(await sal(200, "2026-12-15", null, "2026-12-01")).toMatchObject({ days: 14, amount: 107.69 });
    await db.query("delete from public.public_holidays where holiday_date = '2026-12-17'");
  });
});

describe("November 2026 payroll matches the owner's sheet exactly", () => {
  beforeAll(async () => {
    await calc(FIN);
  });

  it("every row: units, New / Retention, revenue, incentive, salary, gross and ZAAD", async () => {
    const got = await lines(SA);
    expect(got.length).toBe(NOVEMBER.length);
    for (const p of NOVEMBER) {
      const l = got.find((x) => x.user_id === idOf(p.no))!;
      expect({
        name: l.full_name, group: l.group_name, ftta: l.ftta, fttb: l.fttb, ftth: l.ftth, lte: l.lte, total: l.grand_total, nu: l.new_units, ru: l.retention_units,
        revenue: Number(l.revenue), incentive: Number(l.incentive), salary: l.base_salary === null ? null : Number(l.base_salary), gross: Number(l.gross),
      }, p.name).toEqual({
        name: p.name, group: p.group, ftta: p.ftta, fttb: p.fttb, ftth: p.ftth, lte: p.lte, total: p.ftta + p.fttb + p.ftth + p.lte, nu: p.nu, ru: p.ru,
        revenue: p.revenue, incentive: p.incentive, salary: p.salary, gross: p.gross,
      });
      if (p.zaad) expect(l.zaad_number).toMatch(/^063\d{7}$/);
    }
    expect(got.find((x) => x.user_id === idOf(3))!.zaad_number).toBe("0636529220");
    expect(got.find((x) => x.user_id === idOf(1))!.zaad_number).toBe("0633033802");
    expect(got.find((x) => x.user_id === idOf(30))!.days_worked).toBe(20);
  });

  it("totals row: 258 / 25 / 56 / 0 units, 339 total, 278 New, 61 Retention, $8,590.00, $1,135.00, $3,376.92, $4,511.92", async () => {
    const t = await one<Row>(
      `select sum(ftta)::int as ftta, sum(fttb)::int as fttb, sum(ftth)::int as ftth, sum(lte)::int as lte, sum(grand_total)::int as total,
              sum(new_units)::int as nu, sum(retention_units)::int as ru, sum(revenue)::text as revenue, sum(incentive)::text as incentive,
              sum(base_salary)::text as salary, sum(gross)::text as gross
       from public.payroll_lines l join public.payroll_runs r on r.id = l.run_id where r.month = $1`, [NOV]);
    expect(t).toEqual({ ftta: 258, fttb: 25, ftth: 56, lte: 0, total: 339, nu: 278, ru: 61, revenue: "8590.00", incentive: "1135.00", salary: "3376.92", gross: "4511.92" });
  });

  it("rows are grouped like the sheet and numbered 1, 2, 3… without gaps", async () => {
    const got = await lines(SA);
    expect(got.map((l) => l.line_no)).toEqual(got.map((_, i) => i + 1));
    expect(got.map((l) => l.full_name)).toEqual(NOVEMBER.map((p) => p.name));
  });

  it("recalculating reproduces the same lines; nothing is flagged", async () => {
    const before = await lines(SA);
    await calc(SA);
    const after = await lines(SA);
    const strip = (rows: Row[]) => rows.map(({ ...r }) => ({ ...r, id: undefined, created_at: undefined }));
    expect(strip(after.map((r) => ({ ...r, run_id: undefined })))).toEqual(strip(before.map((r) => ({ ...r, run_id: undefined }))));
    expect(after.some((l) => l.missing_profile || l.mismatch || l.on_hold)).toBe(false);
  });
});

describe("controls (UAT-23, 31, 40, 41, 46)", () => {
  it("only Finance and Super Admin calculate, review and finalize", async () => {
    for (const user of [TL, AUD, STK, idOf(1)]) {
      expect(await errorOf(calc(user)), user).toMatch(/not allowed/);
      expect(await errorOf(call(user, "select public.payroll_set_review($1, true)", [NOV])), user).toMatch(/not allowed/);
      expect(await errorOf(call(user, "select public.payroll_finalize($1)", [NOV])), user).toMatch(/not allowed/);
    }
    expect(await errorOf(as(db, "anon", null, () => db.query("select public.payroll_calculate('2026-11-01')")))).toMatch(/permission denied/);
    expect(await errorOf(calc(FIN, "2999-01-01"))).toMatch(/PAYROLL_MONTH/);
  });

  it("only Super Admin edits profiles and rules; nobody writes payroll tables directly", async () => {
    const p = JSON.stringify({ user_id: idOf(1), effective_month: "2026-12-01", pay_rule: "regional", group_id: null, zaad_number: "3033802" });
    for (const user of [FIN, TL, AUD, idOf(1)]) {
      expect(await errorOf(call(user, "select public.save_payroll_profile($1::jsonb)", [p])), user).toMatch(/not allowed/);
      expect(await errorOf(call(user, "select public.save_pay_rule('{}'::jsonb)")), user).toMatch(/not allowed/);
      expect(await errorOf(call(user, "update public.payroll_lines set gross = 1")), user).toMatch(/permission denied/);
      expect(await errorOf(call(user, "insert into public.payroll_profiles (user_id, effective_month, pay_rule, group_id) values ($1, '2026-01-01', 'hargeisa', null)", [user])), user).toMatch(/permission denied/);
    }
  });

  it("ZAAD numbers must be 063 + 7 digits (7 or 9 digits are completed)", async () => {
    const save = (zaad: string) => call(SA, "select public.save_payroll_profile($1::jsonb)", [JSON.stringify({
      user_id: idOf(2), effective_month: "2026-01-01", pay_rule: "hargeisa", group_id: (null as unknown), zaad_number: zaad })]);
    expect(await errorOf(save("12345"))).toMatch(/ZAAD_INVALID/);
    expect(await errorOf(save("0653033802"))).toMatch(/ZAAD_INVALID/);
  });

  it("who sees what: Finance / Auditor all lines; agents nothing before finalization; Team Leaders and Stock Officer nothing", async () => {
    expect((await lines(FIN)).length).toBe(NOVEMBER.length);
    expect((await lines(AUD)).length).toBe(NOVEMBER.length);
    expect((await lines(idOf(1))).length).toBe(0);
    expect((await lines(TL)).length).toBe(0);
    expect((await lines(STK)).length).toBe(0);
  });

  it("finalizing needs a review; a change after review is caught", async () => {
    expect(await errorOf(call(FIN, "select public.payroll_finalize($1)", [NOV]))).toMatch(/PAYROLL_NOT_REVIEWED/);
    await call(FIN, "select public.payroll_set_review($1, true)", [NOV]);
    await db.query("update public.payroll_profiles set zaad_number = '0639999999' where user_id = $1", [idOf(2)]);
    expect(await errorOf(call(FIN, "select public.payroll_finalize($1)", [NOV]))).toMatch(/PAYROLL_CHANGED/);
    await db.query("update public.payroll_profiles set zaad_number = '0634765274' where user_id = $1", [idOf(2)]);
  });

  it("a missing profile or ZAAD blocks finalization", async () => {
    const extra = "b1000000-0000-4000-8000-000000100099";
    await createUser(db, { id: extra, type: "temporary", otpVerified: true, fullName: "No Profile" });
    await db.query("insert into public.user_roles (user_id, role_key) values ($1, 'agent')", [extra]);
    await db.query("update public.user_profiles set start_date = '2026-01-01' where id = $1", [extra]);
    await db.exec("set session_replication_role = replica");
    await addSales(extra, null, "hargeisa", { ...NOVEMBER[0], ftta: 1, fttb: 0, ftth: 0, lte: 0, nu: 1, ru: 0, revenue: 25 });
    await db.exec("set session_replication_role = origin");
    await calc(FIN);
    const l = (await lines(FIN)).find((x) => x.user_id === extra)!;
    expect(l).toMatchObject({ missing_profile: true, base_salary: null, incentive: "0.00" });
    await call(FIN, "select public.payroll_set_review($1, true)", [NOV]);
    expect(await errorOf(call(FIN, "select public.payroll_finalize($1)", [NOV]))).toMatch(/PAYROLL_BLOCKED/);
    // Give the person a profile (regional, $100) — then the run must be recalculated and reviewed again.
    const groups = Object.fromEntries((await db.query<{ id: string; name: string }>("select id, name from public.payroll_groups")).rows.map((g) => [g.name, g.id]));
    await call(SA, "select public.save_payroll_profile($1::jsonb)", [JSON.stringify({ user_id: extra, effective_month: "2026-11-01", pay_rule: "regional", group_id: groups[E], zaad_number: "4000001" })]);
    await db.query("update public.user_profiles set start_date = '2026-01-01' where id = $1", [extra]);
    await calc(FIN);
    await call(FIN, "select public.payroll_set_review($1, true)", [NOV]);
  });
});

describe("finalization, lock and corrections (FR-PAY-10, 13; D-30)", () => {
  let paidSale: string;

  beforeAll(async () => {
    await call(FIN, "select public.payroll_finalize($1)", [NOV]);
    paidSale = (await one<{ id: string }>("select sale_ids[1] as id from public.payroll_lines l join public.payroll_runs r on r.id = l.run_id where r.month = $1 and l.user_id = $2", [NOV, idOf(1)])).id;
  });

  it("the run is finalized once; its lines and the rankings cannot change", async () => {
    expect((await one<{ status: string }>("select status from public.payroll_runs where month = $1", [NOV])).status).toBe("finalized");
    expect(await errorOf(calc(FIN))).toMatch(/PAYROLL_FINALIZED/);
    expect(await errorOf(call(FIN, "select public.payroll_finalize($1)", [NOV]))).toMatch(/PAYROLL_FINALIZED/);
    expect(await errorOf(db.query("update public.payroll_lines set gross = 0"))).toMatch(/PAYROLL_FINALIZED/);
    expect(await errorOf(db.query("delete from public.payroll_runs"))).toMatch(/cannot be deleted/);
    const ranks = await db.query<{ agent_id: string; rank: number; band: string; is_best_agent: boolean }>("select agent_id, rank, band, is_best_agent from public.monthly_rankings where month = $1 order by rank", [NOV]);
    expect(ranks.rows.length).toBe(NOVEMBER.filter((p) => p.ftta + p.fttb + p.ftth + p.lte > 0).length + 1);
    expect(ranks.rows[0]).toMatchObject({ agent_id: idOf(21), rank: 1, is_best_agent: true, band: "target_met" }); // Siciid, 31 units
    expect(ranks.rows.find((r) => r.agent_id === idOf(22))!.band).toBe("target_met"); // regional 22 ≥ 12
    expect(ranks.rows.find((r) => r.agent_id === idOf(26))!.band).toBe("underperforming"); // FTTB 6 < 8
    expect(await errorOf(db.query("update public.monthly_rankings set rank = 99"))).toMatch(/append-only|cannot/i);
  });

  it("agents now see their own line, and only theirs", async () => {
    const own = await lines(idOf(1));
    expect(own.map((l) => l.user_id)).toEqual([idOf(1)]);
  });

  it("a paid sale is locked; a refund may still reverse it", async () => {
    expect(await errorOf(db.query("update public.sales set amount_collected = 1, unit_price = 1 where id = $1", [paidSale]))).toMatch(/MONTH_FINALIZED/);
    expect(await errorOf(db.query("delete from public.sale_items where sale_id = $1", [paidSale]))).toBeNull(); // no items: nothing to delete
    expect(await errorOf(db.query("insert into public.sale_items (sale_id, stock_item_id, quantity) select $1, id, 1 from public.stock_items limit 1", [paidSale]))).toMatch(/MONTH_FINALIZED/);
    expect(await errorOf(db.query("update public.sales set status = 'reversed' where id = $1", [paidSale]))).toBeNull();
  });

  it("changing a rule or a profile later leaves the finalized month unchanged", async () => {
    await call(SA, "select public.save_pay_rule($1::jsonb)", [JSON.stringify({ code: "hargeisa", effective_month: "2026-11-01", base_salary: 150, threshold: 10, rate: 6, band_target: 20, band_baseline: 15 })]);
    const l = (await lines(SA)).find((x) => x.user_id === idOf(1))!;
    expect({ salary: l.base_salary, incentive: l.incentive }).toEqual({ salary: "100.00", incentive: "75.00" });
    await call(SA, "select public.save_pay_rule($1::jsonb)", [JSON.stringify({ code: "hargeisa", effective_month: "2026-11-01", base_salary: 100, threshold: 15, rate: 5, band_target: 20, band_baseline: 15 })]);
  });

  it("a refund after finalization becomes an adjustment in the next run (15 → 14 units takes back the whole $75)", async () => {
    await db.query(
      `insert into public.payroll_pending_adjustments (source_type, source_id, sale_id, agent_id, original_month, units_delta, revenue_delta, reason)
       values ('refund', gen_random_uuid(), $1, $2, $3, -1, -25, 'Refund approved after November 2026 was finalized')`, [paidSale, idOf(1), NOV]);
    await calc(FIN, "2026-12-01");
    const dec = (await lines(FIN, "2026-12-01")).find((x) => x.user_id === idOf(1))!;
    expect(Number(dec.adjustments)).toBe(-75);
    expect(Number(dec.gross)).toBe(100 - 75);
  });

  it("a Confirmed issue on a paid sale queues a correction", async () => {
    const other = (await one<{ id: string }>("select sale_ids[1] as id from public.payroll_lines l join public.payroll_runs r on r.id = l.run_id where r.month = $1 and l.user_id = $2", [NOV, idOf(21)])).id;
    const c = await one<{ id: string }>("insert into public.audit_cases (title, status) values ('Fake sale', 'under_review') returning id");
    await db.query("insert into public.audit_case_links (case_id, entity_type, entity_id) values ($1, 'sales', $2)", [c.id, other]);
    await db.query("update public.audit_cases set status = 'confirmed_issue', outcome = 'confirmed_issue' where id = $1", [c.id]);
    await db.query("update public.audit_cases set status = 'resolved', resolved_at = now() where id = $1", [c.id]);
    expect(await one("select source_type, agent_id, units_delta from public.payroll_pending_adjustments where source_id = $1", [c.id]))
      .toEqual({ source_type: "audit_case", agent_id: idOf(21), units_delta: -1 });
  });
});

describe("performance bands per pay rule (D-46)", () => {
  it("regional 12 / 10, FTTB 12 / 8, Hargeisa 20 / 15", async () => {
    const band = (user: string, units: number) => one<{ b: string }>("select app.person_band($1, $2, $3) as b", [user, NOV, units]).then((r) => r.b);
    expect([await band(idOf(22), 12), await band(idOf(22), 10), await band(idOf(22), 9)]).toEqual(["target_met", "baseline", "underperforming"]);
    expect([await band(idOf(26), 12), await band(idOf(26), 8), await band(idOf(26), 7)]).toEqual(["target_met", "baseline", "underperforming"]);
    expect([await band(idOf(1), 20), await band(idOf(1), 15), await band(idOf(1), 14)]).toEqual(["target_met", "baseline", "underperforming"]);
  });
});

describe("open months update themselves (D-47)", () => {
  const DEC = "2026-12-01";
  let s: string[];
  const runOf = () => one<{ status: string }>("select status from public.payroll_runs where month = $1", [DEC]);
  const lineOf = async () => (await lines(FIN, DEC)).find((x) => x.user_id === idOf(22))!;

  beforeAll(async () => {
    await db.exec("set session_replication_role = replica");
    s = await addSales(idOf(22), null, "borama", { ...NOVEMBER[0], ftta: 3, fttb: 0, ftth: 0, lte: 0, nu: 3, ru: 0, revenue: 75 }, "2026-12-03 10:00:00+03");
    await db.exec("set session_replication_role = origin");
    await calc(FIN, DEC);
    await call(FIN, "select public.payroll_set_review($1, true)", [DEC]);
  });

  it("a reversed (refunded) sale leaves the open month at once, and a reviewed run goes back to draft", async () => {
    expect((await lineOf()).grand_total).toBe(3);
    await db.query("update public.sales set status = 'reversed' where id = $1", [s[0]]);
    const l = await lineOf();
    expect({ units: l.grand_total, incentive: l.incentive }).toEqual({ units: 2, incentive: "10.00" });
    expect((await runOf()).status).toBe("draft");
  });

  it("an open audit case puts the sale on hold; a Confirmed issue removes it", async () => {
    const c = await one<{ id: string }>("insert into public.audit_cases (title, status) values ('Check sale', 'open') returning id");
    await db.query("insert into public.audit_case_links (case_id, entity_type, entity_id) values ($1, 'sales', $2)", [c.id, s[1]]);
    expect((await lineOf()).on_hold).toBe(true);
    await db.query("update public.audit_cases set status = 'confirmed_issue', outcome = 'confirmed_issue' where id = $1", [c.id]);
    const l = await lineOf();
    expect({ units: l.grand_total, on_hold: l.on_hold }).toEqual({ units: 1, on_hold: false });
  });

  it("nothing changes when the result is the same, and finalized months never change", async () => {
    await call(FIN, "select public.payroll_set_review($1, true)", [DEC]);
    const c = await one<{ id: string }>("insert into public.audit_cases (title, status) values ('Unrelated', 'open') returning id");
    await db.query("update public.audit_cases set status = 'false_positive', outcome = 'false_positive' where id = $1", [c.id]);
    expect((await runOf()).status).toBe("under_review");
    const nov = (await lines(FIN)).map((l) => `${l.user_id}:${l.gross}`).join();
    await db.query("update public.sales set status = 'reversed' where id = $1", [s[2]]);
    expect((await lines(FIN)).map((l) => `${l.user_id}:${l.gross}`).join()).toBe(nov);
    expect((await lineOf()).grand_total).toBe(0);
  });
});
