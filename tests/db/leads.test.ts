import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/** Lead Management L1 — registering leads (D-59, T-59). Made-up data only. */
let db: PGlite;

const SA = "f8000000-0000-4000-8000-000000000001"; // Super Admin
const TL = "f8000000-0000-4000-8000-000000000002"; // Team Leader of A
const A = "f8000000-0000-4000-8000-000000000003"; // agent in TL's team
const B = "f8000000-0000-4000-8000-000000000004"; // agent, no team
const NOCITY = "f8000000-0000-4000-8000-000000000005"; // agent without a city
const FU = "f8000000-0000-4000-8000-000000000006"; // Follow-up Team
const BM = "f8000000-0000-4000-8000-000000000007"; // Branch Manager

type Row = Record<string, unknown>;
const call = <T extends Row = Row>(user: string | null, sql: string, params: unknown[] = []) =>
  as(db, user ? "authenticated" : "anon", user, () => db.query<T>(sql, params));
const ids: Record<string, string> = {};

let phoneSeq = 7000000;
const nextPhone = () => `063${phoneSeq++}`;
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Mogadishu" }).format(new Date());
const inDays = (n: number) => {
  const d = new Date(`${today()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const input = (overrides: Record<string, unknown> = {}) => ({
  client_request_id: randomUUID(), customer_kind: "individual", full_name: "Lead Customer", phone: nextPhone(),
  service: ids.ftth, branch_id: ids.hq, district_id: ids.district, area: "Near the market", status: "hot",
  next_follow_up: inDays(1), notes: "Wants fibre", ...overrides,
});
const create = (user: string, p: Record<string, unknown>) =>
  call<{ r: Record<string, unknown> }>(user, "select public.lead_create($1::jsonb) as r", [JSON.stringify(p)]).then((x) => x.rows[0].r);
const update = (user: string, lead: string, p: Record<string, unknown>) =>
  call<{ r: Record<string, unknown> }>(user, "select public.lead_update($1, $2::jsonb) as r", [lead, JSON.stringify(p)]).then((x) => x.rows[0].r);
const overview = (user: string, p: Record<string, unknown> = {}) =>
  call<{ r: { counts: Record<string, number>; rows: Row[]; shown_total: number } }>(user, "select public.leads_overview($1::jsonb) as r", [JSON.stringify(p)])
    .then((x) => x.rows[0].r);
const get = (user: string, lead: string) =>
  call<{ r: Record<string, unknown> | null }>(user, "select public.lead_get($1) as r", [lead]).then((x) => x.rows[0].r);

beforeAll(async () => {
  db = await createTestDatabase();
  const id = async (sql: string, p: unknown[] = []) => (await db.query<{ id: string }>(sql, p)).rows[0].id;
  ids.hargeisa = await id("select id from public.cities where name = 'Hargeisa'");
  ids.burco = await id("select id from public.cities where name = 'Burco'");
  ids.hq = await id("select id from public.branches where name = 'HQ' and city_id = $1", [ids.hargeisa]);
  ids.closedBranch = await id("insert into public.branches (name, city_id, is_active) values ('Lead Closed', $1, false) returning id", [ids.hargeisa]);
  ids.district = await id("insert into public.districts (city_id, name) values ($1, 'Lead District') returning id", [ids.hargeisa]);
  ids.burcoDistrict = await id("insert into public.districts (city_id, name) values ($1, 'Lead Burco District') returning id", [ids.burco]);
  ids.ftth = await id("select id from public.products where code = 'FTTH'");
  ids.lte = await id("select id from public.products where code = 'LTE'");
  const people: [string, string[]][] = [
    [SA, ["super_admin"]], [TL, ["team_leader"]], [A, ["agent"]], [B, ["agent"]], [NOCITY, ["agent"]], [FU, ["follow_up"]], [BM, ["branch_manager"]],
  ];
  for (const [user, roles] of people) {
    await createUser(db, { id: user, type: roles.includes("agent") ? "temporary" : "permanent", otpVerified: true, fullName: `Person ${user.slice(-2)}` });
    for (const role of roles) await db.query("insert into public.user_roles (user_id, role_key) values ($1, $2)", [user, role]);
    if (user !== NOCITY) await db.query("update public.user_profiles set city_id = $2 where id = $1", [user, ids.hargeisa]);
  }
  const team = await id("insert into public.teams (name, city_id, team_leader_id) values ('Lead Team', $1, $2) returning id", [ids.hargeisa, TL]);
  await db.query("insert into public.team_members (user_id, team_id) values ($1, $2)", [A, team]);
}, 60_000);

describe("permissions and settings", () => {
  it("adds the three lead permissions: agents own, Team Leaders team, Super Admin all", async () => {
    const grants = await db.query<{ role_key: string; permission_key: string; scope: string }>(
      "select role_key, permission_key, scope from public.role_permissions where permission_key in ('leads.create', 'leads.read', 'leads.update') and role_key in ('agent', 'team_leader', 'super_admin') order by 1, 2");
    expect(grants.rows).toEqual([
      { role_key: "agent", permission_key: "leads.create", scope: "own" },
      { role_key: "agent", permission_key: "leads.read", scope: "own" },
      { role_key: "agent", permission_key: "leads.update", scope: "own" },
      { role_key: "super_admin", permission_key: "leads.create", scope: "all" },
      { role_key: "super_admin", permission_key: "leads.read", scope: "all" },
      { role_key: "super_admin", permission_key: "leads.update", scope: "all" },
      { role_key: "team_leader", permission_key: "leads.create", scope: "own" },
      { role_key: "team_leader", permission_key: "leads.read", scope: "team" },
      { role_key: "team_leader", permission_key: "leads.update", scope: "team" },
    ]);
  });

  it("the four lead settings are checked; Hot cannot be longer than Potential; only Super Admin changes them", async () => {
    const values = await db.query<{ key: string; value: number }>("select key, value from public.app_settings where key like 'lead_%' order by key");
    expect(values.rows).toEqual([
      { key: "lead_conversion_days", value: 90 }, { key: "lead_hot_days", value: 3 },
      { key: "lead_potential_days", value: 14 }, { key: "lead_stale_days", value: 60 },
    ]);
    expect(await errorOf(call(SA, "select public.admin_set_setting('lead_hot_days', '0'::jsonb)"))).toMatch(/INVALID_SETTING/);
    expect(await errorOf(call(SA, "select public.admin_set_setting('lead_hot_days', '20'::jsonb)"))).toMatch(/LEAD_DAYS_ORDER/);
    expect(await errorOf(call(SA, "select public.admin_set_setting('lead_potential_days', '2'::jsonb)"))).toMatch(/LEAD_DAYS_ORDER/);
    expect(await errorOf(call(SA, "select public.admin_set_setting('lead_stale_days', '3'::jsonb)"))).toMatch(/INVALID_SETTING/);
    await call(SA, "select public.admin_set_setting('lead_conversion_days', '120'::jsonb)");
    await call(SA, "select public.admin_set_setting('lead_conversion_days', '90'::jsonb)");
    expect(await errorOf(call(TL, "select public.admin_set_setting('lead_hot_days', '2'::jsonb)"))).toMatch(/not allowed/);
  });

  it("Lost reasons: six to start; Super Admin adds and renames, names unique; nobody deletes", async () => {
    expect((await call(A, "select name from public.lead_lost_reasons")).rows.length).toBe(6);
    const id = (await call<{ id: string }>(SA, "select public.lead_lost_reason_save(null, 'Moving away', true) as id")).rows[0].id;
    await call(SA, "select public.lead_lost_reason_save($1, 'Moving to another city', false)", [id]);
    expect((await db.query<Row>("select name, is_active from public.lead_lost_reasons where id = $1", [id])).rows[0])
      .toEqual({ name: "Moving to another city", is_active: false });
    expect(await errorOf(call(SA, "select public.lead_lost_reason_save(null, 'Too expensive', true)"))).toMatch(/LEAD_REASON_TAKEN/);
    expect(await errorOf(call(SA, "select public.lead_lost_reason_save(null, 'x', true)"))).toMatch(/LEAD_REASON_NAME/);
    expect(await errorOf(call(TL, "select public.lead_lost_reason_save(null, 'Team reason', true)"))).toMatch(/not allowed/);
    expect(await errorOf(call(FU, "select name from public.lead_lost_reasons").then((r) => { if (r.rows.length) throw new Error("visible"); }))).toBeNull();
    expect(await errorOf(db.query("delete from public.lead_lost_reasons where id = $1", [id]))).toBeTruthy();
  });
});

describe("registering a lead", () => {
  it("saves the lead with its number, the agent's city and a history row; the same form again returns the same lead", async () => {
    const p = input({ customer_kind: "business", business_name: "Lead Shop", status: "potential", next_follow_up: inDays(10), service: ids.lte });
    const r = await create(A, p);
    expect(r).toMatchObject({ status: "ok", existing_customer: false });
    expect(String(r.lead_no)).toMatch(/^LD-\d{6}$/);
    const row = (await db.query<Row>("select city_id, agent_id, created_by, phone, outcome, business_name, product_id from public.leads where id = $1", [r.lead_id])).rows[0];
    expect(row).toEqual({ city_id: ids.hargeisa, agent_id: A, created_by: A, phone: `+252${String(p.phone).slice(1)}`, outcome: "open", business_name: "Lead Shop", product_id: ids.lte });
    expect((await db.query<Row>("select action, actor_id from public.lead_events where lead_id = $1", [r.lead_id])).rows).toEqual([{ action: "created", actor_id: A }]);
    expect((await create(A, p)).lead_id).toBe(r.lead_id);
    expect((await db.query<{ n: number }>("select count(*)::int as n from public.leads where client_request_id = $1", [p.client_request_id])).rows[0].n).toBe(1);
  });

  it("Other needs a description; an individual has no business name; Team Leaders register too", async () => {
    const r = await create(TL, input({ service: "other", service_other: "Business fibre line", business_name: "Ignored" }));
    const row = (await db.query<Row>("select product_id, service_other, business_name, agent_id from public.leads where id = $1", [r.lead_id])).rows[0];
    expect(row).toEqual({ product_id: null, service_other: "Business fibre line", business_name: null, agent_id: TL });
    expect(await errorOf(create(A, input({ service: "other", service_other: "" })))).toMatch(/LEAD_SERVICE/);
  });

  it("checks the follow-up date by status: Hot within 3 days, Potential within 14, Cold optional; never in the past", async () => {
    expect(await errorOf(create(A, input({ status: "hot", next_follow_up: null })))).toMatch(/LEAD_FOLLOW_UP_REQUIRED/);
    expect(await errorOf(create(A, input({ status: "hot", next_follow_up: inDays(4) })))).toMatch(/LEAD_FOLLOW_UP_RANGE/);
    expect(await errorOf(create(A, input({ status: "potential", next_follow_up: inDays(15) })))).toMatch(/LEAD_FOLLOW_UP_RANGE/);
    expect(await errorOf(create(A, input({ status: "potential", next_follow_up: inDays(-1) })))).toMatch(/LEAD_FOLLOW_UP_RANGE/);
    expect((await create(A, input({ status: "hot", next_follow_up: inDays(3) }))).status).toBe("ok");
    expect((await create(A, input({ status: "cold", next_follow_up: null }))).status).toBe("ok");
    expect((await create(A, input({ status: "cold", next_follow_up: inDays(200) }))).status).toBe("ok");
  });

  it("refuses bad input: phone, district of another city, closed branch, short area, no city, Super Admin", async () => {
    expect(await errorOf(create(A, input({ phone: "12" })))).toMatch(/INVALID_PHONE/);
    expect(await errorOf(create(A, input({ phone: "0611234567" })))).toMatch(/PHONE_PREFIX/);
    expect(await errorOf(create(A, input({ district_id: ids.burcoDistrict })))).toMatch(/LEAD_DISTRICT/);
    expect(await errorOf(create(A, input({ branch_id: ids.closedBranch })))).toMatch(/LEAD_BRANCH/);
    expect(await errorOf(create(A, input({ area: "x" })))).toMatch(/LEAD_AREA/);
    expect(await errorOf(create(A, input({ full_name: "x" })))).toMatch(/LEAD_NAME/);
    expect(await errorOf(create(A, input({ status: "warm" })))).toMatch(/LEAD_INVALID/);
    expect(await errorOf(create(NOCITY, input()))).toMatch(/LEAD_NO_CITY/);
    expect(await errorOf(create(SA, input()))).toMatch(/LEAD_SUPER_ADMIN/);
    expect(await errorOf(create(FU, input()))).toMatch(/not allowed/);
    expect(await errorOf(create(BM, input()))).toMatch(/not allowed/);
    expect(await errorOf(as(db, "anon", null, () => db.query("select public.lead_create('{}'::jsonb)")))).toMatch(/permission denied/);
  });

  it("one open lead per phone: another agent is blocked without details and an audit event is kept; the owner is pointed to it", async () => {
    const phone = nextPhone();
    const first = await create(A, input({ phone }));
    const before = (await db.query<{ n: number }>("select count(*)::int as n from public.audit_events where rule_code = 'LEAD_DUPLICATE'")).rows[0].n;
    expect(await create(B, input({ phone }))).toEqual({ status: "duplicate" });
    const events = await db.query<{ actor_id: string; matched_entity_id: string; context: Row }>(
      "select actor_id, matched_entity_id, context from public.audit_events where rule_code = 'LEAD_DUPLICATE' order by occurred_at desc limit 1");
    expect(events.rows[0]).toMatchObject({ actor_id: B, matched_entity_id: first.lead_id, context: { agent_id: B, lead_agent_id: A } });
    expect((await db.query<{ n: number }>("select count(*)::int as n from public.audit_events where rule_code = 'LEAD_DUPLICATE'")).rows[0].n).toBe(before + 1);
    expect(await create(A, input({ phone: `+252${phone.slice(1)}` }))).toMatchObject({ status: "own_duplicate", lead_id: first.lead_id });
    expect((await db.query<{ n: number }>("select count(*)::int as n from public.audit_cases where rule_code = 'LEAD_DUPLICATE'")).rows[0].n).toBe(0);
  });

  it("a phone that belongs to a customer is allowed and marked Existing customer", async () => {
    const phone = nextPhone();
    await db.query("set session_replication_role = replica");
    try {
      const customer = (await db.query<{ id: string }>(
        "insert into public.customers (full_name, city_id, created_by) values ('Lead Existing', $1, $2) returning id", [ids.hargeisa, A])).rows[0].id;
      await db.query("insert into public.customer_identifiers (customer_id, kind, value, created_by) values ($1, 'phone', $2, $3)", [customer, `+252${phone.slice(1)}`, A]);
    } finally {
      await db.query("set session_replication_role = origin");
    }
    const r = await create(B, input({ phone }));
    expect(r).toMatchObject({ status: "ok", existing_customer: true });
  });
});

describe("updating a lead", () => {
  it("changes status and details with history; the phone is checked again; nothing changes when nothing changed", async () => {
    const r = await create(A, input({ status: "cold", next_follow_up: null }));
    expect(await errorOf(update(A, String(r.lead_id), input({ status: "hot", next_follow_up: null })))).toMatch(/LEAD_FOLLOW_UP_REQUIRED/);
    const current = (await db.query<{ phone: string }>("select phone from public.leads where id = $1", [r.lead_id])).rows[0].phone;
    const same = input({ phone: current, status: "hot", next_follow_up: inDays(2), notes: "Ready next week" });
    expect(await update(A, String(r.lead_id), same)).toMatchObject({ status: "ok" });
    const events = (await db.query<{ action: string; details: Row }>("select action, details from public.lead_events where lead_id = $1 order by occurred_at, action", [r.lead_id])).rows;
    expect(events.map((e) => e.action).sort()).toEqual(["created", "status_changed", "updated"]);
    expect(events.find((e) => e.action === "status_changed")?.details).toEqual({ from: "cold", to: "hot" });
    expect(await update(A, String(r.lead_id), same)).toMatchObject({ unchanged: true });

    const taken = nextPhone();
    await create(B, input({ phone: taken }));
    expect(await update(A, String(r.lead_id), { ...same, phone: taken })).toEqual({ status: "duplicate" });
    expect((await db.query<{ phone: string }>("select phone from public.leads where id = $1", [r.lead_id])).rows[0].phone).toBe(current);
  });

  it("an agent updates only their own; a Team Leader their team's; Super Admin any; others never; no direct writes", async () => {
    const mine = await create(A, input());
    const other = await create(B, input());
    expect(await errorOf(update(B, String(mine.lead_id), input()))).toMatch(/not allowed/);
    expect((await update(TL, String(mine.lead_id), input({ notes: "Team Leader called" }))).status).toBe("ok");
    expect(await errorOf(update(TL, String(other.lead_id), input()))).toMatch(/not allowed/);
    expect((await update(SA, String(other.lead_id), input({ notes: "Checked by Super Admin" }))).status).toBe("ok");
    expect(await errorOf(update(FU, String(mine.lead_id), input()))).toMatch(/not allowed/);
    expect(await errorOf(call(A, "update public.leads set status = 'cold' where id = $1", [mine.lead_id]))).toMatch(/permission denied/);
    expect(await errorOf(call(A, "insert into public.lead_events (lead_id, action, actor_id) values ($1, 'updated', $2)", [mine.lead_id, A]))).toMatch(/permission denied/);
    expect(await errorOf(db.query("delete from public.leads where id = $1", [mine.lead_id]))).toBeTruthy();
    expect(await errorOf(db.query("update public.lead_events set action = 'updated' where lead_id = $1", [mine.lead_id]))).toBeTruthy();
  });
});

describe("seeing leads", () => {
  it("agents see their own, Team Leaders their team's, Super Admin all; others see none", async () => {
    const a = await create(A, input());
    const b = await create(B, input());
    const visible = async (user: string) => (await call<{ id: string }>(user, "select id from public.leads")).rows.map((r) => r.id);
    expect(await visible(A)).toContain(a.lead_id);
    expect(await visible(A)).not.toContain(b.lead_id);
    expect(await visible(TL)).toContain(a.lead_id);
    expect(await visible(TL)).not.toContain(b.lead_id);
    expect(await visible(SA)).toEqual(expect.arrayContaining([a.lead_id, b.lead_id]));
    expect(await visible(FU)).toEqual([]);
    expect(await visible(BM)).toEqual([]);
    expect(await get(B, String(a.lead_id))).toBeNull();
    expect((await get(A, String(a.lead_id)))?.can_edit).toBe(true);
    expect(await errorOf(overview(FU))).toMatch(/not allowed/);
    const events = async (user: string) => (await call(user, "select * from public.lead_events where lead_id = $1", [a.lead_id])).rows.length;
    expect(await events(A)).toBe(1);
    expect(await events(B)).toBe(0);
  });

  it("the overview counts, filters and searches within the caller's leads", async () => {
    const name = `Searchable ${randomUUID().slice(0, 6)}`;
    const phone = nextPhone();
    const hot = await create(B, input({ full_name: name, phone, status: "hot", next_follow_up: today() }));
    await create(B, input({ status: "cold", next_follow_up: null, service: "other", service_other: "Business line" }));
    const all = await overview(B);
    expect(all.counts.total).toBe(all.counts.hot + all.counts.potential + all.counts.cold);
    expect(all.counts.due_today).toBeGreaterThanOrEqual(1);
    expect(all.rows.every((r) => r.agent === "Person 04")).toBe(true);
    expect((await overview(B, { q: name.toLowerCase() })).rows.map((r) => r.id)).toEqual([hot.lead_id]);
    expect((await overview(B, { q: phone.slice(-6) })).rows.map((r) => r.id)).toEqual([hot.lead_id]);
    expect((await overview(B, { q: phone })).rows.map((r) => r.id)).toEqual([hot.lead_id]);
    expect((await overview(B, { q: String(hot.lead_no).toLowerCase() })).rows.map((r) => r.id)).toEqual([hot.lead_id]);
    const cold = await overview(B, { status: "cold" });
    expect(cold.rows.every((r) => r.status === "cold")).toBe(true);
    expect(cold.counts.total).toBe(all.counts.total); // counts ignore the status filter
    expect((await overview(B, { service: "other" })).rows.every((r) => r.is_other)).toBe(true);
    expect((await overview(SA, { agent_id: B })).rows.every((r) => r.agent === "Person 04")).toBe(true);
    expect(await errorOf(overview(B, { branch_id: "nope" }))).toMatch(/LEAD_INVALID/);
    const people = (await call<{ id: string }>(TL, "select id from public.lead_people()")).rows.map((r) => r.id);
    expect(people).toContain(A);
    expect(people).not.toContain(B);
  });
});
