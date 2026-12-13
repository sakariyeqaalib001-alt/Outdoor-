import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/** Lead Management L2 — follow-ups and outcomes (D-59, T-60). Made-up data only. */
let db: PGlite;

const SA = "f9000000-0000-4000-8000-000000000001"; // Super Admin
const TL = "f9000000-0000-4000-8000-000000000002"; // Team Leader of A and A2
const A = "f9000000-0000-4000-8000-000000000003"; // agent, team
const A2 = "f9000000-0000-4000-8000-000000000004"; // agent, team
const B = "f9000000-0000-4000-8000-000000000005"; // agent, no team (Hargeisa)
const C = "f9000000-0000-4000-8000-000000000006"; // agent in Burco
const FU = "f9000000-0000-4000-8000-000000000007"; // Follow-up Team

type Row = Record<string, unknown>;
const call = <T extends Row = Row>(user: string | null, sql: string, params: unknown[] = []) =>
  as(db, user ? "authenticated" : "anon", user, () => db.query<T>(sql, params));
const ids: Record<string, string> = {};

let phoneSeq = 8000000;
const nextPhone = () => `063${phoneSeq++}`;
let indexSeq = 63000000;
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Mogadishu" }).format(new Date());
const inDays = (n: number) => {
  const d = new Date(`${today()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

async function lead(user: string, overrides: Record<string, unknown> = {}) {
  const phone = (overrides.phone as string) ?? nextPhone();
  const r = (await call<{ r: Record<string, unknown> }>(user, "select public.lead_create($1::jsonb) as r", [JSON.stringify({
    client_request_id: randomUUID(), customer_kind: "individual", full_name: "Follow Customer", phone, service: ids.ftta,
    branch_id: ids.hq, district_id: ids.district, area: "Near the market", status: "hot", next_follow_up: inDays(1), ...overrides,
  })])).rows[0].r;
  return { id: String(r.lead_id), no: String(r.lead_no), phone };
}
const followUp = (user: string, leadId: string, p: Record<string, unknown>) =>
  call<{ r: Record<string, unknown> }>(user, "select public.lead_follow_up($1, $2::jsonb) as r", [leadId, JSON.stringify({
    method: "call", reached: true, comment: "Spoke with the customer", action: "continue", status: "potential", next_follow_up: inDays(7), ...p,
  })]).then((x) => x.rows[0].r);
const leadRow = async (id: string) =>
  (await db.query<Row>("select status, outcome, next_follow_up::text, agent_id, lost_reason_id, converted_sale_id from public.leads where id = $1", [id])).rows[0];
const eventsOf = async (id: string) =>
  (await db.query<{ action: string; details: Row }>("select action, details from public.lead_events where lead_id = $1 order by occurred_at, action", [id])).rows;
const reason = async (name = "Too expensive") => (await db.query<{ id: string }>("select id from public.lead_lost_reasons where name = $1", [name])).rows[0].id;

/** A New sale by the agent, approved by their Team Leader (normal functions, equipment from the team stock). */
async function sale(agent: string, phone: string) {
  const r = (await call<{ r: { sale_id: string } }>(agent, "select public.create_sale($1::jsonb) as r", [JSON.stringify({
    client_request_id: randomUUID(), customer_type: "new", full_name: "Follow Customer", phone, index: String(indexSeq++),
    district_id: ids.district, area: "Market", branch_id: ids.hq, plan_id: ids.fttaBasic, months_paid: 1, free_month: false,
  })])).rows[0].r;
  return r.sale_id;
}
const approve = (sale: string) =>
  call(TL, "select public.approve_sale($1, $2::jsonb)", [sale, JSON.stringify([{ item_id: ids.router, quantity: 1 }])]);

beforeAll(async () => {
  db = await createTestDatabase();
  const id = async (sql: string, p: unknown[] = []) => (await db.query<{ id: string }>(sql, p)).rows[0].id;
  ids.hargeisa = await id("select id from public.cities where name = 'Hargeisa'");
  ids.burco = await id("select id from public.cities where name = 'Burco'");
  ids.hq = await id("select id from public.branches where name = 'HQ' and city_id = $1", [ids.hargeisa]);
  ids.district = await id("insert into public.districts (city_id, name) values ($1, 'Follow District') returning id", [ids.hargeisa]);
  ids.burcoDistrict = await id("insert into public.districts (city_id, name) values ($1, 'Follow Burco') returning id", [ids.burco]);
  ids.ftta = await id("select id from public.products where code = 'FTTA'");
  ids.fttaBasic = await id("select pl.id from public.plans pl join public.products p on p.id = pl.product_id where p.code = 'FTTA' and pl.name = 'SO-Basic'");
  ids.router = await id("select id from public.stock_items where code = 'WIFI_ROUTER'");
  const people: [string, string[], string][] = [
    [SA, ["super_admin"], ids.hargeisa], [TL, ["team_leader"], ids.hargeisa], [A, ["agent"], ids.hargeisa], [A2, ["agent"], ids.hargeisa],
    [B, ["agent"], ids.hargeisa], [C, ["agent"], ids.burco], [FU, ["follow_up"], ids.hargeisa],
  ];
  for (const [user, roles, city] of people) {
    await createUser(db, { id: user, type: roles.includes("agent") ? "temporary" : "permanent", otpVerified: true, fullName: `Person ${user.slice(-2)}` });
    for (const role of roles) await db.query("insert into public.user_roles (user_id, role_key) values ($1, $2)", [user, role]);
    await db.query("update public.user_profiles set city_id = $2 where id = $1", [user, city]);
  }
  const team = await id("insert into public.teams (name, city_id, team_leader_id) values ('Follow Team', $1, $2) returning id", [ids.hargeisa, TL]);
  await db.query("insert into public.team_members (user_id, team_id) values ($1, $3), ($2, $3)", [A, A2, team]);
  const loc = await id("select id from public.stock_locations where team_id = $1", [team]);
  await db.query("insert into public.stock_movements (movement_type, item_id, quantity, to_location_id) values ('transfer_in', $1, 50, $2)", [ids.router, loc]);
}, 60_000);

describe("recording a follow-up", () => {
  it("keeps following up: new status and date, the record, the history and last activity", async () => {
    const l = await lead(A, { status: "cold", next_follow_up: null });
    await db.query("update public.leads set last_activity_at = now() - interval '10 days' where id = $1", [l.id]);
    expect(await followUp(A, l.id, { method: "visit", reached: false, status: "hot", next_follow_up: inDays(2) })).toMatchObject({ status: "ok", outcome: "open" });
    expect(await leadRow(l.id)).toMatchObject({ status: "hot", outcome: "open", next_follow_up: inDays(2) });
    const f = (await db.query<Row>("select method, reached, status_before, status_after, created_by from public.lead_follow_ups where lead_id = $1", [l.id])).rows;
    expect(f).toEqual([{ method: "visit", reached: false, status_before: "cold", status_after: "hot", created_by: A }]);
    expect((await eventsOf(l.id)).map((e) => e.action).sort()).toEqual(["created", "follow_up", "status_changed"]);
    const active = (await db.query<{ recent: boolean }>("select last_activity_at > now() - interval '1 minute' as recent from public.leads where id = $1", [l.id])).rows[0];
    expect(active.recent).toBe(true);
  });

  it("checks the comment, the date rules and the method", async () => {
    const l = await lead(A);
    expect(await errorOf(followUp(A, l.id, { comment: "x" }))).toMatch(/LEAD_COMMENT/);
    expect(await errorOf(followUp(A, l.id, { status: "hot", next_follow_up: inDays(10) }))).toMatch(/LEAD_FOLLOW_UP_RANGE/);
    expect(await errorOf(followUp(A, l.id, { status: "potential", next_follow_up: null }))).toMatch(/LEAD_FOLLOW_UP_REQUIRED/);
    expect(await errorOf(followUp(A, l.id, { method: "email" }))).toMatch(/LEAD_INVALID/);
    expect((await followUp(A, l.id, { status: "cold", next_follow_up: null })).status).toBe("ok");
  });

  it("closes as Lost with an active reason; the lead is then closed and its phone free for a new lead", async () => {
    const l = await lead(A);
    expect(await errorOf(followUp(A, l.id, { action: "lost", lost_reason_id: null }))).toMatch(/LEAD_LOST_REASON/);
    const r = await reason();
    expect(await followUp(A, l.id, { action: "lost", lost_reason_id: r, comment: "Found it too expensive" })).toMatchObject({ outcome: "lost" });
    expect(await leadRow(l.id)).toMatchObject({ outcome: "lost", lost_reason_id: r });
    expect((await eventsOf(l.id)).find((e) => e.action === "lost")?.details).toEqual({ reason: "Too expensive" });
    expect(await errorOf(followUp(A, l.id, {}))).toMatch(/LEAD_CLOSED/);
    expect((await lead(B, { phone: l.phone })).id).toBeTruthy(); // another agent may register the phone again
    const off = (await call<{ id: string }>(SA, "select public.lead_lost_reason_save(null, 'Old reason', false) as id")).rows[0].id;
    expect(await errorOf(followUp(A, (await lead(A)).id, { action: "lost", lost_reason_id: off }))).toMatch(/LEAD_LOST_REASON/);
  });

  it("only the lead's agent and their Team Leader record follow-ups — not Super Admin, other agents or the Follow-up Team", async () => {
    const l = await lead(A);
    expect((await followUp(TL, l.id, { comment: "Team Leader called" })).status).toBe("ok");
    expect(await errorOf(followUp(SA, l.id, {}))).toMatch(/not allowed/);
    expect(await errorOf(followUp(B, l.id, {}))).toMatch(/not allowed/);
    expect(await errorOf(followUp(FU, l.id, {}))).toMatch(/not allowed/);
    expect(await errorOf(call(A, "insert into public.lead_follow_ups (lead_id, method, reached, comment, status_before, status_after, created_by) values ($1, 'call', true, 'Fake', 'hot', 'hot', $2)", [l.id, A]))).toMatch(/permission denied/);
    expect(await errorOf(db.query("update public.lead_follow_ups set comment = 'Changed' where lead_id = $1", [l.id]))).toBeTruthy();
    expect((await call(A, "select * from public.lead_follow_ups where lead_id = $1", [l.id])).rows.length).toBe(1);
    expect((await call(B, "select * from public.lead_follow_ups where lead_id = $1", [l.id])).rows.length).toBe(0);
  });
});

describe("moving a lead to another agent", () => {
  it("a Team Leader moves within the team, Super Admin to anyone of the lead's city; the new agent is told", async () => {
    const l = await lead(A);
    const options = (await call<{ id: string }>(TL, "select id from public.lead_assignable_agents($1)", [l.id])).rows.map((r) => r.id).sort();
    expect(options).toEqual([TL, A2].sort());
    expect(await errorOf(call(TL, "select public.lead_reassign($1, $2, 'Agent on leave')", [l.id, B]))).toMatch(/LEAD_AGENT/);
    expect(await errorOf(call(TL, "select public.lead_reassign($1, $2, 'x')", [l.id, A2]))).toMatch(/LEAD_REASON/);
    await call(TL, "select public.lead_reassign($1, $2, 'Agent on leave')", [l.id, A2]);
    expect((await leadRow(l.id)).agent_id).toBe(A2);
    expect((await eventsOf(l.id)).find((e) => e.action === "reassigned")?.details).toMatchObject({ from: A, to: A2, reason: "Agent on leave" });
    expect((await db.query<Row>("select kind, entity_id from public.notifications where user_id = $1 and kind = 'lead_assigned'", [A2])).rows)
      .toEqual([{ kind: "lead_assigned", entity_id: l.id }]);
    // Super Admin: anyone of the lead's city (B), never someone of another city (C) or a Super Admin.
    await call(SA, "select public.lead_reassign($1, $2, 'Covering the area now')", [l.id, B]);
    expect((await leadRow(l.id)).agent_id).toBe(B);
    expect(await errorOf(call(SA, "select public.lead_reassign($1, $2, 'Other city agent')", [l.id, C]))).toMatch(/LEAD_AGENT/);
    expect(await errorOf(call(SA, "select public.lead_reassign($1, $2, 'To the Super Admin')", [l.id, SA]))).toMatch(/LEAD_AGENT/);
  });

  it("agents cannot move leads; outsiders are refused", async () => {
    const l = await lead(A);
    expect(await errorOf(call(A, "select public.lead_reassign($1, $2, 'Give it away')", [l.id, A2]))).toMatch(/not allowed/);
    expect(await errorOf(call(A, "select * from public.lead_assignable_agents($1)", [l.id]))).toMatch(/not allowed/);
    const other = await lead(B);
    expect(await errorOf(call(TL, "select public.lead_reassign($1, $2, 'Not my team lead')", [other.id, A]))).toMatch(/not allowed/);
  });
});

describe("reopening a Lost lead", () => {
  it("Team Leader or Super Admin reopens with a reason and a valid date, unless the phone has another open lead", async () => {
    const l = await lead(A);
    await followUp(A, l.id, { action: "lost", lost_reason_id: await reason("Not reachable"), comment: "No answer three times" });
    expect(await errorOf(call(A, "select public.lead_reopen($1, $2::jsonb)", [l.id, JSON.stringify({ reason: "Customer called back", status: "hot", next_follow_up: inDays(1) })]))).toMatch(/not allowed/);
    expect(await errorOf(call(TL, "select public.lead_reopen($1, $2::jsonb)", [l.id, JSON.stringify({ reason: "Called", status: "hot", next_follow_up: null })]))).toMatch(/LEAD_FOLLOW_UP_REQUIRED/);
    await call(TL, "select public.lead_reopen($1, $2::jsonb)", [l.id, JSON.stringify({ reason: "Customer called back", status: "hot", next_follow_up: inDays(1) })]);
    expect(await leadRow(l.id)).toMatchObject({ outcome: "open", status: "hot", lost_reason_id: null });
    expect((await eventsOf(l.id)).some((e) => e.action === "reopened")).toBe(true);

    const m = await lead(A);
    await followUp(A, m.id, { action: "lost", lost_reason_id: await reason(), comment: "Too expensive for now" });
    await lead(B, { phone: m.phone });
    expect(await errorOf(call(SA, "select public.lead_reopen($1, $2::jsonb)", [m.id, JSON.stringify({ reason: "Try again", status: "cold" })]))).toMatch(/LEAD_PHONE_OPEN/);
    expect(await errorOf(call(SA, "select public.lead_reopen($1, $2::jsonb)", [l.id, JSON.stringify({ reason: "Already open lead", status: "cold" })]))).toMatch(/LEAD_NOT_LOST/);
  });
});

describe("converted automatically by an approved sale", () => {
  it("an open lead with the sale's phone becomes Converted at approval, linked to the sale; the agent is told", async () => {
    const l = await lead(A);
    const s = await sale(A, l.phone);
    expect((await leadRow(l.id)).outcome).toBe("open"); // waiting for approval: not yet
    await approve(s);
    expect(await leadRow(l.id)).toMatchObject({ outcome: "converted", converted_sale_id: s });
    expect((await eventsOf(l.id)).find((e) => e.action === "converted")?.details).toEqual({ sale_id: s, was: "open" });
    expect((await db.query<Row>("select kind from public.notifications where user_id = $1 and entity_id = $2", [A, l.id])).rows)
      .toEqual([{ kind: "lead_converted" }]);
    expect(await errorOf(followUp(A, l.id, {}))).toMatch(/LEAD_CLOSED/);
  });

  it("another agent's sale also converts the lead (credit stays with the lead's agent); a Lost lead converts too", async () => {
    const l = await lead(B);
    await followUp(B, l.id, { action: "lost", lost_reason_id: await reason(), comment: "Said it was too expensive" });
    const s = await sale(A2, l.phone);
    await approve(s);
    expect(await leadRow(l.id)).toMatchObject({ outcome: "converted", converted_sale_id: s, agent_id: B, lost_reason_id: null });
  });

  it("not when the lead is older than the conversion window, nor for a rejected sale", async () => {
    const old = await lead(A);
    await db.query("update public.leads set created_at = now() - interval '120 days' where id = $1", [old.id]);
    await approve(await sale(A, old.phone));
    expect((await leadRow(old.id)).outcome).toBe("open");

    const l = await lead(A);
    const s = await sale(A, l.phone);
    await call(TL, "select public.reject_sale($1, 'Wrong plan chosen')", [s]);
    expect((await leadRow(l.id)).outcome).toBe("open");
  });
});

describe("reminders and the overview", () => {
  it("one 'follow-up due today' message per lead per day, for the lead's agent, made when they open the app", async () => {
    const due = await lead(A2, { next_follow_up: today() });
    await lead(A2, { next_follow_up: inDays(1) });
    const first = (await call<{ n: number }>(A2, "select public.lead_reminders_for_me() as n")).rows[0].n;
    expect(first).toBeGreaterThanOrEqual(1);
    expect((await call<{ n: number }>(A2, "select public.lead_reminders_for_me() as n")).rows[0].n).toBe(0);
    const msgs = (await db.query<Row>("select entity_id, data from public.notifications where user_id = $1 and kind = 'lead_follow_up_due'", [A2])).rows;
    expect(msgs.some((m) => m.entity_id === due.id)).toBe(true);
    expect((await call<{ n: number }>(SA, "select public.lead_reminders_for_me() as n")).rows[0].n).toBe(0);
    expect((await call<{ n: number }>(FU, "select public.lead_reminders_for_me() as n")).rows[0].n).toBe(0);
  });

  it("shows open leads by default, counts No activity and Converted, and filters by outcome", async () => {
    const stale = await lead(A);
    await db.query("update public.leads set last_activity_at = now() - interval '61 days' where id = $1", [stale.id]);
    const ov = (user: string, p: Record<string, unknown> = {}) =>
      call<{ r: { counts: Record<string, number>; rows: Row[] } }>(user, "select public.leads_overview($1::jsonb) as r", [JSON.stringify(p)]).then((x) => x.rows[0].r);
    const open = await ov(TL);
    expect(open.rows.every((r) => r.outcome === "open")).toBe(true);
    expect(open.counts.stale).toBeGreaterThanOrEqual(1);
    expect(open.counts.converted).toBeGreaterThanOrEqual(1);
    expect((await ov(TL, { stale: "1" })).rows.map((r) => r.id)).toContain(stale.id);
    expect((await ov(TL, { outcome: "converted" })).rows.every((r) => r.outcome === "converted")).toBe(true);
    expect((await ov(TL, { outcome: "lost" })).rows.every((r) => r.outcome === "lost")).toBe(true);
    expect(await errorOf(ov(TL, { outcome: "won" }))).toMatch(/LEAD_INVALID/);
    const detail = (await call<{ r: Row }>(TL, "select public.lead_get($1) as r", [stale.id])).rows[0].r;
    expect(detail).toMatchObject({ stale: true, can_follow_up: true, can_reassign: true, can_reopen: false });
    const mine = (await call<{ r: Row }>(A, "select public.lead_get($1) as r", [stale.id])).rows[0].r;
    expect(mine).toMatchObject({ can_follow_up: true, can_reassign: false });
    const admin = (await call<{ r: Row }>(SA, "select public.lead_get($1) as r", [stale.id])).rows[0].r;
    expect(admin).toMatchObject({ can_follow_up: false, can_reassign: true, can_edit: true });
  });
});
