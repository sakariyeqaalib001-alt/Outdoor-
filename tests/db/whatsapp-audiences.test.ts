import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/** WhatsApp W3 — audiences and Follow-up consent (D-60, T-65). Made-up data only. */
let db: PGlite;

const SA = "fe000000-0000-4000-8000-000000000001"; // Super Admin
const MK = "fe000000-0000-4000-8000-000000000002"; // Marketing Manager
const A = "fe000000-0000-4000-8000-000000000003"; // agent
const FU = "fe000000-0000-4000-8000-000000000004"; // Follow-up Team
const TL = "fe000000-0000-4000-8000-000000000005"; // Team Leader

type Row = Record<string, unknown>;
type Preview = { total: number; eligible: number; excluded: Record<string, number>; sample: { name: string; phone: string; detail: string }[] };
const call = <T extends Row = Row>(user: string | null, sql: string, params: unknown[] = []) =>
  as(db, user ? "authenticated" : "anon", user, () => db.query<T>(sql, params));
const ids: Record<string, string> = {};
const preview = (user: string, audience: string, p: Record<string, unknown> = {}) =>
  call<{ r: Preview }>(user, "select public.whatsapp_audience_preview($1, $2::jsonb) as r", [audience, JSON.stringify(p)]).then((x) => x.rows[0].r);
const agree = (phone: string, agreed = true) =>
  db.query("insert into public.whatsapp_consents (phone, agreed, source_type, source_id, recorded_by) values ($1, $2, 'lead', $3, $4)", [phone, agreed, randomUUID(), A]);
const optOut = (phone: string) => db.query("insert into public.whatsapp_opt_outs (phone, reason, added_by) values ($1, 'customer_asked', $2)", [phone, SA]);

let seq = 7200000;
const phone = () => `+25263${seq++}`;
const local = (e164: string) => `0${e164.slice(4)}`;

/** A customer with an approved sale `monthsAgo` months back (paid 1 month), optionally a Follow-up Expire. */
async function customer(name: string, monthsAgo: number, opts: { expire?: boolean; pending?: boolean; noPhone?: boolean } = {}) {
  const p = phone();
  await db.query("set session_replication_role = replica");
  try {
    const c = (await db.query<{ id: string }>("insert into public.customers (full_name, city_id, created_by) values ($1, $2, $3) returning id", [name, ids.hargeisa, A])).rows[0].id;
    if (!opts.noPhone) await db.query("insert into public.customer_identifiers (customer_id, kind, value, is_current) values ($1, 'phone', $2, true)", [c, p]);
    const sale = async (status: string, ago: number) => (await db.query<{ id: string }>(
      `insert into public.sales (client_request_id, customer_id, customer_name, agent_id, customer_type, product_id, plan_id, plan_price_id,
         unit_price, installation_fee, months_paid, free_month, amount_collected, city_id, district_id, area_text, branch_id, status,
         submitted_at, approved_at, approved_by)
       values ($1, $2, $3, $4, 'new', $5, $6, $7, 25, 0, 1, false, 25, $8, $9, 'Market', $10, $11,
         now() - make_interval(months => $12), case when $11 = 'approved' then now() - make_interval(months => $12) end, case when $11 = 'approved' then $13::uuid end) returning id`,
      [randomUUID(), c, name, A, ids.product, ids.plan, ids.price, ids.hargeisa, ids.district, ids.hq, status, ago, SA])).rows[0].id;
    const s = await sale("approved", monthsAgo);
    if (opts.pending) await sale("pending_approval", 0);
    if (opts.expire) {
      await db.query(
        `insert into public.follow_ups (customer_id, sale_id, agent_id, city_id, branch_id, product_id, customer_type, sale_month, due_month, outcome, completed_by, completed_at)
         values ($1, $2, $3, $4, $5, $6, 'new', date_trunc('month', now() - interval '1 month')::date, date_trunc('month', now())::date, 'expire', $7, now())`,
        [c, s, A, ids.hargeisa, ids.hq, ids.product, FU]);
    }
    return { id: c, phone: p, sale: s };
  } finally {
    await db.query("set session_replication_role = origin");
  }
}

let kobo = 1;
async function submission(data: Record<string, unknown>, project = "hargeisa") {
  await db.query("set session_replication_role = replica");
  try {
    const run = randomUUID();
    return (await db.query<{ id: string }>(
      `insert into public.survey_submissions (project_key, kobo_id, submitted_at, data, form_version, first_run_id, last_run_id)
       values ($1, $2, now(), $3, 'v1', $4, $4) returning id`, [project, kobo, { _id: kobo++, ...data }, run])).rows[0].id;
  } finally {
    await db.query("set session_replication_role = origin");
  }
}

beforeAll(async () => {
  db = await createTestDatabase();
  const id = async (sql: string, p: unknown[] = []) => (await db.query<{ id: string }>(sql, p)).rows[0].id;
  ids.hargeisa = await id("select id from public.cities where name = 'Hargeisa'");
  ids.hq = await id("select id from public.branches where name = 'HQ' and city_id = $1", [ids.hargeisa]);
  ids.district = await id("insert into public.districts (city_id, name) values ($1, 'Audience District') returning id", [ids.hargeisa]);
  ids.product = await id("select id from public.products where code = 'FTTA'");
  const r = (await db.query<{ plan: string; price: string }>(
    "select pl.id as plan, pp.id as price from public.plans pl join public.plan_prices pp on pp.plan_id = pl.id where pl.product_id = $1 limit 1", [ids.product])).rows[0];
  ids.plan = r.plan;
  ids.price = r.price;
  ids.offer = await id("select id from public.voucher_types where code = 'pay2_get1'");
  for (const [user, role] of [[SA, "super_admin"], [MK, "marketing_manager"], [A, "agent"], [FU, "follow_up"], [TL, "team_leader"]] as const) {
    await createUser(db, { id: user, type: role === "agent" ? "temporary" : "permanent", otpVerified: true, fullName: `Person ${user.slice(-2)}` });
    await db.query("insert into public.user_roles (user_id, role_key) values ($1, $2)", [user, role]);
    await db.query("update public.user_profiles set city_id = $2 where id = $1", [user, ids.hargeisa]);
  }
}, 60_000);

describe("who may build audiences", () => {
  it("Marketing Manager and Super Admin only", async () => {
    expect((await db.query<Row>("select role_key from public.role_permissions where permission_key = 'whatsapp.audiences' order by 1")).rows.map((x) => x.role_key))
      .toEqual(["marketing_manager", "super_admin"]);
    for (const user of [A, FU, TL]) {
      expect(await errorOf(preview(user, "lead"))).toMatch(/not allowed/);
      expect(await errorOf(call(user, "select public.whatsapp_audience_save(null, 'Mine', 'lead', '{}'::jsonb)"))).toMatch(/not allowed/);
      expect(await errorOf(call(user, "select public.whatsapp_audience_options()"))).toMatch(/not allowed/);
    }
    expect(await errorOf(as(db, "anon", null, () => db.query("select public.whatsapp_audience_preview('lead', '{}'::jsonb)")))).toMatch(/permission denied/);
  });
});

describe("expired customers", () => {
  it("Follow-up Expire or an estimated paid-until date passed; a pending sale or no consent leaves them out", async () => {
    const fu = await customer("Expired By Followup", 1, { expire: true });
    const est = await customer("Expired By Date", 3);
    const fresh = await customer("Still Paid", 0);
    const pend = await customer("Renewing Now", 3, { pending: true });
    const silent = await customer("Never Asked", 4);
    const gone = await customer("Opted Out", 4);
    const nophone = await customer("No Phone", 4, { noPhone: true });
    for (const c of [fu, est, fresh, pend, gone]) await agree(c.phone);
    await optOut(gone.phone);
    const all = await preview(MK, "expired");
    const names = all.sample.map((s) => s.name);
    expect(names).toEqual(expect.arrayContaining(["Expired By Followup", "Expired By Date"]));
    expect(names).not.toEqual(expect.arrayContaining(["Still Paid"]));
    expect(names).not.toContain("Renewing Now");
    expect(names).not.toContain("Never Asked");
    expect(all.excluded).toMatchObject({ not_agreed: 1, opted_out: 1, no_number: 1 });
    expect(all.sample.find((s) => s.name === "Expired By Followup")?.detail).toMatch(/Follow-up Expire/);
    expect((await preview(MK, "expired", { reason: "follow_up" })).sample.map((s) => s.name)).toEqual(["Expired By Followup"]);
    expect((await preview(MK, "expired", { reason: "estimated" })).sample.map((s) => s.name)).toEqual(["Expired By Date"]);
    expect((await preview(MK, "expired", { days_min: 40 })).sample.map((s) => s.name)).toEqual(["Expired By Date"]);
    expect(await errorOf(preview(MK, "expired", { city_id: "not-a-uuid" }))).toMatch(/WA_AUDIENCE_FILTER/);
    expect(silent && nophone).toBeTruthy();
  });
});

describe("leads and voucher holders", () => {
  it("open leads by default; Lost only when asked; bad filters refused", async () => {
    const p1 = phone();
    const mk = async (ph: string, extra: Record<string, unknown> = {}) => (await call<{ r: Row }>(A, "select public.lead_create($1::jsonb) as r", [JSON.stringify({
      client_request_id: randomUUID(), customer_kind: "individual", full_name: "Lead Person", phone: local(ph), service: ids.product,
      branch_id: ids.hq, district_id: ids.district, area: "Market", status: "cold", next_follow_up: null, ...extra,
    })])).rows[0].r.lead_id as string;
    const l1 = await mk(p1);
    await agree(p1);
    const before = await preview(MK, "lead");
    expect(before.eligible).toBe(1);
    expect(before.sample[0]).toMatchObject({ name: "Lead Person", phone: p1 });
    await db.query("set session_replication_role = replica");
    await db.query("update public.leads set outcome = 'lost', lost_reason_id = (select id from public.lead_lost_reasons limit 1), lost_at = now(), lost_by = $2 where id = $1", [l1, A]);
    await db.query("set session_replication_role = origin");
    expect((await preview(MK, "lead")).total).toBe(0);
    expect((await preview(MK, "lead", { include_lost: true })).eligible).toBe(1);
    expect(await errorOf(preview(MK, "lead", { status: "warm" }))).toMatch(/WA_AUDIENCE_FILTER/);
  });

  it("only handed-out, unused cards of running campaigns, each with its own code", async () => {
    const c = (await call<{ id: string }>(SA, "select public.voucher_campaign_create($1::jsonb) as id", [JSON.stringify({
      name: "Audience Campaign", quantity: 3, customer_type: "all", voucher_type_id: ids.offer, start_date: "2026-12-01", expiry_date: "2027-06-30",
    })])).rows[0].id;
    await call(SA, "select * from public.voucher_allocate($1, $2, 3)", [c, A]);
    const codes = (await db.query<{ code: string }>("select code from public.vouchers where campaign_id = $1 order by seq", [c])).rows.map((x) => x.code);
    const p1 = phone(), p2 = phone();
    await call(A, "select public.voucher_distribute($1, 'Card One', $2, $3)", [codes[0], local(p1), ids.hargeisa]);
    await call(A, "select public.voucher_distribute($1, 'Card Two', $2, $3)", [codes[1], local(p2), ids.hargeisa]);
    await agree(p1);
    await agree(p2);
    const two = (await db.query<{ id: string }>("select id from public.vouchers where code = $1", [codes[1]])).rows[0].id;
    await call(SA, "select public.voucher_revoke($1, 'Card was lost by the customer')", [two]);
    const v = await preview(MK, "voucher", { campaign_id: c });
    expect(v.total).toBe(1);
    expect(v.sample).toEqual([expect.objectContaining({ name: "Card One", phone: p1, detail: expect.stringContaining(codes[0]) })]);
    expect((await preview(MK, "voucher", { campaign_id: c, expires_within: 7 })).total).toBe(0);
    // The same customer holding a card of a second campaign: one message, the other counted as a repeat.
    const c2 = (await call<{ id: string }>(SA, "select public.voucher_campaign_create($1::jsonb) as id", [JSON.stringify({
      name: "Audience Campaign Two", quantity: 1, customer_type: "all", voucher_type_id: ids.offer, start_date: "2026-12-01", expiry_date: "2027-03-31",
    })])).rows[0].id;
    await call(SA, "select * from public.voucher_allocate($1, $2, 1)", [c2, A]);
    const code2 = (await db.query<{ code: string }>("select code from public.vouchers where campaign_id = $1", [c2])).rows[0].code;
    await call(A, "select public.voucher_distribute($1, 'Card One', $2, $3)", [code2, local(p1), ids.hargeisa]);
    const both = await preview(MK, "voucher");
    expect(both).toMatchObject({ total: 2, eligible: 1, excluded: expect.objectContaining({ duplicate: 1 }) });
  });
});

describe("survey respondents", () => {
  it("one survey at a time, read with its phone and name questions; only people who agreed", async () => {
    const p1 = phone(), p2 = phone();
    await submission({ phone_number: local(p1), full_name: "Survey Asha" });
    await submission({ phone_number: local(p2), full_name: "Survey Omar" });
    await submission({ phone_number: "12345", full_name: "Bad Number" });
    await submission({ phone_number: local(phone()), full_name: "Other City" }, "burco");
    await agree(p1);
    const s = await preview(MK, "survey", { project: "hargeisa", phone_path: "phone_number", name_path: "full_name" });
    expect(s.total).toBe(3);
    expect(s.sample).toEqual([expect.objectContaining({ name: "Survey Asha", phone: p1 })]);
    expect(s.excluded).toMatchObject({ not_agreed: 1, no_number: 1 });
    expect(await errorOf(preview(MK, "survey", { project: "hargeisa", phone_path: "district" }))).toMatch(/WA_AUDIENCE_SURVEY/);
    expect(await errorOf(preview(MK, "survey", { project: "hargeisa", phone_path: "phone_number", name_path: "monthly_spend" }))).toMatch(/WA_AUDIENCE_SURVEY/);
    expect(await errorOf(preview(MK, "survey", { phone_path: "phone_number" }))).toMatch(/WA_AUDIENCE_SURVEY/);
    // The survey's questions (no answers) for the app's model.
    expect(Array.isArray((await call(MK, "select * from public.whatsapp_survey_forms('hargeisa')")).rows)).toBe(true);
  });

  it("reads Kobo question names in any letter case, inside a group (as the survey dashboards do)", async () => {
    const p1 = phone();
    await submission({ "group_x/Contact_Number": local(p1), "group_x/Full_Name": "Group Hodan" });
    await agree(p1);
    const s = await preview(MK, "survey", { project: "hargeisa", phone_path: "group_x/Contact_Number", name_path: "group_x/Full_Name" });
    expect(s.sample).toEqual([expect.objectContaining({ name: "Group Hodan", phone: p1 })]);
    expect(await errorOf(preview(MK, "survey", { project: "hargeisa", phone_path: "group_x/Contact_Numbers" }))).toMatch(/WA_AUDIENCE_SURVEY/);
    expect(await errorOf(preview(MK, "survey", { project: "hargeisa", phone_path: "group_x/District" }))).toMatch(/WA_AUDIENCE_SURVEY/);
  });
});

describe("saved audiences and Follow-up consent", () => {
  it("saves, edits and switches off an audience; never deleted", async () => {
    const id = (await call<{ id: string }>(MK, "select public.whatsapp_audience_save(null, 'Open leads Hargeisa', 'lead', $1::jsonb) as id", [JSON.stringify({ city_id: ids.hargeisa })])).rows[0].id;
    await call(MK, "select public.whatsapp_audience_save($1, 'Open leads Hargeisa (Hot)', 'lead', $2::jsonb)", [id, JSON.stringify({ city_id: ids.hargeisa, status: "hot" })]);
    await call(SA, "select public.whatsapp_audience_set_active($1, false)", [id]);
    expect((await call<Row>(MK, "select name, filters, is_active from public.whatsapp_audiences where id = $1", [id])).rows[0])
      .toEqual({ name: "Open leads Hargeisa (Hot)", filters: { city_id: ids.hargeisa, status: "hot" }, is_active: false });
    expect(await errorOf(call(MK, "select public.whatsapp_audience_save(null, 'ab', 'lead', '{}'::jsonb)"))).toBeTruthy();
    expect(await errorOf(call(MK, "select public.whatsapp_audience_save(null, 'Bad filter', 'lead', $1::jsonb)", [JSON.stringify({ city_id: "x" })]))).toMatch(/WA_AUDIENCE_FILTER/);
    expect((await call(A, "select * from public.whatsapp_audiences")).rows).toEqual([]);
    expect(await errorOf(db.query("delete from public.whatsapp_audiences where id = $1", [id]))).toBeTruthy();
  });

  it("the Follow-up Team records consent for the customer's current phone", async () => {
    const c = await customer("Followup Consent", 1, { expire: true });
    const f = (await db.query<{ id: string }>("select id from public.follow_ups where customer_id = $1", [c.id])).rows[0].id;
    expect(await errorOf(call(MK, "select public.whatsapp_consent_record('follow_up', $1, true)", [f]))).toMatch(/not allowed/);
    expect((await call<{ r: boolean }>(FU, "select public.whatsapp_consent_record('follow_up', $1, true) as r", [f])).rows[0].r).toBe(true);
    expect((await call<{ r: boolean }>(FU, "select public.whatsapp_consent_record('follow_up', $1, true) as r", [f])).rows[0].r).toBe(false);
    expect((await call<{ r: boolean }>(FU, "select public.whatsapp_consent_get('follow_up', $1) as r", [f])).rows[0].r).toBe(true);
    expect((await call<Row>(FU, "select * from public.whatsapp_consents_for('follow_up', $1::uuid[])", [[f]])).rows).toEqual([{ source_id: f, agreed: true }]);
    expect((await db.query<{ s: string }>("select app.whatsapp_consent_state($1) as s", [c.phone])).rows[0].s).toBe("agreed");
    expect((await preview(MK, "expired", { reason: "follow_up" })).sample.map((s) => s.name)).toContain("Followup Consent");
  });
});
