import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/** Lead Management L3 — Branch Manager, Marketing Manager and the Lead Dashboard (D-59, T-61). Made-up data only. */
let db: PGlite;

const SA = "fa000000-0000-4000-8000-000000000001"; // Super Admin
const TL = "fa000000-0000-4000-8000-000000000002"; // Team Leader of A
const A = "fa000000-0000-4000-8000-000000000003"; // agent, team
const B = "fa000000-0000-4000-8000-000000000004"; // agent, no team
const BM = "fa000000-0000-4000-8000-000000000005"; // Branch Manager at HQ
const BM2 = "fa000000-0000-4000-8000-000000000006"; // Branch Manager at West
const BS = "fa000000-0000-4000-8000-000000000007"; // Branch Staff at HQ
const MK = "fa000000-0000-4000-8000-000000000008"; // Marketing Manager

type Row = Record<string, unknown>;
const call = <T extends Row = Row>(user: string | null, sql: string, params: unknown[] = []) =>
  as(db, user ? "authenticated" : "anon", user, () => db.query<T>(sql, params));
const ids: Record<string, string> = {};

let phoneSeq = 9000000;
const nextPhone = () => `063${phoneSeq++}`;
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Mogadishu" }).format(new Date());
const inDays = (n: number) => {
  const d = new Date(`${today()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const month = () => today().slice(0, 7);

async function lead(user: string, overrides: Record<string, unknown> = {}) {
  const phone = (overrides.phone as string) ?? nextPhone();
  const r = (await call<{ r: Record<string, unknown> }>(user, "select public.lead_create($1::jsonb) as r", [JSON.stringify({
    client_request_id: randomUUID(), customer_kind: "individual", full_name: "Board Customer", phone, service: ids.ftth,
    branch_id: ids.hq, district_id: ids.district, area: "Near the market", status: "hot", next_follow_up: inDays(1), ...overrides,
  })])).rows[0].r;
  return { id: String(r.lead_id), phone };
}
const overview = (user: string, p: Record<string, unknown> = {}) =>
  call<{ r: { rows: Row[] } }>(user, "select public.leads_overview($1::jsonb) as r", [JSON.stringify({ outcome: "all", ...p })]).then((x) => x.rows[0].r);
const dashboard = (user: string, p: Record<string, unknown> = {}) =>
  call<{ r: Record<string, unknown> }>(user, "select public.lead_dashboard($1::jsonb) as r", [JSON.stringify({ period: month(), ...p })]).then((x) => x.rows[0].r);

beforeAll(async () => {
  db = await createTestDatabase();
  const id = async (sql: string, p: unknown[] = []) => (await db.query<{ id: string }>(sql, p)).rows[0].id;
  ids.hargeisa = await id("select id from public.cities where name = 'Hargeisa'");
  ids.hq = await id("select id from public.branches where name = 'HQ' and city_id = $1", [ids.hargeisa]);
  ids.west = await id("insert into public.branches (name, city_id) values ('Board West', $1) returning id", [ids.hargeisa]);
  ids.district = await id("insert into public.districts (city_id, name) values ($1, 'Board District') returning id", [ids.hargeisa]);
  ids.ftth = await id("select id from public.products where code = 'FTTH'");
  ids.lte = await id("select id from public.products where code = 'LTE'");
  const people: [string, string[]][] = [
    [SA, ["super_admin"]], [TL, ["team_leader"]], [A, ["agent"]], [B, ["agent"]], [BM, ["branch_manager"]], [BM2, ["branch_manager"]],
    [BS, ["branch_staff"]], [MK, ["marketing_manager"]],
  ];
  for (const [user, roles] of people) {
    await createUser(db, { id: user, type: roles.includes("agent") ? "temporary" : "permanent", otpVerified: true, fullName: `Person ${user.slice(-2)}` });
    for (const role of roles) await db.query("insert into public.user_roles (user_id, role_key) values ($1, $2)", [user, role]);
    await db.query("update public.user_profiles set city_id = $2 where id = $1", [user, ids.hargeisa]);
  }
  const team = await id("insert into public.teams (name, city_id, team_leader_id) values ('Board Team', $1, $2) returning id", [ids.hargeisa, TL]);
  await db.query("insert into public.team_members (user_id, team_id) values ($1, $2)", [A, team]);
  for (const [user, branch] of [[BM, ids.hq], [BM2, ids.west], [BS, ids.hq]]) {
    await call(SA, "select public.admin_set_user_branch($1, $2)", [user, branch]);
  }
}, 60_000);

describe("roles and permissions", () => {
  it("adds the Marketing Manager role and the dashboard / branch permissions", async () => {
    const grants = await db.query<{ role_key: string; permission_key: string; scope: string }>(
      "select role_key, permission_key, scope from public.role_permissions where permission_key in ('leads.dashboard', 'leads.read_branch') or (role_key = 'marketing_manager' and permission_key like 'leads.%') or (role_key = 'branch_manager' and permission_key like 'leads.%') order by 1, 2");
    expect(grants.rows).toEqual([
      { role_key: "branch_manager", permission_key: "leads.dashboard", scope: "own" },
      { role_key: "branch_manager", permission_key: "leads.read", scope: "own" },
      { role_key: "branch_manager", permission_key: "leads.read_branch", scope: "own" },
      { role_key: "marketing_manager", permission_key: "leads.dashboard", scope: "all" },
      { role_key: "marketing_manager", permission_key: "leads.read", scope: "all" },
      { role_key: "super_admin", permission_key: "leads.dashboard", scope: "all" },
      { role_key: "super_admin", permission_key: "leads.read_branch", scope: "all" },
      { role_key: "team_leader", permission_key: "leads.dashboard", scope: "team" },
    ]);
  });
});

describe("Branch Manager", () => {
  it("sees only the leads of their branch, read-only, with masked phones — never through the table", async () => {
    const hq = await lead(A, { branch_id: ids.hq });
    const west = await lead(B, { branch_id: ids.west });
    const rows = (await overview(BM)).rows;
    expect(rows.map((r) => r.id)).toContain(hq.id);
    expect(rows.map((r) => r.id)).not.toContain(west.id);
    expect(rows.find((r) => r.id === hq.id)?.phone).toBe(`063 ••• ${hq.phone.slice(-4)}`);
    expect((await overview(BM2)).rows.map((r) => r.id)).toContain(west.id);
    const page = (await call<{ r: Row | null }>(BM, "select public.lead_get($1) as r", [hq.id])).rows[0].r;
    expect(page).toMatchObject({ phone: `063 ••• ${hq.phone.slice(-4)}`, can_edit: false, can_follow_up: false, can_reassign: false, can_reopen: false });
    expect((await call<{ r: Row | null }>(BM, "select public.lead_get($1) as r", [west.id])).rows[0].r).toBeNull();
    expect((await call(BM, "select * from public.leads")).rows).toEqual([]);
    expect(await errorOf(call(BM, "select public.lead_update($1, '{}'::jsonb)", [hq.id]))).toMatch(/not allowed/);
    expect(await errorOf(call(BM, "select public.lead_follow_up($1, '{}'::jsonb)", [hq.id]))).toMatch(/not allowed/);
    // Searching by phone only finds leads whose full number the caller sees.
    expect((await overview(BM, { q: hq.phone.slice(-6) })).rows.map((r) => r.id)).not.toContain(hq.id);
    expect((await overview(TL, { q: hq.phone.slice(-6) })).rows.map((r) => r.id)).toContain(hq.id);
  });

  it("Branch Staff see no leads at all", async () => {
    expect(await errorOf(overview(BS))).toMatch(/not allowed/);
    expect(await errorOf(dashboard(BS))).toMatch(/not allowed/);
    expect(await errorOf(call(BS, "select public.lead_get($1)", [randomUUID()]))).toMatch(/not allowed/);
  });
});

describe("Marketing Manager", () => {
  it("sees every lead with full phones, read-only", async () => {
    const a = await lead(A, { branch_id: ids.west });
    const rows = (await overview(MK)).rows;
    expect(rows.find((r) => r.id === a.id)?.phone).toBe(`+252${a.phone.slice(1)}`);
    const page = (await call<{ r: Row }>(MK, "select public.lead_get($1) as r", [a.id])).rows[0].r;
    expect(page).toMatchObject({ can_edit: false, can_follow_up: false, can_reassign: false });
    expect((await call(MK, "select id from public.leads where id = $1", [a.id])).rows.length).toBe(1);
    expect(await errorOf(call(MK, "select public.lead_create($1::jsonb)", [JSON.stringify({ client_request_id: randomUUID() })]))).toMatch(/not allowed/);
    expect(await errorOf(call(MK, "select public.lead_update($1, '{}'::jsonb)", [a.id]))).toMatch(/not allowed/);
    expect(await errorOf(call(MK, "select public.lead_reassign($1, $2, 'Move it now')", [a.id, B]))).toMatch(/not allowed/);
    expect((await call<{ n: number }>(MK, "select public.lead_reminders_for_me() as n")).rows[0].n).toBe(0);
  });
});

describe("Lead Dashboard", () => {
  it("counts the period's leads by status, outcome, service and day, and the performance tables", async () => {
    const before = await dashboard(SA);
    const hot = await lead(A, { status: "hot" });
    await lead(A, { status: "cold", next_follow_up: null, service: ids.lte });
    await lead(B, { status: "potential", next_follow_up: inDays(5), branch_id: ids.west, service: "other", service_other: "Office line" });
    await db.query("update public.leads set next_follow_up = current_date - 2 where id = $1", [hot.id]);
    const after = await dashboard(SA);
    const tiles = (x: Record<string, unknown>) => x.tiles as Record<string, number>;
    expect(tiles(after).total - tiles(before).total).toBe(3);
    expect(tiles(after).cold - tiles(before).cold).toBe(1);
    expect(tiles(after).overdue - tiles(before).overdue).toBe(1);
    const services = after.services as { label: string; n: number; other: boolean }[];
    expect(services.find((s) => s.other)?.label).toBe("other");
    expect(services.some((s) => s.label === "LTE")).toBe(true);
    const trend = after.trend as { key: string; n: number }[];
    expect(trend.find((x) => x.key === today())?.n).toBeGreaterThanOrEqual(3);
    expect((after.agents as Row[]).some((r) => r.name === "Person 03")).toBe(true);
    expect((after.branches as Row[]).map((r) => r.name)).toEqual(expect.arrayContaining(["HQ", "Board West"]));
    expect((after.cities as Row[]).map((r) => r.name)).toEqual(["Hargeisa"]);
    const year = await dashboard(SA, { period: today().slice(0, 4) });
    expect((year.trend as { key: string }[]).every((x) => /^\d{4}-\d{2}$/.test(x.key))).toBe(true);
    expect(await errorOf(dashboard(SA, { period: "2026-13-01" }))).toMatch(/LEAD_INVALID/);
  });

  it("each sees their own scope: Team Leader their team, Branch Manager their branch, Marketing all; agents not at all", async () => {
    const total = async (user: string, p: Record<string, unknown> = {}) => ((await dashboard(user, p)).tiles as Record<string, number>).total;
    const all = await total(SA);
    expect(await total(MK)).toBe(all);
    expect(await total(TL)).toBeLessThan(all); // B's leads are outside the team
    const agents = ((await dashboard(TL)).agents as Row[]).map((r) => r.name);
    expect(agents).not.toContain("Person 04");
    expect(await total(BM)).toBe(await total(SA, { branch_id: ids.hq }));
    expect(await total(BM2)).toBe(await total(SA, { branch_id: ids.west }));
    expect(await errorOf(dashboard(A))).toMatch(/not allowed/);
    expect(await errorOf(as(db, "anon", null, () => db.query("select public.lead_dashboard('{}'::jsonb)")))).toMatch(/permission denied/);
  });
});
