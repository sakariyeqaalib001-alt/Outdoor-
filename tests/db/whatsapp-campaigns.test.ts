import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/** WhatsApp W4 — campaigns: draft, approval by someone else, the fixed recipient list (D-60, T-66). Made-up data only. */
let db: PGlite;

const SA = "fd000000-0000-4000-8000-000000000001"; // Super Admin
const MK = "fd000000-0000-4000-8000-000000000002"; // Marketing Manager
const A = "fd000000-0000-4000-8000-000000000003"; // agent
const FU = "fd000000-0000-4000-8000-000000000004"; // Follow-up Team
const TL = "fd000000-0000-4000-8000-000000000005"; // Team Leader

type Row = Record<string, unknown>;
type Summary = { total: number; eligible: number; excluded: Record<string, number>; sample: { name: string; phone: string; vars: Record<string, string> }[] };
const call = <T extends Row = Row>(user: string | null, sql: string, params: unknown[] = []) =>
  as(db, user ? "authenticated" : "anon", user, () => db.query<T>(sql, params));
const ids: Record<string, string> = {};

let seq = 7300000;
const phone = () => `+25263${seq++}`;
const local = (e164: string) => `0${e164.slice(4)}`;
const agree = (p: string) =>
  db.query("insert into public.whatsapp_consents (phone, agreed, source_type, source_id, recorded_by) values ($1, true, 'lead', $2, $3)", [p, randomUUID(), A]);

/** An Open lead (with consent unless told otherwise). */
async function lead(name: string, opts: { agreed?: boolean } = {}) {
  const p = phone();
  await call(A, "select public.lead_create($1::jsonb)", [JSON.stringify({
    client_request_id: randomUUID(), customer_kind: "individual", full_name: name, phone: local(p), service: ids.product,
    branch_id: ids.hq, district_id: ids.district, area: "Market", status: "cold", next_follow_up: null,
  })]);
  if (opts.agreed !== false) await agree(p);
  return p;
}

const template = (user: string, body: string, audience = "lead") =>
  call<{ id: string }>(user, "select public.whatsapp_template_save(null, $1::jsonb) as id", [JSON.stringify({
    name: `Template ${seq++}`, audience, category: "marketing", language: "en", body, footer: "Reply STOP to stop these messages",
  })]).then((r) => r.rows[0].id);
const audience = (user: string, group: string, filters: Row = {}) =>
  call<{ id: string }>(user, "select public.whatsapp_audience_save(null, $1, $2, $3::jsonb) as id", [`Audience ${seq++}`, group, JSON.stringify(filters)])
    .then((r) => r.rows[0].id);
const save = (user: string, id: string | null, p: Row) =>
  call<{ id: string }>(user, "select public.whatsapp_campaign_save($1, $2::jsonb) as id", [id, JSON.stringify(p)]).then((r) => r.rows[0].id);
const preview = (user: string, aud: string, tpl: string) =>
  call<{ r: Summary }>(user, "select public.whatsapp_campaign_preview($1, $2) as r", [aud, tpl]).then((r) => r.rows[0].r);
const status = async (id: string) => (await db.query<{ status: string }>("select status from public.whatsapp_campaigns where id = $1", [id])).rows[0].status;
const notes = async (user: string, kind: string) =>
  Number((await db.query<{ n: number }>("select count(*)::int as n from public.notifications where user_id = $1 and kind = $2", [user, kind])).rows[0].n);

/** A day ahead at hh:mm East Africa Time, as an ISO time. */
const eat = (days: number, hhmm: string) => {
  const d = new Date(Date.now() + days * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Africa/Mogadishu" });
  return `${d}T${hhmm}:00+03:00`;
};

beforeAll(async () => {
  db = await createTestDatabase();
  const id = async (sql: string, p: unknown[] = []) => (await db.query<{ id: string }>(sql, p)).rows[0].id;
  ids.hargeisa = await id("select id from public.cities where name = 'Hargeisa'");
  ids.hq = await id("select id from public.branches where name = 'HQ' and city_id = $1", [ids.hargeisa]);
  ids.district = await id("insert into public.districts (city_id, name) values ($1, 'Campaign District') returning id", [ids.hargeisa]);
  ids.product = await id("select id from public.products where code = 'FTTA'");
  for (const [user, role] of [[SA, "super_admin"], [MK, "marketing_manager"], [A, "agent"], [FU, "follow_up"], [TL, "team_leader"]] as const) {
    await createUser(db, { id: user, type: role === "agent" ? "temporary" : "permanent", otpVerified: true, fullName: `Person ${user.slice(-2)}` });
    await db.query("insert into public.user_roles (user_id, role_key) values ($1, $2)", [user, role]);
    await db.query("update public.user_profiles set city_id = $2 where id = $1", [user, ids.hargeisa]);
  }
  await lead("Asha Lead");
  await lead("Omar Lead");
  await lead("Never Asked", { agreed: false });
  ids.audience = await audience(MK, "lead");
  ids.template = await template(MK, "Hello {{customer_name}}, our team in {{city}} has an offer for you.");
}, 60_000);

describe("who may prepare and approve campaigns", () => {
  it("Marketing Manager and Super Admin only; everyone else and signed-out callers refused", async () => {
    for (const key of ["whatsapp.campaigns", "whatsapp.campaigns_approve"]) {
      expect((await db.query<Row>("select role_key from public.role_permissions where permission_key = $1 order by 1", [key])).rows.map((x) => x.role_key))
        .toEqual(["marketing_manager", "super_admin"]);
    }
    for (const user of [A, FU, TL]) {
      expect(await errorOf(preview(user, ids.audience, ids.template))).toMatch(/not allowed/);
      expect(await errorOf(save(user, null, { name: "Mine", audience_id: ids.audience, template_id: ids.template }))).toMatch(/not allowed/);
      expect(await errorOf(call(user, "select public.whatsapp_campaign_list()"))).toMatch(/not allowed/);
      expect(await errorOf(call(user, "select public.whatsapp_campaign_options()"))).toMatch(/not allowed/);
      expect((await call(user, "select * from public.whatsapp_campaigns")).rows).toEqual([]);
      expect((await call(user, "select * from public.whatsapp_campaign_recipients")).rows).toEqual([]);
    }
    expect(await errorOf(as(db, "anon", null, () => db.query("select public.whatsapp_campaign_list()")))).toMatch(/permission denied/);
    expect(await errorOf(call(MK, "insert into public.whatsapp_campaigns (name, audience_id, audience, template_id, created_by) values ('x', $1, 'lead', $2, $3)",
      [ids.audience, ids.template, MK]))).toMatch(/permission denied/);
  });
});

describe("the template and the time", () => {
  it("only a template of the group that Meta has not rejected and that is not switched off", async () => {
    const other = await template(MK, "Hi {{customer_name}}, your voucher {{voucher_code}} is waiting.", "voucher");
    expect(await errorOf(preview(MK, ids.audience, other))).toMatch(/WA_CAMPAIGN_TEMPLATE/);
    const anyGroup = await template(MK, "Hi {{customer_name}} in {{city}}, call {{support_contact}} today.", "all");
    expect((await preview(MK, ids.audience, anyGroup)).total).toBe(3);
    const rejected = await template(MK, "Hello {{customer_name}}, something new.");
    await db.query("set session_replication_role = replica");
    await db.query("update public.whatsapp_templates set status = 'rejected', submitted_at = now() where id = $1", [rejected]);
    const off = await template(MK, "Hello {{customer_name}}, something else.");
    await db.query("update public.whatsapp_templates set status = 'approved', submitted_at = now(), is_active = false where id = $1", [off]);
    await db.query("set session_replication_role = origin");
    expect(await errorOf(preview(MK, ids.audience, rejected))).toMatch(/WA_CAMPAIGN_TEMPLATE_STATUS/);
    expect(await errorOf(save(MK, null, { name: "Off template", audience_id: ids.audience, template_id: off }))).toMatch(/WA_CAMPAIGN_TEMPLATE_STATUS/);
    // A switched-off audience cannot be used.
    const offAudience = await audience(MK, "lead");
    await call(MK, "select public.whatsapp_audience_set_active($1, false)", [offAudience]);
    expect(await errorOf(save(MK, null, { name: "Off audience", audience_id: offAudience, template_id: ids.template }))).toMatch(/WA_CAMPAIGN_AUDIENCE/);
  });

  it("a chosen time is in the future, 08:00–20:00 East Africa Time", async () => {
    const base = { name: "Timed", audience_id: ids.audience, template_id: ids.template };
    expect(await errorOf(save(MK, null, { ...base, send_at: eat(1, "21:00") }))).toMatch(/WA_CAMPAIGN_TIME/);
    expect(await errorOf(save(MK, null, { ...base, send_at: eat(1, "07:30") }))).toMatch(/WA_CAMPAIGN_TIME/);
    expect(await errorOf(save(MK, null, { ...base, send_at: eat(-1, "10:00") }))).toMatch(/WA_CAMPAIGN_TIME/);
    expect(await errorOf(save(MK, null, { ...base, send_at: "not a time" }))).toMatch(/WA_CAMPAIGN_INPUT/);
    expect(await save(MK, null, { ...base, send_at: eat(1, "10:00") })).toBeTruthy();
  });
});

describe("draft → approval → fixed list", () => {
  it("nobody approves their own; a rejected campaign is fixed and sent again; approval fixes the people", async () => {
    const id = await save(MK, null, { name: "Hot leads December", audience_id: ids.audience, template_id: ids.template });
    expect(await status(id)).toBe("draft");
    const before = await preview(MK, ids.audience, ids.template);
    expect(before).toMatchObject({ total: 3, eligible: 2, excluded: expect.objectContaining({ not_agreed: 1 }) });
    expect(before.sample[0].vars).toMatchObject({ customer_name: "Asha Lead", city: "Hargeisa" });

    await call(MK, "select public.whatsapp_campaign_submit($1)", [id]);
    expect(await status(id)).toBe("pending");
    expect(await notes(SA, "wa_campaign_pending")).toBe(1);
    expect(await notes(MK, "wa_campaign_pending")).toBe(0);
    expect(await errorOf(call(MK, "select public.whatsapp_campaign_approve($1)", [id]))).toMatch(/WA_CAMPAIGN_SELF/);
    expect(await errorOf(call(MK, "select public.whatsapp_campaign_reject($1, 'Not mine to reject')", [id]))).toMatch(/WA_CAMPAIGN_SELF/);
    expect(await errorOf(save(MK, id, { name: "Changed", audience_id: ids.audience, template_id: ids.template }))).toMatch(/WA_CAMPAIGN_LOCKED/);
    expect(await errorOf(call(SA, "select public.whatsapp_campaign_reject($1, 'x')", [id]))).toMatch(/WA_CAMPAIGN_REASON/);

    await call(SA, "select public.whatsapp_campaign_reject($1, 'Please send it on Saturday morning')", [id]);
    expect(await status(id)).toBe("rejected");
    expect(await notes(MK, "wa_campaign_rejected")).toBe(1);
    await save(MK, id, { name: "Hot leads December", audience_id: ids.audience, template_id: ids.template, send_at: eat(2, "09:00") });
    await call(MK, "select public.whatsapp_campaign_submit($1)", [id]);
    expect(await notes(SA, "wa_campaign_pending")).toBe(2);

    expect((await call<{ n: number }>(SA, "select public.whatsapp_campaign_approve($1) as n", [id])).rows[0].n).toBe(2);
    expect(await status(id)).toBe("approved");
    expect(await notes(MK, "wa_campaign_approved")).toBe(1);
    const people = (await call<{ full_name: string; excluded: string | null; status: string }>(MK,
      "select full_name, excluded, status from public.whatsapp_campaign_recipients where campaign_id = $1 order by full_name", [id])).rows;
    expect(people).toEqual([
      { full_name: "Asha Lead", excluded: null, status: "pending" },
      { full_name: "Never Asked", excluded: "not_agreed", status: "left_out" },
      { full_name: "Omar Lead", excluded: null, status: "pending" },
    ]);
    // A new person who agrees later does not join an approved campaign.
    await lead("Late Joiner");
    expect(Number((await db.query<{ n: number }>("select count(*)::int as n from public.whatsapp_campaign_recipients where campaign_id = $1", [id])).rows[0].n)).toBe(3);
    expect(await errorOf(call(SA, "select public.whatsapp_campaign_approve($1)", [id]))).toMatch(/WA_CAMPAIGN_STATE/);
    // History, and the page's read.
    const got = (await call<{ r: { events: { action: string }[]; campaign: { decided_by_name: string } } }>(MK, "select public.whatsapp_campaign_get($1) as r", [id])).rows[0].r;
    expect(got.events.map((e) => e.action).reverse()).toEqual(["created", "submitted", "rejected", "edited", "submitted", "approved"]);
    expect(got.campaign.decided_by_name).toBe(`Person ${SA.slice(-2)}`);
    expect((await call<{ r: unknown[] }>(SA, "select public.whatsapp_campaign_list() as r")).rows[0].r.length).toBeGreaterThan(0);

    // Cancel: its people stay on record, marked cancelled; nothing else can happen to it.
    expect(await errorOf(call(MK, "select public.whatsapp_campaign_cancel($1, '')", [id]))).toMatch(/WA_CAMPAIGN_REASON/);
    await call(MK, "select public.whatsapp_campaign_cancel($1, 'Offer was withdrawn')", [id]);
    expect(await status(id)).toBe("cancelled");
    expect((await db.query<{ status: string }>("select distinct status from public.whatsapp_campaign_recipients where campaign_id = $1 and excluded is null", [id])).rows)
      .toEqual([{ status: "cancelled" }]);
    expect(await errorOf(call(MK, "select public.whatsapp_campaign_submit($1)", [id]))).toMatch(/WA_CAMPAIGN_STATE/);
    expect(await errorOf(db.query("delete from public.whatsapp_campaigns where id = $1", [id]))).toBeTruthy();

    // Duplicate → a new Draft.
    const copy = (await call<{ id: string }>(MK, "select public.whatsapp_campaign_duplicate($1) as id", [id])).rows[0].id;
    expect(await status(copy)).toBe("draft");
  });

  it("a Super Admin's campaign is approved by the Marketing Manager", async () => {
    const id = await save(SA, null, { name: "Admin campaign", audience_id: ids.audience, template_id: ids.template });
    await call(SA, "select public.whatsapp_campaign_submit($1)", [id]);
    expect(await notes(MK, "wa_campaign_pending")).toBe(1);
    expect(await errorOf(call(SA, "select public.whatsapp_campaign_approve($1)", [id]))).toMatch(/WA_CAMPAIGN_SELF/);
    await call(MK, "select public.whatsapp_campaign_approve($1)", [id]);
    expect(await status(id)).toBe("approved");
  });

  it("a scheduled time that passed while waiting must be fixed first", async () => {
    const id = await save(MK, null, { name: "Passed", audience_id: ids.audience, template_id: ids.template, send_at: eat(1, "10:00") });
    await call(MK, "select public.whatsapp_campaign_submit($1)", [id]);
    await db.query("set session_replication_role = replica");
    await db.query("update public.whatsapp_campaigns set send_at = now() - interval '1 hour' where id = $1", [id]);
    await db.query("set session_replication_role = origin");
    expect(await errorOf(call(SA, "select public.whatsapp_campaign_approve($1)", [id]))).toMatch(/WA_CAMPAIGN_TIME_PASSED/);
  });
});

describe("who is left out", () => {
  it("missing details, messaged recently (7 days), and an empty campaign cannot be submitted", async () => {
    // The support contact is not set yet: a template that uses it leaves everyone out.
    const support = await template(MK, "Hello {{customer_name}}, call us on {{support_contact}} for the offer.");
    const s1 = await preview(MK, ids.audience, support);
    expect(s1.eligible).toBe(0);
    expect(s1.excluded.missing).toBeGreaterThan(0);
    const id = await save(MK, null, { name: "Needs support", audience_id: ids.audience, template_id: support });
    expect(await errorOf(call(MK, "select public.whatsapp_campaign_submit($1)", [id]))).toMatch(/WA_CAMPAIGN_EMPTY/);
    await db.query("update public.whatsapp_config set support_contact = '063 000 0000' where id");
    expect((await preview(MK, ids.audience, support)).eligible).toBeGreaterThan(0);

    // Someone messaged by another campaign in the last 7 days is left out; after 7 days they count again.
    const first = (await db.query<{ id: string; phone: string }>(
      "select r.id, r.phone from public.whatsapp_campaign_recipients r join public.whatsapp_campaigns c on c.id = r.campaign_id where c.name = 'Admin campaign' and r.excluded is null limit 1")).rows[0];
    await db.query("update public.whatsapp_campaign_recipients set sent_at = now() - interval '2 days' where id = $1", [first.id]);
    const s2 = await preview(MK, ids.audience, ids.template);
    expect(s2.excluded.recent).toBe(1);
    expect(s2.sample.map((x) => x.phone)).not.toContain(first.phone);
    await db.query("update public.whatsapp_campaign_recipients set sent_at = now() - interval '8 days' where id = $1", [first.id]);
    expect((await preview(MK, ids.audience, ids.template)).excluded.recent).toBe(0);

    // An audience with nobody who agreed.
    const nobody = await audience(MK, "lead", { status: "hot" });
    const empty = await save(MK, null, { name: "Nobody", audience_id: nobody, template_id: ids.template });
    expect(await errorOf(call(MK, "select public.whatsapp_campaign_submit($1)", [empty]))).toMatch(/WA_CAMPAIGN_EMPTY/);
  });
});
