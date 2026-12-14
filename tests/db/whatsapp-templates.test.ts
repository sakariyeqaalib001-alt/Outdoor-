import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/** WhatsApp W2 — message templates (D-60, T-64). Made-up data only. */
let db: PGlite;

const SA = "fd000000-0000-4000-8000-000000000001"; // Super Admin
const MK = "fd000000-0000-4000-8000-000000000002"; // Marketing Manager
const FU = "fd000000-0000-4000-8000-000000000003"; // Follow-up Team
const TL = "fd000000-0000-4000-8000-000000000004"; // Team Leader
const AUD = "fd000000-0000-4000-8000-000000000005"; // Auditor

type Row = Record<string, unknown>;
const call = <T extends Row = Row>(user: string | null, sql: string, params: unknown[] = []) =>
  as(db, user ? "authenticated" : "anon", user, () => db.query<T>(sql, params));
let hargeisa = "";

const base = {
  name: "Expired FTTH December", audience: "expired", language: "en", category: "marketing",
  header: "SOGASHO", body: "Hello {{customer_name}}, your {{product_name}} ended on {{expiry_date}}. Call us to renew.",
  footer: "Reply STOP to stop these messages",
};
const save = (user: string, p: Record<string, unknown>, id: string | null = null) =>
  call<{ id: string }>(user, "select public.whatsapp_template_save($1, $2::jsonb) as id", [id, JSON.stringify(p)]).then((r) => r.rows[0].id);
const row = async (id: string) =>
  (await db.query<Row>("select status, is_active, meta_name, rejected_reason, version, copied_from from public.whatsapp_templates where id = $1", [id])).rows[0];
const events = async (id: string) =>
  (await db.query<{ action: string }>("select action from public.whatsapp_template_events where template_id = $1 order by occurred_at, action", [id])).rows.map((r) => r.action);
const submitted = (user: string, id: string, name: string, status = "pending") =>
  call(user, "select public.whatsapp_template_submitted($1, $2, 'meta-123', $3, 'MARKETING')", [id, name, status]);
const status = (user: string, id: string, s: string, reason: string | null = null) =>
  call(user, "select public.whatsapp_template_status($1, $2, $3, 'MARKETING')", [id, s, reason]);
const setActive = (user: string, id: string, on: boolean) => call(user, "select public.whatsapp_template_set_active($1, $2)", [id, on]);

beforeAll(async () => {
  db = await createTestDatabase();
  hargeisa = (await db.query<{ id: string }>("select id from public.cities where name = 'Hargeisa'")).rows[0].id;
  const people: [string, string][] = [[SA, "super_admin"], [MK, "marketing_manager"], [FU, "follow_up"], [TL, "team_leader"], [AUD, "auditor"]];
  for (const [user, role] of people) {
    await createUser(db, { id: user, type: "permanent", otpVerified: true, fullName: `Person ${user.slice(-2)}` });
    await db.query("insert into public.user_roles (user_id, role_key) values ($1, $2)", [user, role]);
  }
}, 60_000);

describe("who may manage templates", () => {
  it("Marketing Manager and Super Admin only; others cannot read or write", async () => {
    const grants = await db.query<Row>("select role_key from public.role_permissions where permission_key = 'whatsapp.templates' order by 1");
    expect(grants.rows.map((r) => r.role_key)).toEqual(["marketing_manager", "super_admin"]);
    const id = await save(MK, base);
    for (const user of [FU, TL, AUD]) {
      expect(await errorOf(save(user, base))).toMatch(/not allowed/);
      expect((await call(user, "select * from public.whatsapp_templates")).rows).toEqual([]);
      expect(await errorOf(call(user, "select public.whatsapp_template_duplicate($1)", [id]))).toMatch(/not allowed/);
    }
    expect(await errorOf(as(db, "anon", null, () => db.query("select public.whatsapp_template_save(null, '{}'::jsonb)")))).toMatch(/permission denied/);
    expect((await call(SA, "select id from public.whatsapp_templates where id = $1", [id])).rows.length).toBe(1);
  });
});

describe("the rules Meta needs", () => {
  it("only the group's variables, written correctly, never at the start or end", async () => {
    expect(await errorOf(save(MK, { ...base, body: "Your code {{voucher_code}} is ready, {{customer_name}}." }))).toMatch(/WA_TEMPLATE_VARIABLE/);
    expect(await errorOf(save(MK, { ...base, body: "Hello {{ customer_name }}, call us." }))).toMatch(/WA_TEMPLATE_VARIABLE/);
    expect(await errorOf(save(MK, { ...base, body: "Hello {{Customer_Name}}, call us." }))).toMatch(/WA_TEMPLATE_VARIABLE/);
    expect(await errorOf(save(MK, { ...base, body: "Hello {{customer_name, call us." }))).toMatch(/WA_TEMPLATE_VARIABLE/);
    expect(await errorOf(save(MK, { ...base, body: "{{customer_name}}, your service ended." }))).toMatch(/WA_TEMPLATE_EDGE/);
    expect(await errorOf(save(MK, { ...base, body: "Your service ended, {{customer_name}}" }))).toMatch(/WA_TEMPLATE_EDGE/);
    expect(await errorOf(save(MK, { ...base, header: "Hi {{customer_name}}" }))).toMatch(/WA_TEMPLATE_HEADER/);
    expect(await errorOf(save(MK, { ...base, footer: null }))).toMatch(/WA_TEMPLATE_STOP/);
    expect(await errorOf(save(MK, { ...base, footer: "Thanks" }))).toMatch(/WA_TEMPLATE_STOP/);
    expect(await save(MK, { ...base, category: "utility", footer: null })).toBeTruthy(); // Utility needs no STOP footer
    expect(await errorOf(save(MK, { ...base, body: "x".repeat(1025) }))).toMatch(/WA_TEMPLATE_BODY/);
    expect(await errorOf(save(MK, { ...base, name: "ab" }))).toMatch(/WA_TEMPLATE_NAME/);
    expect(await errorOf(save(MK, { ...base, language: "so" }))).toMatch(/WA_TEMPLATE_LANGUAGE/);
    expect(await errorOf(save(MK, { ...base, audience: "everyone" }))).toMatch(/WA_TEMPLATE_AUDIENCE/);
  });

  it("each group has its own variables; All only the shared ones; a survey only for the survey group", async () => {
    expect(await save(MK, { ...base, audience: "voucher", body: "Hi {{customer_name}}, your code {{voucher_code}} ends {{voucher_expiry_date}}." })).toBeTruthy();
    expect(await errorOf(save(MK, { ...base, audience: "all", body: "Hi {{customer_name}}, your {{product_name}} ended." }))).toMatch(/WA_TEMPLATE_VARIABLE/);
    expect(await save(MK, { ...base, audience: "all", body: "Hi {{customer_name}} in {{city}}, call {{support_contact}} today." })).toBeTruthy();
    expect(await save(MK, { ...base, audience: "survey", survey_project: "hargeisa", body: "Hi {{customer_name}}, thanks for the {{survey_project}}." })).toBeTruthy();
    expect(await errorOf(save(MK, { ...base, survey_project: "hargeisa" }))).toMatch(/WA_TEMPLATE_PLACE/);
    expect(await errorOf(save(MK, { ...base, audience: "all", city_id: hargeisa, body: "Hi {{customer_name}}, call us now." }))).toMatch(/WA_TEMPLATE_PLACE/);
    expect(await save(MK, { ...base, city_id: hargeisa })).toBeTruthy();
  });
});

describe("the life of a template", () => {
  it("draft → submitted (locked) → approved → switched on; Meta's later status switches it off", async () => {
    const id = await save(MK, base);
    await save(MK, { ...base, body: "Hello {{customer_name}}, please renew your {{product_name}} today." }, id);
    expect(await errorOf(setActive(MK, id, true))).toMatch(/WA_TEMPLATE_NOT_APPROVED/);
    await submitted(MK, id, "expired_ftth_december_v1_ab12");
    expect(await row(id)).toMatchObject({ status: "pending", meta_name: "expired_ftth_december_v1_ab12" });
    expect(await errorOf(save(MK, base, id))).toMatch(/WA_TEMPLATE_LOCKED/);
    expect(await errorOf(submitted(MK, id, "again_v1"))).toMatch(/WA_TEMPLATE_LOCKED/);
    await status(MK, id, "approved");
    await setActive(MK, id, true);
    expect(await row(id)).toMatchObject({ status: "approved", is_active: true });
    await status(SA, id, "paused");
    expect(await row(id)).toMatchObject({ status: "paused", is_active: false });
    expect(await events(id)).toEqual(["created", "edited", "submitted", "status", "switched_on", "status"]);
  });

  it("a rejected template keeps Meta's reason and can be fixed and sent again", async () => {
    const id = await save(MK, base);
    await submitted(MK, id, "fix_me_v1_cd34");
    await status(MK, id, "rejected", "INVALID_FORMAT");
    expect(await row(id)).toMatchObject({ status: "rejected", rejected_reason: "INVALID_FORMAT" });
    await save(MK, { ...base, body: "Hello {{customer_name}}, your service ended. Call us to renew." }, id);
    await submitted(MK, id, "fix_me_v1_ef56");
    expect(await row(id)).toMatchObject({ status: "pending", rejected_reason: null, meta_name: "fix_me_v1_ef56" });
  });

  it("a change to a submitted template is a new version; switching it on switches the old one off", async () => {
    const v1 = await save(MK, base);
    await submitted(MK, v1, "version_test_v1_aa11", "approved");
    await setActive(MK, v1, true);
    const v2 = (await call<{ id: string }>(MK, "select public.whatsapp_template_duplicate($1) as id", [v1])).rows[0].id;
    expect(await row(v2)).toMatchObject({ status: "draft", version: 2, copied_from: v1, meta_name: null, is_active: false });
    await save(MK, { ...base, body: "Hello {{customer_name}}, a new offer for your {{product_name}} is here." }, v2);
    await submitted(MK, v2, "version_test_v2_bb22");
    await status(MK, v2, "approved");
    await setActive(MK, v2, true);
    expect(await row(v1)).toMatchObject({ is_active: false });
    expect(await row(v2)).toMatchObject({ is_active: true });
    expect(await events(v1)).toContain("duplicated");
    expect(await events(v1)).toContain("switched_off");
  });

  it("templates and their history are never deleted or rewritten", async () => {
    const id = await save(MK, base);
    expect(await errorOf(db.query("delete from public.whatsapp_templates where id = $1", [id]))).toBeTruthy();
    expect(await errorOf(db.query("update public.whatsapp_template_events set action = 'edited'"))).toBeTruthy();
    expect(await errorOf(db.query("delete from public.whatsapp_template_events"))).toBeTruthy();
  });

  it("template calls to Meta are logged by template managers; settings calls stay Super Admin only", async () => {
    await call(MK, "select public.whatsapp_log_call('template_submit', true, 200, null, null, null, '{}'::jsonb, null)");
    expect(await errorOf(call(MK, "select public.whatsapp_log_call('connection_check', true, 200, null, null, null, '{}'::jsonb, null)"))).toMatch(/not allowed/);
    expect(await errorOf(call(FU, "select public.whatsapp_log_call('template_status', true, 200, null, null, null, '{}'::jsonb, null)"))).toMatch(/not allowed/);
  });
});
