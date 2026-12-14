import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/** WhatsApp W1 — settings, the Meta call log, opt-outs and consent (D-60, T-63). Made-up data only. */
let db: PGlite;

const SA = "fc000000-0000-4000-8000-000000000001"; // Super Admin
const TL = "fc000000-0000-4000-8000-000000000002"; // Team Leader of A
const A = "fc000000-0000-4000-8000-000000000003"; // agent, team
const B = "fc000000-0000-4000-8000-000000000004"; // agent, no team
const FU = "fc000000-0000-4000-8000-000000000005"; // Follow-up Team
const MK = "fc000000-0000-4000-8000-000000000006"; // Marketing Manager
const FIN = "fc000000-0000-4000-8000-000000000007"; // Finance

type Row = Record<string, unknown>;
const call = <T extends Row = Row>(user: string | null, sql: string, params: unknown[] = []) =>
  as(db, user ? "authenticated" : "anon", user, () => db.query<T>(sql, params));
const ids: Record<string, string> = {};

let phoneSeq = 7100000;
const nextPhone = () => `063${phoneSeq++}`;
const e164 = (local: string) => `+252${local.slice(1)}`;
let indexSeq = 61000000;
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Mogadishu" }).format(new Date());
const inDays = (n: number) => {
  const d = new Date(`${today()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const saveConfig = (user: string, mode: string, numbers: string[] = [], support: string | null = null) =>
  call(user, "select public.whatsapp_config_save($1, $2::text[], $3)", [mode, numbers, support]);
const optOut = (user: string, phone: string, reason = "customer_asked", note: string | null = null) =>
  call<{ id: string }>(user, "select public.whatsapp_opt_out_add($1, $2, $3) as id", [phone, reason, note]).then((r) => r.rows[0].id);
const consent = (user: string, source: string, id: string, agreed: boolean) =>
  call<{ r: boolean }>(user, "select public.whatsapp_consent_record($1, $2, $3) as r", [source, id, agreed]).then((r) => r.rows[0].r);
const consentOf = (user: string, source: string, id: string) =>
  call<{ r: boolean | null }>(user, "select public.whatsapp_consent_get($1, $2) as r", [source, id]).then((r) => r.rows[0].r);
const state = async (phone: string) =>
  (await db.query<{ s: string }>("select app.whatsapp_consent_state($1) as s", [phone])).rows[0].s;

async function sale(agent: string, phone: string) {
  const r = (await call<{ r: { sale_id: string } }>(agent, "select public.create_sale($1::jsonb) as r", [JSON.stringify({
    client_request_id: randomUUID(), customer_type: "new", full_name: "WhatsApp Customer", phone, index: String(indexSeq++),
    district_id: ids.district, area: "Market", branch_id: ids.hq, plan_id: ids.plan, months_paid: 1, free_month: false,
  })])).rows[0].r;
  return r.sale_id;
}
async function lead(agent: string, phone: string) {
  const r = (await call<{ r: Record<string, unknown> }>(agent, "select public.lead_create($1::jsonb) as r", [JSON.stringify({
    client_request_id: randomUUID(), customer_kind: "individual", full_name: "WhatsApp Lead", phone, service: ids.ftta,
    branch_id: ids.hq, district_id: ids.district, area: "Near the market", status: "hot", next_follow_up: inDays(1),
  })])).rows[0].r;
  return String(r.lead_id);
}
async function voucher(agent: string, phone: string) {
  const c = (await call<{ id: string }>(SA, "select public.voucher_campaign_create($1::jsonb) as id", [JSON.stringify({
    name: `WA ${randomUUID().slice(0, 6)}`, quantity: 2, customer_type: "all", voucher_type_id: ids.offer, start_date: "2026-12-01", expiry_date: "2027-06-30",
  })])).rows[0].id;
  await call(SA, "select * from public.voucher_allocate($1, $2, 1)", [c, agent]);
  const code = (await db.query<{ code: string }>("select code from public.vouchers where campaign_id = $1 and seq = 1", [c])).rows[0].code;
  return (await call<{ id: string }>(agent, "select public.voucher_distribute($1, 'Voucher Customer', $2, $3) as id", [code, phone, ids.hargeisa])).rows[0].id;
}

beforeAll(async () => {
  db = await createTestDatabase();
  const id = async (sql: string, p: unknown[] = []) => (await db.query<{ id: string }>(sql, p)).rows[0].id;
  ids.hargeisa = await id("select id from public.cities where name = 'Hargeisa'");
  ids.hq = await id("select id from public.branches where name = 'HQ' and city_id = $1", [ids.hargeisa]);
  ids.district = await id("insert into public.districts (city_id, name) values ($1, 'WhatsApp District') returning id", [ids.hargeisa]);
  ids.ftta = await id("select id from public.products where code = 'FTTA'");
  ids.plan = await id("select pl.id from public.plans pl join public.products p on p.id = pl.product_id where p.code = 'FTTA' and pl.name = 'SO-Basic'");
  ids.offer = await id("select id from public.voucher_types where code = 'pay2_get1'");
  const people: [string, string][] = [[SA, "super_admin"], [TL, "team_leader"], [A, "agent"], [B, "agent"], [FU, "follow_up"], [MK, "marketing_manager"], [FIN, "finance"]];
  for (const [user, role] of people) {
    await createUser(db, { id: user, type: role === "agent" ? "temporary" : "permanent", otpVerified: true, fullName: `Person ${user.slice(-2)}` });
    await db.query("insert into public.user_roles (user_id, role_key) values ($1, $2)", [user, role]);
    await db.query("update public.user_profiles set city_id = $2 where id = $1", [user, ids.hargeisa]);
  }
  const team = await id("insert into public.teams (name, city_id, team_leader_id) values ('WhatsApp Team', $1, $2) returning id", [ids.hargeisa, TL]);
  await db.query("insert into public.team_members (user_id, team_id) values ($1, $2)", [A, team]);
}, 60_000);

describe("permissions", () => {
  it("adds the three WhatsApp permissions to the right roles", async () => {
    const grants = await db.query<Row>("select role_key, permission_key, scope from public.role_permissions where permission_key in ('whatsapp.settings', 'whatsapp.optouts', 'whatsapp.optouts_remove') order by 1, 2");
    expect(grants.rows).toEqual([
      { role_key: "follow_up", permission_key: "whatsapp.optouts", scope: "all" },
      { role_key: "marketing_manager", permission_key: "whatsapp.optouts", scope: "all" },
      { role_key: "marketing_manager", permission_key: "whatsapp.optouts_remove", scope: "all" },
      { role_key: "super_admin", permission_key: "whatsapp.optouts", scope: "all" },
      { role_key: "super_admin", permission_key: "whatsapp.optouts_remove", scope: "all" },
      { role_key: "super_admin", permission_key: "whatsapp.settings", scope: "all" },
    ]);
  });
});

describe("settings and the Meta call log", () => {
  it("starts Off; only the Super Admin reads and changes it", async () => {
    expect((await call<Row>(SA, "select mode, test_numbers from public.whatsapp_config")).rows).toEqual([{ mode: "off", test_numbers: [] }]);
    for (const user of [MK, FU, A, FIN]) {
      expect((await call(user, "select * from public.whatsapp_config")).rows).toEqual([]);
      expect(await errorOf(saveConfig(user, "test", ["0634000001"]))).toMatch(/not allowed/);
    }
    expect(await errorOf(as(db, "anon", null, () => db.query("select public.whatsapp_config_save('off', '{}', null)")))).toMatch(/permission denied/);
  });

  it("saves the mode, test numbers (cleaned, no repeats) and the support contact, and checks them", async () => {
    await saveConfig(SA, "test", ["063 400 0001", "0634000001", "0654000002"], "Call 0634000000");
    expect((await call<Row>(SA, "select mode, test_numbers, support_contact from public.whatsapp_config")).rows[0]).toEqual({
      mode: "test", test_numbers: ["+252634000001", "+252654000002"], support_contact: "Call 0634000000" });
    expect(await errorOf(saveConfig(SA, "test", []))).toMatch(/WA_TEST_NUMBERS/);
    expect(await errorOf(saveConfig(SA, "test", ["0612345678"]))).toMatch(/PHONE_PREFIX|INVALID_PHONE/);
    expect(await errorOf(saveConfig(SA, "sometimes", []))).toMatch(/WA_MODE/);
    expect(await errorOf(saveConfig(SA, "off", Array.from({ length: 11 }, (_, i) => `06340000${10 + i}`)))).toMatch(/WA_TEST_NUMBERS/);
    await saveConfig(SA, "off", ["0634000001"], "");
    expect((await call<Row>(SA, "select mode, support_contact from public.whatsapp_config")).rows[0]).toEqual({ mode: "off", support_contact: null });
    expect(await errorOf(db.query("delete from public.whatsapp_config"))).toBeTruthy();
  });

  it("logs each call without secrets; a check keeps the number and limit", async () => {
    await call(SA, "select public.whatsapp_log_call('connection_check', true, 200, null, null, null, '{}'::jsonb, $1::jsonb)",
      [JSON.stringify({ display_phone_number: "+252 63 400 0009", verified_name: "SOGASHO", messaging_limit: "TIER_250" })]);
    await call(SA, "select public.whatsapp_log_call('test_message', false, 400, 'recipient_not_allowed', '131030', null, '{}'::jsonb, null)");
    const cfg = (await call<Row>(SA, "select last_check_ok, last_check->>'verified_name' as name, last_ok_at is not null as ok_at, last_failed_at is not null as failed_at from public.whatsapp_config")).rows[0];
    expect(cfg).toEqual({ last_check_ok: true, name: "SOGASHO", ok_at: true, failed_at: true });
    const log = (await call<Row>(SA, "select operation, ok, error_category, error_code, actor_id from public.whatsapp_api_log order by occurred_at")).rows;
    expect(log).toEqual([
      { operation: "connection_check", ok: true, error_category: null, error_code: null, actor_id: SA },
      { operation: "test_message", ok: false, error_category: "recipient_not_allowed", error_code: "131030", actor_id: SA },
    ]);
    expect(await errorOf(call(MK, "select public.whatsapp_log_call('test_message', true, 200, null, null, null, '{}'::jsonb, null)"))).toMatch(/not allowed/);
    expect((await call(MK, "select * from public.whatsapp_api_log")).rows).toEqual([]);
    expect(await errorOf(db.query("update public.whatsapp_api_log set ok = true"))).toBeTruthy();
    expect(await errorOf(db.query("delete from public.whatsapp_api_log"))).toBeTruthy();
  });
});

describe("opt-outs", () => {
  it("Follow-up Team, Marketing and Super Admin add; one active opt-out per number; others refused", async () => {
    const p1 = nextPhone();
    const id1 = await optOut(FU, p1, "customer_asked", "Asked on the follow-up call");
    expect(await errorOf(optOut(MK, p1))).toMatch(/WA_ALREADY_OPTED_OUT/);
    await optOut(MK, nextPhone(), "wrong_number");
    expect(await errorOf(optOut(SA, nextPhone(), "other"))).toMatch(/WA_NOTE/);
    expect(await errorOf(optOut(SA, nextPhone(), "stop_reply"))).toMatch(/WA_REASON/);
    expect(await errorOf(optOut(SA, "0612345678"))).toMatch(/PHONE_PREFIX|INVALID_PHONE/);
    for (const user of [A, TL, FIN]) expect(await errorOf(optOut(user, nextPhone()))).toMatch(/not allowed/);
    const list = (await call<Row>(FU, "select * from public.whatsapp_opt_outs_list($1, false)", [p1.slice(-6)])).rows;
    expect(list).toEqual([expect.objectContaining({ id: id1, phone: e164(p1), reason: "customer_asked", added_by: `Person ${FU.slice(-2)}`, removed_at: null })]);
    expect(await errorOf(call(A, "select * from public.whatsapp_opt_outs_list('', false)"))).toMatch(/not allowed/);
    expect((await call(A, "select * from public.whatsapp_opt_outs")).rows).toEqual([]);
  });

  it("only Marketing and Super Admin remove, with a reason; the record stays", async () => {
    const p = nextPhone();
    const id = await optOut(FU, p);
    expect(await errorOf(call(FU, "select public.whatsapp_opt_out_remove($1, 'Customer asked again')", [id]))).toMatch(/not allowed/);
    expect(await errorOf(call(MK, "select public.whatsapp_opt_out_remove($1, 'no')", [id]))).toMatch(/WA_REMOVE_REASON/);
    await call(MK, "select public.whatsapp_opt_out_remove($1, 'Customer asked to receive messages again')", [id]);
    expect(await errorOf(call(MK, "select public.whatsapp_opt_out_remove($1, 'Customer asked again')", [id]))).toMatch(/WA_NOT_FOUND/);
    expect((await call<Row>(SA, "select * from public.whatsapp_opt_outs_list($1, false)", [p])).rows).toEqual([]);
    const all = (await call<Row>(SA, "select removed_by, removed_reason from public.whatsapp_opt_outs_list($1, true)", [p])).rows;
    expect(all).toEqual([{ removed_by: `Person ${MK.slice(-2)}`, removed_reason: "Customer asked to receive messages again" }]);
    // The number can be opted out again later.
    await optOut(SA, p);
    expect(await errorOf(db.query("delete from public.whatsapp_opt_outs"))).toBeTruthy();
  });
});

describe("consent", () => {
  it("a sale: its seller records the answer once; others cannot; the phone comes from the sale", async () => {
    const phone = nextPhone();
    const s = await sale(A, phone);
    expect(await errorOf(consent(B, "sale", s, true))).toMatch(/not allowed/);
    expect(await errorOf(consent(TL, "sale", s, true))).toMatch(/not allowed/);
    expect(await consent(A, "sale", s, true)).toBe(true);
    expect(await consent(A, "sale", s, false)).toBe(false); // answered already (a retried save)
    expect(await consentOf(A, "sale", s)).toBe(true);
    expect(await consentOf(TL, "sale", s)).toBe(true);
    expect(await consentOf(B, "sale", s)).toBeNull(); // cannot see the sale
    expect((await db.query<Row>("select phone, agreed, source_type, recorded_by from public.whatsapp_consents where source_id = $1", [s])).rows)
      .toEqual([{ phone: e164(phone), agreed: true, source_type: "sale", recorded_by: A }]);
    expect(await state(e164(phone))).toBe("agreed");
  });

  it("a lead: whoever may update it changes the answer; unchanged answers add nothing", async () => {
    const phone = nextPhone();
    const l = await lead(A, phone);
    expect(await consent(A, "lead", l, false)).toBe(false); // never asked, nothing to change
    expect(await consentOf(A, "lead", l)).toBeNull();
    expect(await consent(A, "lead", l, true)).toBe(true);
    expect(await consent(A, "lead", l, true)).toBe(false);
    expect(await consent(TL, "lead", l, false)).toBe(true);
    expect(await errorOf(consent(B, "lead", l, true))).toMatch(/not allowed/);
    expect(await consentOf(A, "lead", l)).toBe(false);
    expect(await state(e164(phone))).toBe("declined");
  });

  it("a voucher hand-out: its agent records it once", async () => {
    const phone = nextPhone();
    const v = await voucher(A, phone);
    expect(await errorOf(consent(B, "voucher", v, true))).toMatch(/not allowed/);
    expect(await consent(A, "voucher", v, true)).toBe(true);
    expect(await consent(A, "voucher", v, true)).toBe(false);
    expect(await consentOf(A, "voucher", v)).toBe(true);
    expect(await state(e164(phone))).toBe("agreed");
    // The My Vouchers list reads many at once, only for cards the caller may see.
    const many = (ids: string[], user: string) => call<Row>(user, "select * from public.whatsapp_consents_for('voucher', $1::uuid[])", [ids]).then((r) => r.rows);
    expect(await many([v, randomUUID()], A)).toEqual([{ source_id: v, agreed: true }]);
    expect(await many([v], B)).toEqual([]);
  });

  it("the latest answer for a number counts, and an opt-out always wins", async () => {
    const phone = nextPhone();
    expect(await state(e164(phone))).toBe("unknown");
    const l = await lead(A, phone);
    await consent(A, "lead", l, true);
    expect(await state(e164(phone))).toBe("agreed");
    const s = await sale(A, phone);
    await consent(A, "sale", s, false);
    expect(await state(e164(phone))).toBe("declined");
    await consent(A, "lead", l, false);
    await consent(A, "lead", l, true);
    expect(await state(e164(phone))).toBe("agreed");
    await optOut(FU, phone);
    expect(await state(e164(phone))).toBe("opted_out");
  });

  it("consent rows cannot be changed or read by agents", async () => {
    expect((await call(A, "select * from public.whatsapp_consents")).rows).toEqual([]);
    expect(await errorOf(db.query("update public.whatsapp_consents set agreed = false"))).toBeTruthy();
    expect(await errorOf(db.query("delete from public.whatsapp_consents"))).toBeTruthy();
    expect(await errorOf(call(A, "select public.whatsapp_consent_record('payroll', $1, true)", [randomUUID()]))).toMatch(/not allowed/);
    expect(await errorOf(as(db, "anon", null, () => db.query("select public.whatsapp_consent_get('sale', $1)", [randomUUID()])))).toMatch(/permission denied/);
  });
});
