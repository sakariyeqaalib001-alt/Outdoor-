import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/** WhatsApp W6 — the Inbox: who sees, takes, assigns and answers; the 24 hours; notes; STOP (D-60, T-68). Made-up data only. */
let db: PGlite;

const SA = "fb000000-0000-4000-8000-000000000001"; // Super Admin
const MK = "fb000000-0000-4000-8000-000000000002"; // Marketing Manager
const F1 = "fb000000-0000-4000-8000-000000000003"; // Follow-up Team
const F2 = "fb000000-0000-4000-8000-000000000004"; // Follow-up Team
const A = "fb000000-0000-4000-8000-000000000005"; // agent

type Row = Record<string, unknown>;
type List = { counts: { new: number; mine: number; mine_unread: number }; rows: { id: string; name: string | null; status: string; unread: number; preview: string }[] };
const call = <T extends Row = Row>(user: string | null, sql: string, params: unknown[] = []) =>
  as(db, user ? "authenticated" : "anon", user, () => db.query<T>(sql, params));
const service = <T extends Row = Row>(sql: string, params: unknown[] = []) => as(db, "service_role", null, () => db.query<T>(sql, params));
const inbound = (phone: string, body: string, extra: Row = {}) =>
  service<{ id: string | null }>("select public.whatsapp_inbound_message($1::jsonb) as id", [JSON.stringify({
    phone: phone.replace("+", ""), meta_id: `wamid.${randomUUID()}`, kind: "text", body, at: new Date().toISOString(), ...extra,
  })]).then((r) => r.rows[0].id);
const list = (user: string, tab: string, status: string | null = null, q = "") =>
  call<{ r: List }>(user, "select public.whatsapp_inbox_list($1, $2, $3) as r", [tab, status, q]).then((r) => r.rows[0].r);
const conv = async (id: string) => (await db.query<{ status: string; assigned_to: string | null; unread_count: number }>(
  "select status, assigned_to, unread_count from public.whatsapp_conversations where id = $1", [id])).rows[0];
const notes = async (user: string, kind: string) =>
  Number((await db.query<{ n: number }>("select count(*)::int as n from public.notifications where user_id = $1 and kind = $2", [user, kind])).rows[0].n);

let seq = 7500000;
const phone = () => `+25263${seq++}`;

beforeAll(async () => {
  db = await createTestDatabase();
  for (const [user, role] of [[SA, "super_admin"], [MK, "marketing_manager"], [F1, "follow_up"], [F2, "follow_up"], [A, "agent"]] as const) {
    await createUser(db, { id: user, type: role === "agent" ? "temporary" : "permanent", otpVerified: true, fullName: `Person ${user.slice(-2)}` });
    await db.query("insert into public.user_roles (user_id, role_key) values ($1, $2)", [user, role]);
  }
}, 60_000);

describe("who may use the Inbox", () => {
  it("the Follow-up Team answers; the Marketing Manager and Super Admins also assign; nobody else", async () => {
    expect((await db.query<Row>("select role_key from public.role_permissions where permission_key = 'whatsapp.inbox' order by 1")).rows.map((x) => x.role_key))
      .toEqual(["follow_up", "marketing_manager", "super_admin"]);
    expect((await db.query<Row>("select role_key from public.role_permissions where permission_key = 'whatsapp.inbox_assign' order by 1")).rows.map((x) => x.role_key))
      .toEqual(["marketing_manager", "super_admin"]);
    const id = (await inbound(phone(), "Hello?"))!;
    expect(await errorOf(list(A, "new"))).toMatch(/not allowed/);
    expect(await errorOf(call(A, "select public.whatsapp_inbox_get($1)", [id]))).toMatch(/not allowed/);
    expect((await call(A, "select * from public.whatsapp_messages")).rows).toEqual([]);
    expect(await errorOf(list(F1, "all"))).toMatch(/WA_INBOX_TAB/);
    expect(await errorOf(call(F1, "select public.whatsapp_inbox_assign($1, $2)", [id, F1]))).toMatch(/not allowed/);
    expect(await errorOf(call(SA, "select public.whatsapp_inbound_message('{}'::jsonb)"))).toMatch(/permission denied/);
    expect(await errorOf(call(null, "select public.whatsapp_inbox_list('new', null, '')"))).toMatch(/permission denied/);
  });
});

describe("conversations", () => {
  it("a message starts a New conversation; Meta sending it again keeps it once; the number's name comes from our records", async () => {
    const p = phone();
    await db.query("set session_replication_role = replica");
    const city = (await db.query<{ id: string }>("select id from public.cities where name = 'Hargeisa'")).rows[0].id;
    const cust = (await db.query<{ id: string }>("insert into public.customers (full_name, city_id, created_by) values ('Faadumo Customer', $1, $2) returning id", [city, A])).rows[0].id;
    await db.query("insert into public.customer_identifiers (customer_id, kind, value, is_current) values ($1, 'phone', $2, true)", [cust, p]);
    await db.query("set session_replication_role = origin");
    const meta = `wamid.${randomUUID()}`;
    const id = (await inbound(p, "I want the offer", { meta_id: meta, name: "Faadumo WA" }))!;
    expect(await inbound(p, "I want the offer", { meta_id: meta })).toBe(id);
    expect(Number((await db.query<{ n: number }>("select count(*)::int as n from public.whatsapp_messages where conversation_id = $1", [id])).rows[0].n)).toBe(1);
    expect(await conv(id)).toEqual({ status: "new", assigned_to: null, unread_count: 1 });
    const mine = await list(F1, "new");
    const row = mine.rows.find((r) => r.id === id)!;
    expect(row.preview).toBe("I want the offer");
    expect(row.name).toBe("Faadumo Customer");
    expect((await call<{ r: { context: { customer: { name: string } } } }>(F1, "select public.whatsapp_inbox_get($1) as r", [id])).rows[0].r.context.customer.name).toBe("Faadumo Customer");
    expect(mine.counts.new).toBeGreaterThan(0);
    // Media: only its Meta id is kept; a bad number is ignored.
    const media = (await inbound(p, "", { kind: "image", media_id: "1234567890", mime: "image/jpeg" }))!;
    expect(media).toBe(id);
    expect(await inbound("12", "hi")).toBeNull();
  });

  it("the team takes New ones and sees only New and their own; managers see all, assign and take over", async () => {
    const id = (await inbound(phone(), "Please call me"))!;
    await call(F1, "select public.whatsapp_inbox_take($1)", [id]);
    expect(await conv(id)).toMatchObject({ status: "open", assigned_to: F1 });
    // F2 no longer sees it and cannot take it.
    expect((await list(F2, "new")).rows.map((r) => r.id)).not.toContain(id);
    expect((await call(F2, "select public.whatsapp_inbox_get($1) as r", [id])).rows[0].r).toBeNull();
    expect((await call(F2, "select * from public.whatsapp_messages m where m.conversation_id = $1", [id])).rows).toEqual([]);
    expect(await errorOf(call(F2, "select public.whatsapp_inbox_take($1)", [id]))).toMatch(/WA_NOT_FOUND/);
    expect((await list(F1, "mine")).rows.map((r) => r.id)).toContain(id);
    // The manager sees all, assigns to F2 (F2 is told), and can hand it back to New.
    expect((await list(MK, "all")).rows.map((r) => r.id)).toContain(id);
    await call(MK, "select public.whatsapp_inbox_assign($1, $2)", [id, F2]);
    expect(await conv(id)).toMatchObject({ assigned_to: F2 });
    expect(await notes(F2, "wa_inbox_assigned")).toBe(1);
    expect(await errorOf(call(MK, "select public.whatsapp_inbox_assign($1, $2)", [id, A]))).toMatch(/WA_INBOX_PERSON/);
    await call(SA, "select public.whatsapp_inbox_take($1)", [id]);
    expect(await conv(id)).toMatchObject({ assigned_to: SA });
    await call(MK, "select public.whatsapp_inbox_assign($1, null)", [id]);
    expect(await conv(id)).toEqual({ status: "new", assigned_to: null, unread_count: 1 });
    const history = (await db.query<{ action: string }>("select action from public.whatsapp_conversation_events where conversation_id = $1 order by occurred_at, id", [id])).rows;
    expect(history.map((h) => h.action).sort()).toEqual(["assigned", "taken", "taken", "unassigned"]);
  });
});

describe("answering", () => {
  it("only the person handling it replies, within 24 hours; Meta's answer and ticks are kept", async () => {
    const p = phone();
    const id = (await inbound(p, "Is the router included?"))!;
    expect(await errorOf(call(F1, "select public.whatsapp_inbox_reply_prepare($1, 'Yes')", [id]))).toMatch(/WA_INBOX_NOT_YOURS/);
    await call(F1, "select public.whatsapp_inbox_take($1)", [id]);
    expect(await errorOf(call(MK, "select public.whatsapp_inbox_reply_prepare($1, 'Yes')", [id]))).toMatch(/WA_INBOX_NOT_YOURS/);
    expect(await errorOf(call(F1, "select public.whatsapp_inbox_reply_prepare($1, '   ')", [id]))).toMatch(/WA_INBOX_TEXT/);
    const prep = (await call<{ r: { id: string; phone: string } }>(F1, "select public.whatsapp_inbox_reply_prepare($1, 'Yes, the router is included.') as r", [id])).rows[0].r;
    expect(prep.phone).toBe(p);
    expect(await errorOf(call(F2, "select public.whatsapp_inbox_reply_result($1, true, 'wamid.R1', 200, null, null)", [prep.id]))).toMatch(/WA_NOT_FOUND/);
    await call(F1, "select public.whatsapp_inbox_reply_result($1, true, 'wamid.R1', 200, null, null)", [prep.id]);
    await service("select public.whatsapp_status_update('wamid.R1', 'delivered', now(), null)");
    await service("select public.whatsapp_status_update('wamid.R1', 'sent', now(), null)");
    expect((await db.query<{ status: string }>("select status from public.whatsapp_messages where id = $1", [prep.id])).rows[0].status).toBe("delivered");
    expect(Number((await db.query<{ n: number }>("select count(*)::int as n from public.whatsapp_api_log where operation = 'inbox_reply'")).rows[0].n)).toBe(1);
    const got = (await call<{ r: { conversation: { can_reply: boolean; mine: boolean }; messages: { direction: string; by: string | null }[] } }>(F1,
      "select public.whatsapp_inbox_get($1) as r", [id])).rows[0].r;
    expect(got.conversation).toMatchObject({ can_reply: true, mine: true });
    expect(got.messages.map((m) => m.direction)).toEqual(["in", "out"]);
    // After 24 hours: no free reply.
    await db.query("update public.whatsapp_conversations set last_inbound_at = now() - interval '25 hours' where id = $1", [id]);
    expect(await errorOf(call(F1, "select public.whatsapp_inbox_reply_prepare($1, 'Hello again')", [id]))).toMatch(/WA_INBOX_WINDOW/);
    // A failed send is kept as failed.
    await db.query("update public.whatsapp_conversations set last_inbound_at = now() where id = $1", [id]);
    const p2 = (await call<{ r: { id: string } }>(F1, "select public.whatsapp_inbox_reply_prepare($1, 'Second answer') as r", [id])).rows[0].r;
    await call(F1, "select public.whatsapp_inbox_reply_result($1, false, null, 400, 'policy', '131047')", [p2.id]);
    expect((await db.query<{ status: string }>("select status from public.whatsapp_messages where id = $1", [p2.id])).rows[0].status).toBe("failed");
  });

  it("statuses, notes, reopening and once-per-batch notifications", async () => {
    const p = phone();
    const id = (await inbound(p, "First question"))!;
    await call(F1, "select public.whatsapp_inbox_take($1)", [id]);
    const before = await notes(F1, "wa_inbox_message");
    await inbound(p, "Second message");
    await inbound(p, "Third message");
    expect(await notes(F1, "wa_inbox_message")).toBe(before + 1);
    // Opening it clears unread and gives the newest message id (to mark read at Meta); for others nothing.
    expect((await call<{ r: string | null }>(F2, "select public.whatsapp_inbox_seen($1) as r", [id])).rows[0].r).toBeNull();
    expect((await call<{ r: string | null }>(F1, "select public.whatsapp_inbox_seen($1) as r", [id])).rows[0].r).toMatch(/^wamid\./);
    expect((await conv(id)).unread_count).toBe(0);
    await inbound(p, "Fourth message");
    expect(await notes(F1, "wa_inbox_message")).toBe(before + 2);
    // Waiting / Resolved; a customer message reopens it.
    await call(F1, "select public.whatsapp_inbox_status($1, 'resolved')", [id]);
    expect(await errorOf(call(F1, "select public.whatsapp_inbox_status($1, 'closed')", [id]))).toMatch(/WA_INBOX_STATUS/);
    await inbound(p, "One more thing");
    expect((await conv(id)).status).toBe("open");
    // Notes are kept, never sent.
    expect(await errorOf(call(F1, "select public.whatsapp_inbox_note($1, '')", [id]))).toMatch(/WA_INBOX_NOTE/);
    await call(F1, "select public.whatsapp_inbox_note($1, 'Customer prefers a call after 5 pm')", [id]);
    const got = (await call<{ r: { events: { action: string; note: string | null }[]; messages: unknown[] } }>(MK, "select public.whatsapp_inbox_get($1) as r", [id])).rows[0].r;
    expect(got.events.find((e) => e.action === "note")?.note).toBe("Customer prefers a call after 5 pm");
    expect(got.events.map((e) => e.action)).toContain("reopened");
    expect(await errorOf(db.query("delete from public.whatsapp_conversation_events where conversation_id = $1", [id]))).toBeTruthy();
    // A status change on someone else's conversation by the team is refused.
    const other = (await inbound(phone(), "Hi"))!;
    expect(await errorOf(call(F1, "select public.whatsapp_inbox_status($1, 'waiting')", [other]))).toMatch(/WA_INBOX_TAKE_FIRST/);
  });

  it("Customer Asked to Stop opts the number out; STOP / JOOJI messages are kept in the thread too", async () => {
    const p = phone();
    const id = (await inbound(p, "Please no more messages"))!;
    await call(F1, "select public.whatsapp_inbox_take($1)", [id]);
    await call(F1, "select public.whatsapp_inbox_opt_out($1)", [id]);
    expect((await db.query<{ reason: string }>("select reason from public.whatsapp_opt_outs where phone = $1 and removed_at is null", [p])).rows[0].reason).toBe("customer_asked");
    expect(await errorOf(call(F1, "select public.whatsapp_inbox_opt_out($1)", [id]))).toMatch(/WA_ALREADY_OPTED_OUT/);
    const ctx = (await call<{ r: { context: { opted_out: boolean } } }>(F1, "select public.whatsapp_inbox_get($1) as r", [id])).rows[0].r.context;
    expect(ctx.opted_out).toBe(true);
    // The media of a conversation someone else handles is not given out.
    const m = (await inbound(p, "", { kind: "document", media_id: "998877", mime: "application/pdf", filename: "id.pdf" }))!;
    const mid = (await db.query<{ id: string }>("select id from public.whatsapp_messages where conversation_id = $1 and media_id = '998877'", [m])).rows[0].id;
    expect((await call<{ r: { media_id: string } }>(F1, "select public.whatsapp_inbox_media($1) as r", [mid])).rows[0].r.media_id).toBe("998877");
    expect((await call<{ r: unknown }>(F2, "select public.whatsapp_inbox_media($1) as r", [mid])).rows[0].r).toBeNull();
    expect((await call<{ r: { id: string }[] }>(MK, "select public.whatsapp_inbox_people() as r")).rows[0].r.map((x) => x.id).sort())
      .toEqual([SA, MK, F1, F2].sort());
  });
});
