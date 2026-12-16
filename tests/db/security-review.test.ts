import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/**
 * P20-1 security review (T-71, SDD §23): checks across the WHOLE database, so a future migration that forgets a rule
 * fails here — no table or sequence open to anonymous visitors, every access rule reaches the active-user check,
 * every SECURITY DEFINER function pinned to search_path '', only the sign-in lockout functions callable without
 * signing in, server-only functions closed to signed-in users, private storage, and the download rate limit.
 */
let db: PGlite;
const SA = "a2000000-0000-4000-8000-000000000001";
const AG = "a2000000-0000-4000-8000-000000000002";

type Row = Record<string, unknown>;
const rows = async <T extends Row = Row>(sql: string) => (await db.query<T>(sql)).rows;

beforeAll(async () => {
  db = await createTestDatabase();
  for (const [id, role, type] of [[SA, "super_admin", "permanent"], [AG, "agent", "temporary"]] as const) {
    await createUser(db, { id, type, otpVerified: true, fullName: `Person ${id.slice(-1)}` });
    await db.query("insert into public.user_roles (user_id, role_key) values ($1, $2)", [id, role]);
  }
}, 60_000);

describe("anonymous visitors (not signed in)", () => {
  it("have no rights on any table, view or sequence in public, and no access to the app schema", async () => {
    expect(await rows(`select c.relname, p.priv from pg_class c join pg_namespace n on n.oid = c.relnamespace,
        unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p(priv)
        where n.nspname = 'public' and c.relkind in ('r','p','v','m','f') and has_table_privilege('anon', c.oid, p.priv)`)).toEqual([]);
    expect(await rows(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and case when c.relkind = 'S' then (has_sequence_privilege('anon', c.oid, 'USAGE') or has_sequence_privilege('authenticated', c.oid, 'USAGE')) else false end`)).toEqual([]);
    expect((await rows<{ u: boolean }>("select has_schema_privilege('anon', 'app', 'USAGE') as u"))[0].u).toBe(false);
  });

  it("can call only the two sign-in lockout functions", async () => {
    const callable = await rows<{ proname: string }>(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'EXECUTE') order by 1`);
    expect(callable.map((r) => r.proname)).toEqual(["auth_lockout_until", "auth_record_failure"]);
  });
});

describe("signed-in users", () => {
  it("cannot write any table directly — every change goes through a checked database function", async () => {
    expect(await rows(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace,
        unnest(array['INSERT','UPDATE','DELETE','TRUNCATE']) p(priv)
        where n.nspname = 'public' and c.relkind in ('r','p') and has_table_privilege('authenticated', c.oid, p.priv)`)).toEqual([]);
  });

  it("every access rule (tables and storage) reaches the active-user check, directly, through a helper or through its parent table", async () => {
    const policies = await rows<{ schemaname: string; tablename: string; policyname: string; text: string }>(
      `select schemaname, tablename, policyname, coalesce(qual, '') || ' ' || coalesce(with_check, '') as text
       from pg_policies where schemaname in ('public', 'storage')`);
    expect(policies.length).toBeGreaterThan(50);
    const bodies = new Map((await rows<{ proname: string; src: string }>(
      "select p.proname, p.prosrc as src from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app'")).map((r) => [r.proname, r.src]));
    const byTable = new Map<string, string[]>();
    for (const p of policies) byTable.set(p.tablename, [...(byTable.get(p.tablename) ?? []), p.text]);
    const ACTIVE = /\b(is_active_user|has_permission|in_scope|permission_scope)\b/;
    const reaches = (text: string, seen: Set<string>): boolean => {
      if (ACTIVE.test(text)) return true;
      for (const [, fn] of text.matchAll(/app\.(\w+)\(/g)) {
        if (seen.has(fn)) continue;
        seen.add(fn);
        if (reaches(bodies.get(fn) ?? "", seen)) return true;
      }
      // EXISTS over a parent table: that table's own rules apply inside the policy.
      for (const [, parent] of text.matchAll(/FROM (?:public\.)?(\w+) \w+\s/g)) {
        if (seen.has(`t:${parent}`) || !byTable.has(parent)) continue;
        seen.add(`t:${parent}`);
        if (byTable.get(parent)!.every((t) => reaches(t, seen))) return true;
      }
      return false;
    };
    const missing = policies.filter((p) => !reaches(p.text, new Set())).map((p) => `${p.schemaname}.${p.tablename}.${p.policyname}`);
    expect(missing).toEqual([]);
  });

  it("cannot call the server-only functions (sign-in codes, survey sync, WhatsApp sender and webhook)", async () => {
    const serverOnly = await rows<{ proname: string }>(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and has_function_privilege('service_role', p.oid, 'EXECUTE')
          and not has_function_privilege('authenticated', p.oid, 'EXECUTE') order by 1`);
    expect(serverOnly.map((r) => r.proname)).toEqual([
      "issue_otp_challenge", "record_otp_delivery", "survey_sync_begin", "survey_sync_compare", "survey_sync_due", "survey_sync_finish",
      "survey_sync_form", "survey_sync_store", "survey_sync_versions", "whatsapp_inbound_message", "whatsapp_message_received",
      "whatsapp_send_claim", "whatsapp_send_result", "whatsapp_status_update", "whatsapp_stop_received",
    ]);
    expect(await errorOf(as(db, "authenticated", SA, () => db.query("select * from public.whatsapp_send_claim(10)")))).toMatch(/permission denied/);
  });
});

describe("database functions and storage", () => {
  it("every SECURITY DEFINER function in public and app runs with search_path ''", async () => {
    expect(await rows(`select n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname in ('public', 'app') and p.prosecdef and not coalesce(p.proconfig @> array['search_path=""'], false)`)).toEqual([]);
  });

  it("file buckets are private, with a size limit and allowed file types", async () => {
    const buckets = await rows<{ id: string; public: boolean; file_size_limit: number; allowed_mime_types: string[] }>(
      "select id, public, file_size_limit, allowed_mime_types from storage.buckets order by id");
    expect(buckets.map((b) => b.id)).toEqual(["leave-attachments", "voucher-artwork"]);
    for (const b of buckets) {
      expect(b.public, b.id).toBe(false);
      expect(Number(b.file_size_limit), b.id).toBeLessThanOrEqual(5 * 1024 * 1024);
      expect(b.allowed_mime_types?.length, b.id).toBeGreaterThan(0);
    }
  });
});

describe("download rate limit (SDD §23.1)", () => {
  const log = (user: string) => as(db, "authenticated", user, () => db.query("select public.log_export('sales', 'csv', '{}'::jsonb, 1)"));
  const check = (user: string | null) =>
    as(db, user ? "authenticated" : "anon", user, () => db.query<{ ok: boolean }>("select public.export_rate_check() as ok")).then((q) => q.rows[0].ok);

  it("allows 30 downloads in 10 minutes, then refuses until older ones are 10 minutes old", async () => {
    expect(await check(SA)).toBe(true);
    for (let i = 0; i < 30; i++) await log(SA);
    expect(await check(SA)).toBe(false);
    expect(await errorOf(log(SA))).toMatch(/EXPORT_RATE_LIMIT/);
    expect((await rows<{ n: number }>(`select count(*)::int as n from public.export_log where user_id = '${SA}'`))[0].n).toBe(30);
    await db.exec("set session_replication_role = replica");
    await db.query("update public.export_log set created_at = created_at - interval '11 minutes' where user_id = $1", [SA]);
    await db.exec("set session_replication_role = origin");
    expect(await check(SA)).toBe(true);
    await log(SA);
  });

  it("is per person, and anonymous visitors cannot ask", async () => {
    expect(await check(AG)).toBe(true);
    expect(await errorOf(check(null))).toMatch(/permission denied/);
  });
});
