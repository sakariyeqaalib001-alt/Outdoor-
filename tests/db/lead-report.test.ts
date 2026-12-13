import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/** Lead Management L4 — the Leads report and its downloads (D-59, T-62). Made-up data only. */
let db: PGlite;

const SA = "fb000000-0000-4000-8000-000000000001"; // Super Admin
const TL = "fb000000-0000-4000-8000-000000000002"; // Team Leader of A
const A = "fb000000-0000-4000-8000-000000000003"; // agent, team
const B = "fb000000-0000-4000-8000-000000000004"; // agent, no team
const BM = "fb000000-0000-4000-8000-000000000005"; // Branch Manager at HQ
const BS = "fb000000-0000-4000-8000-000000000006"; // Branch Staff at HQ
const MK = "fb000000-0000-4000-8000-000000000007"; // Marketing Manager

type Row = Record<string, unknown>;
const call = <T extends Row = Row>(user: string | null, sql: string, params: unknown[] = []) =>
  as(db, user ? "authenticated" : "anon", user, () => db.query<T>(sql, params));
const ids: Record<string, string> = {};

let phoneSeq = 8000000;
const nextPhone = () => `063${phoneSeq++}`;
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Mogadishu" }).format(new Date());
const inDays = (n: number) => {
  const d = new Date(`${today()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const P = () => JSON.stringify({ period: "month", at: `${today().slice(0, 7)}-01` });
const withP = (extra: Record<string, unknown>) => JSON.stringify({ period: "month", at: `${today().slice(0, 7)}-01`, ...extra });

async function lead(user: string, overrides: Record<string, unknown> = {}) {
  const phone = (overrides.phone as string) ?? nextPhone();
  const r = (await call<{ r: Record<string, unknown> }>(user, "select public.lead_create($1::jsonb) as r", [JSON.stringify({
    client_request_id: randomUUID(), customer_kind: "individual", full_name: "Report Customer", phone, service: ids.ftth,
    branch_id: ids.hq, district_id: ids.district, area: "Near the market", status: "hot", next_follow_up: inDays(1), ...overrides,
  })])).rows[0].r;
  return { id: String(r.lead_id), phone, no: String(r.lead_no ?? "") };
}
const totals = (user: string, group: string, p = P()) =>
  call<Row>(user, "select * from public.report_leads($1::jsonb, $2)", [p, group]).then((x) => x.rows);
const rows = (user: string | null, p = P()) => call<Row>(user, "select * from public.report_lead_rows($1::jsonb)", [p]).then((x) => x.rows);
const followUps = (user: string, p = P()) => call<Row>(user, "select * from public.report_lead_follow_ups($1::jsonb)", [p]).then((x) => x.rows);
const catalogue = (user: string) =>
  call<{ report: string; can_export: boolean }>(user, "select * from public.report_catalogue()").then((x) => x.rows);

let hq: Awaited<ReturnType<typeof lead>>;
let west: Awaited<ReturnType<typeof lead>>;
let cold: Awaited<ReturnType<typeof lead>>;

beforeAll(async () => {
  db = await createTestDatabase();
  const id = async (sql: string, p: unknown[] = []) => (await db.query<{ id: string }>(sql, p)).rows[0].id;
  ids.hargeisa = await id("select id from public.cities where name = 'Hargeisa'");
  ids.hq = await id("select id from public.branches where name = 'HQ' and city_id = $1", [ids.hargeisa]);
  ids.west = await id("insert into public.branches (name, city_id) values ('Report West', $1) returning id", [ids.hargeisa]);
  ids.district = await id("insert into public.districts (city_id, name) values ($1, 'Report District') returning id", [ids.hargeisa]);
  ids.ftth = await id("select id from public.products where code = 'FTTH'");
  ids.lte = await id("select id from public.products where code = 'LTE'");
  const people: [string, string][] = [[SA, "super_admin"], [TL, "team_leader"], [A, "agent"], [B, "agent"], [BM, "branch_manager"], [BS, "branch_staff"], [MK, "marketing_manager"]];
  for (const [user, role] of people) {
    await createUser(db, { id: user, type: role === "agent" ? "temporary" : "permanent", otpVerified: true, fullName: `Person ${user.slice(-2)}` });
    await db.query("insert into public.user_roles (user_id, role_key) values ($1, $2)", [user, role]);
    await db.query("update public.user_profiles set city_id = $2 where id = $1", [user, ids.hargeisa]);
  }
  const team = await id("insert into public.teams (name, city_id, team_leader_id) values ('Report Team', $1, $2) returning id", [ids.hargeisa, TL]);
  await db.query("insert into public.team_members (user_id, team_id) values ($1, $2)", [A, team]);
  for (const user of [BM, BS]) await call(SA, "select public.admin_set_user_branch($1, $2)", [user, ids.hq]);

  hq = await lead(A, { branch_id: ids.hq, notes: "Wants it after payday" });
  west = await lead(B, { branch_id: ids.west, status: "potential", next_follow_up: inDays(5), service: "other", service_other: "Office line" });
  cold = await lead(A, { branch_id: ids.hq, status: "cold", next_follow_up: null, service: ids.lte });
  // One follow-up that keeps the lead open, then Lost on the cold one.
  const reason = (await db.query<{ id: string }>("select id from public.lead_lost_reasons where name = 'Too expensive'")).rows[0].id;
  await call(A, "select public.lead_follow_up($1, $2::jsonb)", [hq.id, JSON.stringify({
    method: "visit", reached: true, comment: "Asked about the price", action: "continue", status: "hot", next_follow_up: inDays(2) })]);
  await call(A, "select public.lead_follow_up($1, $2::jsonb)", [cold.id, JSON.stringify({
    method: "call", reached: true, comment: "Found it too expensive", action: "lost", lost_reason_id: reason })]);
  // The HQ lead's follow-up is overdue.
  await db.query("update public.leads set next_follow_up = current_date - 2 where id = $1", [hq.id]);
}, 60_000);

describe("who may open and download the Leads report", () => {
  it("gives the Marketing Manager and Branch Manager reports — only the Leads report opens for them", async () => {
    const grants = await db.query<Row>(
      "select role_key, permission_key, scope from public.role_permissions where role_key in ('marketing_manager', 'branch_manager') and permission_key like 'reports.%' order by 1, 2");
    expect(grants.rows).toEqual([
      { role_key: "branch_manager", permission_key: "reports.export", scope: "own" },
      { role_key: "branch_manager", permission_key: "reports.read", scope: "own" },
      { role_key: "marketing_manager", permission_key: "reports.export", scope: "all" },
      { role_key: "marketing_manager", permission_key: "reports.read", scope: "all" },
    ]);
    expect(await catalogue(MK)).toEqual([{ report: "leads", can_export: true }]);
    expect(await catalogue(BM)).toEqual([{ report: "leads", can_export: true }]);
    expect((await catalogue(TL)).map((c) => c.report)).toContain("leads");
    expect((await catalogue(SA)).map((c) => c.report)).toContain("leads");
    expect((await catalogue(A)).map((c) => c.report)).not.toContain("leads");
    expect((await catalogue(BS)).map((c) => c.report)).not.toContain("leads");
    // The other reports stay closed to them, also by direct call.
    expect(await errorOf(call(MK, "select * from public.report_sales_rows($1::jsonb)", [P()]))).toMatch(/not allowed/);
    expect(await errorOf(call(BM, "select * from public.report_vouchers($1::jsonb, 'campaign')", [P()]))).toMatch(/not allowed/);
  });

  it("refuses agents, Branch Staff and anyone signed out", async () => {
    for (const user of [A, BS]) {
      expect(await errorOf(rows(user))).toMatch(/not allowed/);
      expect(await errorOf(totals(user, "agent"))).toMatch(/not allowed/);
      expect(await errorOf(followUps(user))).toMatch(/not allowed/);
      expect(await errorOf(call(user, "select public.log_export('leads', 'csv', '{}'::jsonb, 1)"))).toMatch(/not allowed/);
    }
    expect(await errorOf(rows(null))).toMatch(/permission denied/);
  });

  it("writes every download to the Export Log", async () => {
    await call(MK, "select public.log_export('leads', 'xlsx', $1::jsonb, 3)", [P()]);
    await call(BM, "select public.log_export('leads', 'pdf', $1::jsonb, 2)", [P()]);
    await call(TL, "select public.log_export('leads', 'csv', $1::jsonb, 2)", [P()]);
    const log = await db.query<Row>("select user_id, format, row_count from public.export_log where report = 'leads' order by created_at, format");
    expect(log.rows).toEqual([
      { user_id: MK, format: "xlsx", row_count: 3 },
      { user_id: BM, format: "pdf", row_count: 2 },
      { user_id: TL, format: "csv", row_count: 2 },
    ]);
  });
});

describe("the leads each person sees", () => {
  it("Marketing Manager and Super Admin: every lead with full phones", async () => {
    for (const user of [MK, SA]) {
      const list = await rows(user);
      expect(list.map((r) => r.full_name).length).toBe(3);
      expect(list.find((r) => r.branch === "Report West")?.phone).toBe(`+252${west.phone.slice(1)}`);
    }
  });

  it("Team Leader: their team's leads only, full phones", async () => {
    const list = await rows(TL);
    expect(list.length).toBe(2);
    expect(list.every((r) => r.agent === `Person ${A.slice(-2)}`)).toBe(true);
    expect(list.map((r) => r.phone)).toContain(`+252${hq.phone.slice(1)}`);
  });

  it("Branch Manager: their branch's leads only, phones masked", async () => {
    const list = await rows(BM);
    expect(list.length).toBe(2);
    expect(list.every((r) => r.branch === "HQ")).toBe(true);
    expect(list.map((r) => r.phone)).toContain(`063 ••• ${hq.phone.slice(-4)}`);
    expect(list.some((r) => String(r.phone).startsWith("+252"))).toBe(false);
    expect((await totals(BM, "total"))[0]).toMatchObject({ leads: 2 });
  });
});

describe("the figures", () => {
  it("one row per lead with status, outcome, follow-ups, overdue and notes", async () => {
    const list = await rows(SA);
    const h = list.find((r) => r.notes === "Wants it after payday")!;
    expect(h).toMatchObject({ service: "FTTH", status: "hot", outcome: "open", overdue: true, stale: false, follow_ups: 1, team: "Report Team", city: "Hargeisa", district: "Report District", existing_customer: false });
    expect(h.lead_no).toMatch(/^LD-\d{6}$/);
    const c = list.find((r) => r.service === "LTE")!;
    expect(c).toMatchObject({ outcome: "lost", lost_reason: "Too expensive", follow_ups: 1, overdue: false });
    expect(list.find((r) => r.branch === "Report West")).toMatchObject({ service: "Office line", status: "potential", team: null });
  });

  it("totals by agent, team, branch, service and day, and the total row", async () => {
    expect((await totals(SA, "total"))[0]).toMatchObject({ label: null, leads: 3, hot: 1, potential: 1, cold: 1, open: 2, converted: 0, lost: 1, overdue: 1 });
    const agents = await totals(SA, "agent");
    expect(agents[0]).toMatchObject({ label: `Person ${A.slice(-2)}`, detail: "Report Team", leads: 2, lost: 1 });
    expect(agents[1]).toMatchObject({ label: `Person ${B.slice(-2)}`, detail: null, leads: 1 });
    expect((await totals(SA, "team")).map((r) => [r.label, r.leads])).toEqual([["Report Team", 2], [null, 1]]);
    expect((await totals(SA, "branch")).map((r) => [r.label, r.detail, r.leads])).toEqual([["HQ", "Hargeisa", 2], ["Report West", "Hargeisa", 1]]);
    expect((await totals(SA, "service")).map((r) => [r.label, r.leads])).toEqual([["FTTH", 1], ["LTE", 1], [null, 1]]);
    expect(await totals(SA, "day")).toEqual([expect.objectContaining({ label: today(), leads: 3 })]);
    expect(await totals(SA, "month")).toEqual([expect.objectContaining({ label: today().slice(0, 7), leads: 3 })]);
  });

  it("filters by outcome, service, branch and agent, and refuses bad values", async () => {
    expect((await rows(SA, withP({ status: "lost" }))).map((r) => r.service)).toEqual(["LTE"]);
    expect((await rows(SA, withP({ service: "other" }))).map((r) => r.service)).toEqual(["Office line"]);
    expect((await rows(SA, withP({ service: ids.ftth }))).length).toBe(1);
    expect((await rows(SA, withP({ branch_id: ids.west }))).length).toBe(1);
    expect((await rows(SA, withP({ agent_id: A }))).length).toBe(2);
    expect(await errorOf(rows(SA, withP({ status: "won" })))).toMatch(/LEAD_INVALID/);
    expect(await errorOf(rows(SA, withP({ service: "fibre" })))).toMatch(/LEAD_INVALID/);
    expect(await errorOf(totals(SA, "product"))).toMatch(/LEAD_INVALID/);
    expect(await errorOf(rows(SA, JSON.stringify({ period: "month", at: "2999-01-01" })))).toMatch(/PERIOD_INVALID/);
    // Leads registered in another period are not counted.
    expect(await rows(SA, JSON.stringify({ period: "month", at: "2026-01-01" }))).toEqual([]);
  });

  it("lists every follow-up of the leads (the Excel sheet), within the caller's leads", async () => {
    const list = await followUps(SA);
    expect(list.map((r) => [r.method, r.reached, r.comment, r.lost_reason])).toEqual(
      expect.arrayContaining([["visit", true, "Asked about the price", null], ["call", true, "Found it too expensive", "Too expensive"]]));
    expect(list.length).toBe(2);
    expect((await followUps(BM)).length).toBe(2);
    expect(await followUps(MK, withP({ branch_id: ids.west }))).toEqual([]);
  });
});
