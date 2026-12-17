import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/**
 * Phase 20 P20-2 — data retention (D-28, T-72): the automatic clean-up removes only what is past its time (sign-in
 * codes and sessions 90 days, notifications and emails 1 year, WhatsApp words 2 years), runs once a day, keeps the
 * words out of the change history, and Settings → Data Retention is for Super Admin only.
 */
let db: PGlite;
const SA = "a3000000-0000-4000-8000-000000000001";
const AG = "a3000000-0000-4000-8000-000000000002";
const GONE = "a3000000-0000-4000-8000-000000000003"; // switched off

type Row = Record<string, unknown>;
const call = <T extends Row = Row>(user: string | null, sql: string, params: unknown[] = []) =>
  as(db, user ? "authenticated" : "anon", user, () => db.query<T>(sql, params));
const count = async (sql: string, params: unknown[] = []) => (await db.query<{ n: number }>(`select count(*)::int as n from ${sql}`, params)).rows[0].n;
const daily = (user: string) => call<{ r: Row | null }>(user, "select public.retention_daily() as r").then((q) => q.rows[0].r);

let oldConversation: string;
let newConversation: string;

beforeAll(async () => {
  db = await createTestDatabase();
  await createUser(db, { id: SA, otpVerified: true, fullName: "Super Admin" });
  await createUser(db, { id: AG, type: "temporary", otpVerified: true, fullName: "Agent" });
  await createUser(db, { id: GONE, type: "temporary", otpVerified: true, active: false, fullName: "Left" });
  await db.query("insert into public.user_roles (user_id, role_key) values ($1, 'super_admin'), ($2, 'agent'), ($3, 'agent')", [SA, AG, GONE]);

  await db.exec("set session_replication_role = replica");
  const old = (d: string) => `now() - interval '${d}'`;
  // Sign-in: codes, sessions and lockouts (old ones go, recent ones stay).
  for (const [when, user] of [[old("91 days"), AG], [old("10 days"), AG]] as const) {
    await db.query(`insert into public.otp_challenges (user_id, session_id, code_hash, created_at, expires_at) values ($1, $2, '\\x00', ${when}, ${when})`, [user, randomUUID()]);
    await db.query(`insert into public.otp_verified_sessions (session_id, user_id, verified_at) values ($1, $2, ${when})`, [randomUUID(), user]);
  }
  await db.query(`insert into public.auth_lockouts (identifier_hash, updated_at) values ('old', ${old("100 days")}), ('new', now())`);
  // Notifications and emails: older than a year go (the email first, then its notification).
  for (const [when, tag] of [[old("13 months"), "old"], [old("2 months"), "new"]] as const) {
    const n = (await db.query<{ id: string }>(
      `insert into public.notifications (user_id, kind, entity_type, entity_id, created_at) values ($1, 'sale_pending', 'sales', $2, ${when}) returning id`,
      [AG, randomUUID()])).rows[0].id;
    await db.query(`insert into public.email_outbox (notification_id, user_id, subject, body, link_path, status, created_at)
      values ($1, $2, $3, 'Body', '/approvals', 'sent', ${when})`, [n, AG, `Email ${tag}`]);
  }
  await db.exec("set session_replication_role = origin");

  // WhatsApp: change history must not keep the words (masked from now on), even when written normally.
  oldConversation = (await db.query<{ id: string }>(
    "insert into public.whatsapp_conversations (phone, last_preview, last_message_at) values ('+252634440001', 'Old words', now() - interval '25 months') returning id")).rows[0].id;
  newConversation = (await db.query<{ id: string }>(
    "insert into public.whatsapp_conversations (phone, last_preview) values ('+252634440002', 'New words') returning id")).rows[0].id;
  await db.query("insert into public.whatsapp_messages (conversation_id, direction, kind, body, created_at) values ($1, 'in', 'text', 'Secret old words', now() - interval '25 months')", [oldConversation]);
  await db.query("insert into public.whatsapp_messages (conversation_id, direction, kind, body) values ($1, 'in', 'text', 'Fresh words')", [newConversation]);
}, 60_000);

describe("daily clean-up (D-28)", () => {
  it("does nothing for a switched-off person", async () => {
    expect(await daily(GONE)).toBeNull();
    expect(await count("public.retention_runs")).toBe(0);
  });

  it("removes only what is past its time, once a day, and records counts", async () => {
    const counts = await daily(AG);
    expect(counts).toMatchObject({ sign_in_codes: 1, lockouts: 1, emails: 1, notifications: 1, whatsapp_messages: 1, whatsapp_previews: 1 });
    expect(Number(counts!.sessions)).toBeGreaterThanOrEqual(1);
    expect(await count("public.otp_challenges")).toBe(1);
    expect(await count("public.otp_verified_sessions where user_id = $1", [AG])).toBe(2); // the recent one + the harness session
    expect(await count("public.auth_lockouts")).toBe(1);
    expect(await count("public.email_outbox")).toBe(1);
    expect(await count("public.notifications")).toBe(1);
    // WhatsApp: words cleared, the record (who / when / direction) kept; recent words untouched.
    const msgs = (await db.query<{ body: string | null; conversation_id: string }>("select body, conversation_id from public.whatsapp_messages")).rows;
    expect(msgs).toHaveLength(2);
    expect(msgs.find((m) => m.conversation_id === oldConversation)!.body).toBeNull();
    expect(msgs.find((m) => m.conversation_id === newConversation)!.body).toBe("Fresh words");
    expect((await db.query<{ p: string | null }>("select last_preview as p from public.whatsapp_conversations where id = $1", [oldConversation])).rows[0].p).toBeNull();

    expect(await daily(SA)).toBeNull(); // already ran today
    const runs = (await db.query<{ ran_by: string }>("select ran_by from public.retention_runs")).rows;
    expect(runs).toEqual([{ ran_by: AG }]);
    expect(await count("public.activity_log where action = 'retention.run'")).toBe(1);
  });

  it("the change history never holds the WhatsApp words", async () => {
    const leaked = await count(`public.change_log where table_name in ('whatsapp_messages', 'whatsapp_conversations')
      and (coalesce(old_data::text, '') || coalesce(new_data::text, '')) ~ '(Secret old words|Fresh words|Old words|New words)'`);
    expect(leaked).toBe(0);
    expect(await count("public.change_log where table_name = 'whatsapp_messages' and new_data ->> 'body' = '***'")).toBe(2);
  });

  it("the run history cannot be changed", async () => {
    expect(await errorOf(db.query("delete from public.retention_runs"))).toMatch(/append-only/);
  });
});

describe("Settings → Data Retention", () => {
  it("shows every rule with the oldest record, what is due and the last runs — Super Admin only", async () => {
    const s = (await call<{ s: { rules: Row[]; runs: Row[] } }>(SA, "select public.retention_status() as s")).rows[0].s;
    expect(s.rules.map((r) => r.key)).toEqual(["sales", "stock", "payroll", "audit", "leave", "sign_in", "notifications", "whatsapp_text", "whatsapp_consent", "surveys"]);
    expect(s.rules.find((r) => r.key === "sales")).toMatchObject({ keep: "7 years", action: "review", due: 0 });
    expect(s.rules.find((r) => r.key === "leave")).toMatchObject({ basis: "after_leaving", due: 0 });
    expect(s.rules.find((r) => r.key === "sign_in")).toMatchObject({ keep: "90 days", action: "delete", due: 0 });
    expect(s.rules.find((r) => r.key === "whatsapp_consent")).toMatchObject({ keep: null, action: "keep" });
    expect(s.runs).toHaveLength(1);
    expect(await errorOf(call(AG, "select public.retention_status()"))).toMatch(/not allowed/);
    expect(await errorOf(call(null, "select public.retention_status()"))).toMatch(/permission denied/);
    expect(await errorOf(call(null, "select public.retention_daily()"))).toMatch(/permission denied/);
    expect(await errorOf(call(SA, "select * from public.retention_rules"))).toMatch(/permission denied/);
    expect(await errorOf(call(SA, "select app.retention_clean()"))).toMatch(/permission denied/);
  });

  it("leave documents count from the day the person left", async () => {
    await db.exec("set session_replication_role = replica");
    // The person was switched off 8 years ago (move their profile history back in time).
    await db.query("update public.change_log set occurred_at = occurred_at - interval '8 years' where table_name = 'user_profiles' and record_key = $1", [GONE]);
    await db.exec("set session_replication_role = origin");
    const left = (await db.query<{ old: boolean }>("select app.left_at($1) < now() - interval '7 years' as old", [GONE])).rows[0].old;
    expect(left).toBe(true);
    expect((await db.query<{ l: string | null }>("select app.left_at($1) as l", [AG])).rows[0].l).toBeNull(); // still working
  });
});
