import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/** WhatsApp W5 — the sender, retries, re-checks, Meta's statuses and STOP (D-60, T-67). Made-up data only; no real Meta. */
let db: PGlite;

const SA = "fc000000-0000-4000-8000-000000000001"; // Super Admin
const MK = "fc000000-0000-4000-8000-000000000002"; // Marketing Manager
const A = "fc000000-0000-4000-8000-000000000003"; // agent
const FU = "fc000000-0000-4000-8000-000000000004"; // Follow-up Team

type Row = Record<string, unknown>;
type Item = { id: string; campaign_id: string; phone: string; vars: Record<string, string>; template: { meta_name: string; language: string } };
type Claim = { state: { state: string; left: number; used: number }; items: Item[] };
const call = <T extends Row = Row>(user: string | null, sql: string, params: unknown[] = []) =>
  as(db, user ? "authenticated" : "anon", user, () => db.query<T>(sql, params));
const service = <T extends Row = Row>(sql: string, params: unknown[] = []) => as(db, "service_role", null, () => db.query<T>(sql, params));
const claim = (n = 20) => service<{ r: Claim }>("select public.whatsapp_send_claim($1) as r", [n]).then((r) => r.rows[0].r);
const result = (id: string, ok: boolean, msg: string | null, category: string | null = null, code: string | null = null) =>
  service("select public.whatsapp_send_result($1, $2, $3, $4, $5, $6)", [id, ok, msg, ok ? 200 : 400, category, code]);
const statusOf = async (id: string) => (await db.query<{ status: string }>("select status from public.whatsapp_campaign_recipients where id = $1", [id])).rows[0].status;
const campaignStatus = async (id: string) => (await db.query<{ status: string }>("select status from public.whatsapp_campaigns where id = $1", [id])).rows[0].status;
const clock = (hhmm: string) =>
  db.query(`create or replace function app.whatsapp_local_time() returns time language sql stable set search_path = '' as $$ select '${hhmm}'::time $$`);
const ids: Record<string, string> = {};

let seq = 7400000;
const phone = () => `+25263${seq++}`;
const local = (e164: string) => `0${e164.slice(4)}`;

/** Leads (agreed) in their own new district, a saved audience of that district, and an approved campaign. */
async function approvedCampaign(names: string[]) {
  const district = (await db.query<{ id: string }>("insert into public.districts (city_id, name) values ($1, $2) returning id", [ids.hargeisa, `D ${seq++}`])).rows[0].id;
  const people: { name: string; phone: string; lead: string }[] = [];
  for (const name of names) {
    const p = phone();
    const lead = (await call<{ r: { lead_id: string } }>(A, "select public.lead_create($1::jsonb) as r", [JSON.stringify({
      client_request_id: randomUUID(), customer_kind: "individual", full_name: name, phone: local(p), service: ids.product,
      branch_id: ids.hq, district_id: district, area: "Market", status: "cold", next_follow_up: null,
    })])).rows[0].r.lead_id;
    await db.query("insert into public.whatsapp_consents (phone, agreed, source_type, source_id, recorded_by) values ($1, true, 'lead', $2, $3)", [p, lead, A]);
    people.push({ name, phone: p, lead });
  }
  const audience = (await call<{ id: string }>(MK, "select public.whatsapp_audience_save(null, $1, 'lead', $2::jsonb) as id",
    [`Audience ${seq++}`, JSON.stringify({ district_id: district })])).rows[0].id;
  const id = (await call<{ id: string }>(MK, "select public.whatsapp_campaign_save(null, $1::jsonb) as id", [JSON.stringify({
    name: `Campaign ${seq++}`, audience_id: audience, template_id: ids.template,
  })])).rows[0].id;
  await call(MK, "select public.whatsapp_campaign_submit($1)", [id]);
  await call(SA, "select public.whatsapp_campaign_approve($1)", [id]);
  const rows = (await db.query<{ id: string; full_name: string }>("select id, full_name from public.whatsapp_campaign_recipients where campaign_id = $1 and excluded is null", [id])).rows;
  const rid = (name: string) => rows.find((r) => r.full_name === name)!.id;
  return { id, people, rid };
}
const mine = (c: Claim, campaign: string) => c.items.filter((i) => i.campaign_id === campaign);

beforeAll(async () => {
  db = await createTestDatabase();
  const id = async (sql: string, p: unknown[] = []) => (await db.query<{ id: string }>(sql, p)).rows[0].id;
  ids.hargeisa = await id("select id from public.cities where name = 'Hargeisa'");
  ids.hq = await id("select id from public.branches where name = 'HQ' and city_id = $1", [ids.hargeisa]);
  ids.product = await id("select id from public.products where code = 'FTTA'");
  for (const [user, role] of [[SA, "super_admin"], [MK, "marketing_manager"], [A, "agent"], [FU, "follow_up"]] as const) {
    await createUser(db, { id: user, type: role === "agent" ? "temporary" : "permanent", otpVerified: true, fullName: `Person ${user.slice(-2)}` });
    await db.query("insert into public.user_roles (user_id, role_key) values ($1, $2)", [user, role]);
    await db.query("update public.user_profiles set city_id = $2 where id = $1", [user, ids.hargeisa]);
  }
  ids.template = (await call<{ id: string }>(MK, "select public.whatsapp_template_save(null, $1::jsonb) as id", [JSON.stringify({
    name: "Lead offer", audience: "lead", category: "marketing", language: "en", body: "Hello {{customer_name}}, we have an offer in {{city}}.",
    footer: "Reply STOP to stop these messages",
  })])).rows[0].id;
  await db.query("set session_replication_role = replica");
  await db.query("update public.whatsapp_templates set status = 'approved', submitted_at = now(), meta_name = 'lead_offer_v1_abc', is_active = true where id = $1", [ids.template]);
  await db.query("update public.whatsapp_config set mode = 'live', test_numbers = array['+252634999001'], daily_limit = 1000 where id");
  await db.query("set session_replication_role = origin");
  await clock("10:00");
}, 60_000);

describe("who may run the sender", () => {
  it("only the server (service_role); signed-in people and signed-out callers are refused", async () => {
    for (const sql of ["select public.whatsapp_send_claim(5)", "select public.whatsapp_status_update('wamid.x', 'read', now(), null)",
      "select public.whatsapp_stop_received('252634000000')", "select public.whatsapp_message_received()"]) {
      expect(await errorOf(call(SA, sql))).toMatch(/permission denied/);
      expect(await errorOf(call(null, sql))).toMatch(/permission denied/);
    }
    expect(await errorOf(call(SA, "select public.whatsapp_send_result($1, true, 'x', 200, null, null)", [randomUUID()]))).toMatch(/permission denied/);
    // People cannot pause, resume, test or read the sender overview without their permission.
    for (const user of [A, FU]) {
      expect(await errorOf(call(user, "select public.whatsapp_campaign_pause($1)", [randomUUID()]))).toMatch(/not allowed/);
      expect(await errorOf(call(user, "select public.whatsapp_campaign_test_info($1)", [randomUUID()]))).toMatch(/not allowed/);
    }
    expect(await errorOf(call(MK, "select public.whatsapp_sender_overview()"))).toMatch(/not allowed/);
    expect((await call<{ r: { state: string } }>(SA, "select public.whatsapp_sender_overview() as r")).rows[0].r.state).toBe("ok");
  });
});

describe("when the sender sends", () => {
  it("only when Live, 08:00–20:00, the campaign's time has come and Meta approved the template", async () => {
    const c = await approvedCampaign(["Hodan One", "Hodan Two"]);
    await db.query("update public.whatsapp_config set mode = 'test' where id");
    expect(await claim()).toMatchObject({ state: { state: "off" }, items: [] });
    await db.query("update public.whatsapp_config set mode = 'live' where id");
    await clock("21:00");
    expect((await claim()).state.state).toBe("hours");
    await clock("07:59");
    expect((await claim()).state.state).toBe("hours");
    await clock("10:00");
    const got = mine(await claim(), c.id);
    expect(got).toHaveLength(2);
    expect(got[0]).toMatchObject({ template: { meta_name: "lead_offer_v1_abc", language: "en" }, vars: expect.objectContaining({ city: "Hargeisa" }) });
    expect(await statusOf(got[0].id)).toBe("sending");
    expect(await campaignStatus(c.id)).toBe("sending");
    // Claimed people are not claimed again.
    expect(mine(await claim(), c.id)).toHaveLength(0);
    await result(got[0].id, true, "wamid.ONE");
    await result(got[1].id, true, "wamid.TWO");
    expect(await statusOf(got[0].id)).toBe("accepted");
    expect(await campaignStatus(c.id)).toBe("completed");
    expect(Number((await db.query<{ n: number }>("select count(*)::int as n from public.notifications where user_id = $1 and kind = 'wa_campaign_completed'", [MK])).rows[0].n)).toBe(1);
    expect(Number((await db.query<{ n: number }>("select count(*)::int as n from public.whatsapp_api_log where operation = 'campaign_send'")).rows[0].n)).toBe(2);
  });

  it("waits for a scheduled time and for Meta's approval of the template; a stopped template pauses the campaign", async () => {
    const c = await approvedCampaign(["Waiting Person"]);
    await db.query("set session_replication_role = replica");
    await db.query("update public.whatsapp_campaigns set send_at = now() + interval '1 day' where id = $1", [c.id]);
    await db.query("set session_replication_role = origin");
    expect(mine(await claim(), c.id)).toHaveLength(0);
    await db.query("update public.whatsapp_campaigns set send_at = null where id = $1", [c.id]);
    await db.query("update public.whatsapp_templates set status = 'pending', is_active = false where id = $1", [ids.template]);
    expect(mine(await claim(), c.id)).toHaveLength(0);
    expect(await campaignStatus(c.id)).toBe("approved");
    await db.query("update public.whatsapp_templates set status = 'paused', is_active = false where id = $1", [ids.template]);
    await claim();
    expect(await campaignStatus(c.id)).toBe("paused");
    expect(Number((await db.query<{ n: number }>("select count(*)::int as n from public.notifications where kind = 'wa_campaign_paused'")).rows[0].n)).toBeGreaterThan(0);
    expect(await errorOf(call(MK, "select public.whatsapp_campaign_resume($1)", [c.id]))).toMatch(/WA_CAMPAIGN_TEMPLATE_STATUS/);
    await db.query("update public.whatsapp_templates set status = 'approved', is_active = true where id = $1", [ids.template]);
    await call(MK, "select public.whatsapp_campaign_resume($1)", [c.id]);
    expect(await campaignStatus(c.id)).toBe("approved");
    const got = mine(await claim(), c.id);
    expect(got).toHaveLength(1);
    await result(got[0].id, true, "wamid.WAIT");
  });

  it("stops at the daily limit", async () => {
    const used = (await claim(0)).state.used;
    await db.query("update public.whatsapp_config set daily_limit = $1 where id", [used + 1]);
    const c = await approvedCampaign(["Limit A", "Limit B"]);
    const first = mine(await claim(), c.id);
    expect(first).toHaveLength(1);
    await result(first[0].id, true, "wamid.LIMIT");
    expect(await claim()).toMatchObject({ state: { state: "limit", left: 0 }, items: [] });
    await db.query("update public.whatsapp_config set daily_limit = 1000 where id");
    await call(MK, "select public.whatsapp_campaign_cancel($1, 'Test finished')", [c.id]);
  });
});

describe("each person is checked again, failures are retried", () => {
  it("skips people who opted out or whose lead closed since approval", async () => {
    const c = await approvedCampaign(["Stays In", "Opts Out", "Gets Lost"]);
    await db.query("insert into public.whatsapp_opt_outs (phone, reason, added_by) values ($1, 'customer_asked', $2)", [c.people[1].phone, SA]);
    await db.query("set session_replication_role = replica");
    await db.query("update public.leads set outcome = 'lost', lost_reason_id = (select id from public.lead_lost_reasons limit 1), lost_at = now(), lost_by = $2 where id = $1",
      [c.people[2].lead, A]);
    await db.query("set session_replication_role = origin");
    const got = mine(await claim(), c.id);
    expect(got.map((g) => g.phone)).toEqual([c.people[0].phone]);
    const skipped = (await db.query<{ full_name: string; skip_reason: string }>(
      "select full_name, skip_reason from public.whatsapp_campaign_recipients where campaign_id = $1 and status = 'skipped' order by full_name", [c.id])).rows;
    expect(skipped).toEqual([{ full_name: "Gets Lost", skip_reason: "lead_closed" }, { full_name: "Opts Out", skip_reason: "opted_out" }]);
    await result(got[0].id, true, "wamid.STAYS");
    expect(await campaignStatus(c.id)).toBe("completed");
  });

  it("retries temporary problems 3 times, fails permanent ones at once, never sends a claim twice", async () => {
    const c = await approvedCampaign(["Retry Me", "Wrong Number", "Stuck Claim"]);
    const r = c.rid("Retry Me");
    const first = mine(await claim(), c.id);
    expect(first).toHaveLength(3);
    await result(c.rid("Wrong Number"), false, null, "invalid_number", "131026");
    expect(await statusOf(c.rid("Wrong Number"))).toBe("failed");
    for (let attempt = 1; attempt <= 4; attempt++) {
      if (attempt > 1) {
        await db.query("update public.whatsapp_campaign_recipients set next_try_at = now() - interval '1 second' where id = $1", [r]);
        expect(mine(await claim(), c.id).map((i) => i.id)).toEqual([r]);
      }
      await result(r, false, null, "rate_limit", "131048");
    }
    expect((await db.query<{ status: string; attempts: number }>("select status, attempts from public.whatsapp_campaign_recipients where id = $1", [r])).rows[0])
      .toEqual({ status: "failed", attempts: 4 });
    // A claim that never got an answer (sender stopped) is marked failed, not sent again.
    await db.query("update public.whatsapp_campaign_recipients set claimed_at = now() - interval '11 minutes' where id = $1", [c.rid("Stuck Claim")]);
    await claim();
    expect((await db.query<{ status: string; error_category: string }>("select status, error_category from public.whatsapp_campaign_recipients where id = $1",
      [c.rid("Stuck Claim")])).rows[0]).toEqual({ status: "failed", error_category: "unknown" });
    expect(await campaignStatus(c.id)).toBe("completed");
    expect(await errorOf(result(r, true, "wamid.LATE"))).toMatch(/WA_NOT_FOUND/);
  });

  it("a set-up problem waits without using a try; a template problem pauses the campaign", async () => {
    const c = await approvedCampaign(["Setup Person"]);
    const [item] = mine(await claim(), c.id);
    await result(item.id, false, null, "auth", "190");
    expect((await db.query<{ status: string; attempts: number }>("select status, attempts from public.whatsapp_campaign_recipients where id = $1", [item.id])).rows[0])
      .toEqual({ status: "pending", attempts: 0 });
    await db.query("update public.whatsapp_campaign_recipients set next_try_at = null where id = $1", [item.id]);
    const [again] = mine(await claim(), c.id);
    await result(again.id, false, null, "template", "132001");
    expect(await campaignStatus(c.id)).toBe("paused");
    expect(await statusOf(item.id)).toBe("pending");
    await call(MK, "select public.whatsapp_campaign_cancel($1, 'Template is being fixed')", [c.id]);
    expect(await statusOf(item.id)).toBe("cancelled");
  });
});

describe("pause, resume and cancel the rest", () => {
  it("a paused campaign sends nothing; resume continues; cancel stops the rest and keeps what was sent", async () => {
    const c = await approvedCampaign(["Pause One", "Pause Two", "Pause Three"]);
    await call(MK, "select public.whatsapp_campaign_pause($1)", [c.id]);
    expect(await campaignStatus(c.id)).toBe("paused");
    expect(mine(await claim(), c.id)).toHaveLength(0);
    await call(SA, "select public.whatsapp_campaign_resume($1)", [c.id]);
    const got = mine(await claim(1), c.id);
    expect(got).toHaveLength(1);
    await result(got[0].id, true, "wamid.PAUSE1");
    await call(MK, "select public.whatsapp_campaign_cancel($1, 'Offer ended early')", [c.id]);
    expect(await campaignStatus(c.id)).toBe("cancelled");
    expect((await db.query<{ status: string; n: number }>(
      "select status, count(*)::int as n from public.whatsapp_campaign_recipients where campaign_id = $1 and excluded is null group by status order by status", [c.id])).rows)
      .toEqual([{ status: "accepted", n: 1 }, { status: "cancelled", n: 2 }]);
    expect(await errorOf(call(MK, "select public.whatsapp_campaign_resume($1)", [c.id]))).toMatch(/WA_CAMPAIGN_STATE/);
  });
});

describe("Meta's updates and STOP", () => {
  it("statuses only move forward; failed after delivery is ignored; unknown ids are logged unmatched", async () => {
    const c = await approvedCampaign(["Status Person"]);
    const [item] = mine(await claim(), c.id);
    await result(item.id, true, "wamid.STATUS");
    const update = (s: string, code: string | null = null) =>
      service<{ r: boolean }>("select public.whatsapp_status_update('wamid.STATUS', $1, now(), $2) as r", [s, code]).then((x) => x.rows[0].r);
    expect(await update("delivered")).toBe(true);
    expect(await update("sent")).toBe(true);
    expect(await statusOf(item.id)).toBe("delivered");
    await update("read");
    await update("failed", "131000");
    const row = (await db.query<{ status: string; delivered_at: string | null; read_at: string | null }>(
      "select status, delivered_at, read_at from public.whatsapp_campaign_recipients where id = $1", [item.id])).rows[0];
    expect(row.status).toBe("read");
    expect(row.delivered_at && row.read_at).toBeTruthy();
    expect((await service<{ r: boolean }>("select public.whatsapp_status_update('wamid.NOBODY', 'read', now(), null) as r")).rows[0].r).toBe(false);
    expect((await db.query<{ matched: boolean }>("select matched from public.whatsapp_webhook_log where meta_message_id = 'wamid.NOBODY'")).rows[0].matched).toBe(false);
    expect((await db.query<{ last_status_at: string | null }>("select last_status_at from public.whatsapp_config where id")).rows[0].last_status_at).toBeTruthy();
  });

  it("a STOP reply opts the number out at once and the next message to it is skipped", async () => {
    const c = await approvedCampaign(["Stop Sender", "Keeps Going"]);
    const digits = c.people[0].phone.slice(1);
    expect((await service<{ r: boolean }>("select public.whatsapp_stop_received($1) as r", [digits])).rows[0].r).toBe(true);
    expect((await service<{ r: boolean }>("select public.whatsapp_stop_received($1) as r", [digits])).rows[0].r).toBe(false);
    expect((await db.query<{ reason: string; added_by: string | null }>("select reason, added_by from public.whatsapp_opt_outs where phone = $1 and removed_at is null",
      [c.people[0].phone])).rows[0]).toEqual({ reason: "stop_reply", added_by: null });
    const got = mine(await claim(), c.id);
    expect(got.map((g) => g.phone)).toEqual([c.people[1].phone]);
    expect((await db.query<{ skip_reason: string }>("select skip_reason from public.whatsapp_campaign_recipients where id = $1", [c.rid("Stop Sender")])).rows[0].skip_reason)
      .toBe("opted_out");
    await result(got[0].id, true, "wamid.KEEPS");
    // Bad numbers are ignored; other replies are only counted.
    expect((await service<{ r: boolean }>("select public.whatsapp_stop_received('12') as r")).rows[0].r).toBe(false);
    await service("select public.whatsapp_message_received()");
    expect(Number((await db.query<{ n: number }>("select count(*)::int as n from public.whatsapp_webhook_log where kind = 'message'")).rows[0].n)).toBe(1);
  });
});

describe("test sends and settings", () => {
  it("test sends only to the test numbers, logged; the daily limit is checked", async () => {
    const c = await approvedCampaign(["Test Values"]);
    const info = (await call<{ r: { numbers: string[]; vars: Record<string, string>; template: { meta_name: string } } }>(MK,
      "select public.whatsapp_campaign_test_info($1) as r", [c.id])).rows[0].r;
    expect(info).toMatchObject({ numbers: ["+252634999001"], vars: expect.objectContaining({ customer_name: "Test Values" }), template: { meta_name: "lead_offer_v1_abc" } });
    await call(MK, "select public.whatsapp_campaign_test_log($1, '+252634999001', true, 200, null, null, 'wamid.TEST')", [c.id]);
    expect(await errorOf(call(MK, "select public.whatsapp_campaign_test_log($1, $2, true, 200, null, null, 'wamid.X')", [c.id, c.people[0].phone]))).toMatch(/WA_TEST_NUMBERS/);
    expect((await db.query<{ action: string }>("select action from public.whatsapp_campaign_events where campaign_id = $1 and action = 'test_sent'", [c.id])).rows).toHaveLength(1);
    await db.query("update public.whatsapp_config set mode = 'off' where id");
    expect(await errorOf(call(MK, "select public.whatsapp_campaign_test_info($1)", [c.id]))).toMatch(/WA_TEST_OFF/);
    await db.query("update public.whatsapp_config set mode = 'live' where id");
    await call(MK, "select public.whatsapp_campaign_cancel($1, 'Test finished')", [c.id]);

    expect(await errorOf(call(SA, "select public.whatsapp_config_save('live', array['0634999001'], null, 0)"))).toMatch(/WA_DAILY_LIMIT/);
    await call(SA, "select public.whatsapp_config_save('live', array['0634999001'], null, 500)");
    expect((await db.query<{ daily_limit: number }>("select daily_limit from public.whatsapp_config where id")).rows[0].daily_limit).toBe(500);
    await call(SA, "select public.whatsapp_config_save('live', array['0634999001'], null)");
    expect((await db.query<{ daily_limit: number }>("select daily_limit from public.whatsapp_config where id")).rows[0].daily_limit).toBe(500);
  });
});
