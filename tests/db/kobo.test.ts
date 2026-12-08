import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createKoboClient } from "@/server/kobo/client";
import { syncProject, type Rpc, type Trigger } from "@/server/kobo/sync";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/**
 * Phase 18a — KoboToolbox connection and sync (BRD §6.15 FR-KOB-01…05, UAT-15; D-51, T-35).
 * The real sync engine runs against PGlite (as service_role, like the server) and a stand-in Kobo API.
 * Every submission here is made up for the test; nothing comes from the real surveys.
 */
let db: PGlite;

const SA = "e0000000-0000-4000-8000-000000000001"; // Super Admin
const AG = "e0000000-0000-4000-8000-000000000002"; // Sales Agent
const FIN = "e0000000-0000-4000-8000-000000000003"; // Finance

const HARGEISA = "a6dNL6iU7JyBQxRTHqugHz";
const BURCO = "aFncYDsdEzanZcUC3x2RU5";

type Row = Record<string, unknown>;
const call = <T extends Row = Row>(user: string | null, sql: string, params: unknown[] = []) =>
  as(db, user ? "authenticated" : "anon", user, () => db.query<T>(sql, params));
const one = async <T extends Row = Row>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];

// ---------------------------------------------------------------------------
// rpc as the server's service_role client would make it
// ---------------------------------------------------------------------------
const TYPES: Record<string, string> = {
  p_project: "text", p_trigger: "text", p_user: "uuid", p_run: "uuid", p_version: "text", p_content: "jsonb", p_deployed_at: "timestamptz",
  p_kobo_name: "text", p_list: "jsonb", p_complete: "boolean", p_rows: "jsonb", p_ok: "boolean", p_error_code: "text", p_http: "int", p_minutes: "int",
};
const TABLE_FNS = new Set(["survey_sync_begin", "survey_sync_due"]);
const rpc: Rpc = async (fn, args) => {
  const names = Object.keys(args);
  const sqlArgs = names.map((n, i) => `${n} => $${i + 1}::${TYPES[n]}`).join(", ");
  const values = names.map((n) => (TYPES[n] === "jsonb" && args[n] !== null ? JSON.stringify(args[n]) : args[n]));
  try {
    const sql = TABLE_FNS.has(fn) ? `select * from public.${fn}(${sqlArgs})` : `select public.${fn}(${sqlArgs}) as v`;
    const res = await as(db, "service_role", null, () => db.query<Row>(sql, values));
    return { data: TABLE_FNS.has(fn) ? res.rows : res.rows[0]?.v ?? null, error: null };
  } catch (e) {
    return { data: null, error: { message: (e as Error).message } };
  }
};

// ---------------------------------------------------------------------------
// Stand-in Kobo API
// ---------------------------------------------------------------------------
type Sub = Record<string, unknown> & { _id: number };
const form = (v: string, extra: Row[] = []) => ({
  survey: [
    { type: "start", name: "start", $xpath: "start" },
    { type: "begin_group", name: "g", label: ["Contact Info"], $xpath: "g" },
    { type: "geopoint", name: "GPS", label: ["GPS LOCATION"], $xpath: "g/GPS" },
    { type: "select_one", select_from_list_name: "d", name: "District", label: ["District"], $xpath: "g/District", required: true },
    { type: "text", name: "Full_Name", label: ["Full Name"], $xpath: "g/Full_Name" },
    { type: "end_group", $kuid: "x" },
    { type: "integer", name: "Spend", label: [`Monthly spend ${v}`], $xpath: "Spend" },
    { type: "text", name: "Submitted_By", label: ["Submitted By"], $xpath: "Submitted_By" },
    ...extra,
  ],
  choices: [{ list_name: "d", name: "one", label: ["District One"] }, { list_name: "d", name: "two", label: ["District Two"] }],
  settings: {},
});

type Fault = { status?: number; throw?: "timeout" | "network"; body?: string; times: number };
class FakeKobo {
  assets = new Map<string, { name: string; version: string; versions: Map<string, Row>; subs: Map<number, Sub> }>();
  faults: { match: RegExp; fault: Fault }[] = [];
  requests: string[] = [];

  constructor() {
    for (const [uid, name] of [[HARGEISA, "Main Win-Back 2027"], [BURCO, "Main Burco Win-Back 2027"]]) {
      this.assets.set(uid, { name, version: "vCurrent01", versions: new Map([["vCurrent01", form("current")], ["vOlder0001", form("older")]]), subs: new Map() });
    }
  }
  add(uid: string, n: number, from = 1, version = "vCurrent01") {
    const a = this.assets.get(uid)!;
    for (let i = from; i < from + n; i++) {
      a.subs.set(i, {
        _id: i, _uuid: `u-${i}`, "meta/instanceID": `uuid:i-${i}-0`, "meta/rootUuid": `uuid:i-${i}`, __version__: version,
        _submission_time: `2026-12-0${1 + (i % 7)}T08:00:00`, _validation_status: {}, "g/District": "one", Spend: i, Submitted_By: "Test enumerator",
      });
    }
  }
  fail(match: RegExp, fault: Fault) {
    this.faults.push({ match, fault });
  }
  fetch: typeof fetch = async (input) => {
    const url = new URL(String(input));
    this.requests.push(url.pathname + url.search);
    const f = this.faults.find((x) => x.match.test(url.pathname + url.search) && x.fault.times > 0);
    if (f) {
      f.fault.times--;
      if (f.fault.throw === "timeout") throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
      if (f.fault.throw === "network") throw new TypeError("fetch failed");
      return new Response(f.fault.body ?? "{}", { status: f.fault.status ?? 200 });
    }
    const m = url.pathname.match(/^\/api\/v2\/assets\/([^/]+)\/(?:(data)\/|versions\/([^/]+)\/)?$/);
    const a = m ? this.assets.get(m[1]) : undefined;
    if (!m || !a) return new Response('{"detail":"Not found."}', { status: 404 });
    if (m[3]) {
      const content = a.versions.get(m[3]);
      return content ? Response.json({ uid: m[3], content, date_deployed: "2026-12-01T00:00:00Z" }) : new Response("{}", { status: 404 });
    }
    if (!m[2]) return Response.json({ name: a.name, deployed_version_id: a.version, date_deployed: "2026-12-08T08:00:00Z", content: a.versions.get(a.version) });
    let rows = [...a.subs.values()].sort((x, y) => x._id - y._id);
    const query = url.searchParams.get("query");
    if (query) {
      const ids = new Set<number>((JSON.parse(query)._id?.$in ?? []) as number[]);
      rows = rows.filter((r) => ids.has(r._id));
    }
    const fields = url.searchParams.get("fields");
    if (fields) {
      const keep = JSON.parse(fields) as string[];
      rows = rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => keep.includes(k))) as Sub);
    }
    const start = Number(url.searchParams.get("start") ?? 0);
    const limit = Number(url.searchParams.get("limit") ?? 100);
    const slice = rows.slice(start, start + limit);
    const next = start + limit < rows.length ? `https://kobo.test${url.pathname}?start=${start + limit}` : null;
    return Response.json({ count: rows.length, next, previous: null, results: slice });
  };
}

let kobo: FakeKobo;
const client = () => createKoboClient({ baseUrl: "https://kobo.test", token: "test-token", fetch: kobo.fetch, sleep: async () => {}, backoff: [1, 1, 1] });
const sync = (project: string, trigger: Trigger = "auto", userId: string | null = null) =>
  syncProject({ rpc, kobo: client(), project, trigger, userId, pause: async () => {} });

const stored = async (project: string) =>
  (await one<{ n: number }>("select count(*)::int as n from public.survey_submissions where project_key = $1", [project])).n;
const runs = async (project: string) =>
  (await db.query<{ status: string; trigger: string; inserted: number; updated: number; deleted: number; restored: number; error_code: string | null }>(
    "select status, trigger, inserted, updated, deleted, restored, error_code from public.survey_sync_runs where project_key = $1 order by finished_at", [project])).rows;
const state = (project: string) => one<{ last_status: string; failed_tries: number; last_error: string | null; run_id: string | null }>(
  "select last_status, failed_tries, last_error, run_id from app.survey_sync_state where project_key = $1", [project]);
/** Let the next automatic check happen now (as if 5+ minutes had passed). */
const ageChecks = () => db.query("update app.survey_sync_state set last_attempt_at = now() - interval '61 minutes'");

beforeAll(async () => {
  db = await createTestDatabase();
  for (const [user, role] of [[SA, "super_admin"], [AG, "agent"], [FIN, "finance"]] as const) {
    await createUser(db, { id: user, type: role === "agent" ? "temporary" : "permanent", otpVerified: true });
    await db.query("insert into public.user_roles (user_id, role_key) values ($1, $2)", [user, role]);
  }
}, 60_000);

beforeEach(() => {
  kobo = new FakeKobo();
});

describe("the five survey projects (D-51)", () => {
  it("are set up with the confirmed Kobo project ids, all switched on", async () => {
    const rows = (await db.query<{ key: string; name: string; asset_uid: string; city: string; enabled: boolean }>(
      "select p.key, p.name, p.asset_uid, c.name as city, p.enabled from public.survey_projects p left join public.cities c on c.id = p.city_id order by p.sort_order")).rows;
    expect(rows.map((r) => [r.key, r.name, r.asset_uid, r.city, r.enabled])).toEqual([
      ["hargeisa", "Hargeisa Survey", "a6dNL6iU7JyBQxRTHqugHz", "Hargeisa", true],
      ["hargeisa_sme", "Hargeisa SME Survey", "anYt6mLNwagRRRjmAPv3oR", "Hargeisa", true],
      ["burco", "Burco Survey", "aFncYDsdEzanZcUC3x2RU5", "Burco", true],
      ["borama", "Borama Survey", "aT6CT4vs3aKvYW2FxyfY6P", "Borama", true],
      ["berbera", "Berbera Survey", "amoEcjapncRnusM2H6uh7o", "Berbera", true],
    ]);
  });
});

describe("sync (UAT-15)", () => {
  it("first sync loads the full history page by page, with the form design", async () => {
    kobo.add(HARGEISA, 2_345);
    const r = await sync("hargeisa", "manual", SA);
    expect(r).toMatchObject({ status: "ok", listed: 2_345, fetched: 2_345, inserted: 2_345, updated: 0 });
    expect(await stored("hargeisa")).toBe(2_345);
    // 3 pages of the light list, 24 batches of 100.
    expect(kobo.requests.filter((u) => u.includes("fields=")).length).toBe(3);
    expect(kobo.requests.filter((u) => u.includes("query=")).length).toBe(24);
    const v = await one<{ n: number; name: string }>(
      "select count(*)::int as n, max(p.kobo_name) as name from public.survey_form_versions v join public.survey_projects p on p.key = v.project_key where v.project_key = 'hargeisa'");
    expect(v).toEqual({ n: 1, name: "Main Win-Back 2027" });
    const sub = await one<{ submitted_at: Date; data: Row; first_run_id: string }>("select submitted_at, data, first_run_id from public.survey_submissions where project_key = 'hargeisa' and kobo_id = 1");
    expect(sub.submitted_at.toISOString()).toBe("2026-12-02T08:00:00.000Z"); // Kobo time is UTC
    expect(sub.data).toMatchObject({ _id: 1, "g/District": "one", Spend: 1 }); // the original JSON is kept
    const [run] = await runs("hargeisa");
    expect(run).toMatchObject({ status: "ok", trigger: "manual", inserted: 2_345 });
  });

  it("re-sync never duplicates, and a quiet automatic check writes no history row", async () => {
    kobo.add(HARGEISA, 2_345);
    const before = (await runs("hargeisa")).length;
    await ageChecks();
    const r = await sync("hargeisa");
    expect(r).toMatchObject({ status: "ok", listed: 2_345, fetched: 0, inserted: 0, updated: 0 });
    expect(await stored("hargeisa")).toBe(2_345);
    expect((await runs("hargeisa")).length).toBe(before);
    expect((await state("hargeisa")).last_status).toBe("ok");
    // A unique key stops a duplicate even if the database is asked to store the same submission twice.
    expect(await one("select count(*)::int as n from (select kobo_id from public.survey_submissions group by project_key, kobo_id having count(*) > 1) d")).toEqual({ n: 0 });
  });

  it("picks up new and edited submissions, and keeps the earlier version in the change log", async () => {
    kobo.add(HARGEISA, 2_345);
    kobo.add(HARGEISA, 5, 2_346);
    const sub = kobo.assets.get(HARGEISA)!.subs.get(7)!;
    Object.assign(sub, { "meta/instanceID": "uuid:i-7-1", "meta/deprecatedID": "uuid:i-7-0", Spend: 700 });
    await ageChecks();
    const r = await sync("hargeisa");
    expect(r).toMatchObject({ status: "ok", fetched: 6, inserted: 5, updated: 1 });
    const row = await one<{ id: string; edits: number; data: Row }>("select id, edits, data from public.survey_submissions where project_key = 'hargeisa' and kobo_id = 7");
    expect(row.edits).toBe(1);
    expect(row.data.Spend).toBe(700);
    const history = await one<{ old_spend: number }>(
      "select (old_data -> 'data' ->> 'Spend')::int as old_spend from public.change_log where table_name = 'survey_submissions' and record_key = $1 and operation = 'UPDATE'", [row.id]);
    expect(history.old_spend).toBe(7);
    expect((await runs("hargeisa")).at(-1)).toMatchObject({ trigger: "auto", inserted: 5, updated: 1 });
  });

  it("a submission deleted in Kobo is kept, marked and left out of the counts; it comes back if Kobo has it again", async () => {
    kobo.add(HARGEISA, 2_350);
    kobo.assets.get(HARGEISA)!.subs.delete(3);
    await ageChecks();
    expect(await sync("hargeisa")).toMatchObject({ status: "ok" });
    expect(await one("select deleted_in_kobo from public.survey_submissions where project_key = 'hargeisa' and kobo_id = 3")).toEqual({ deleted_in_kobo: true });
    const card = await call<{ submissions: number; deleted: number }>(SA, "select submissions::int, deleted::int from public.survey_overview() where key = 'hargeisa'");
    expect(card.rows[0]).toEqual({ submissions: 2_349, deleted: 1 });
    kobo.add(HARGEISA, 1, 3);
    await ageChecks();
    await sync("hargeisa");
    expect(await one("select deleted_in_kobo from public.survey_submissions where project_key = 'hargeisa' and kobo_id = 3")).toEqual({ deleted_in_kobo: false });
    expect((await runs("hargeisa")).at(-1)).toMatchObject({ restored: 1 });
  });

  it("keeps older form versions that submissions were made with", async () => {
    kobo.add(HARGEISA, 2_350);
    kobo.add(HARGEISA, 2, 2_351, "vOlder0001");
    await ageChecks();
    await sync("hargeisa");
    const versions = (await db.query<{ version_uid: string }>("select version_uid from public.survey_form_versions where project_key = 'hargeisa' order by version_uid")).rows;
    expect(versions.map((v) => v.version_uid)).toEqual(["vCurrent01", "vOlder0001"]);
  });
});

describe("errors (UAT-15)", () => {
  it("retries a timeout and a server error, then carries on", async () => {
    kobo.add(BURCO, 3);
    kobo.fail(/\/data\/.*fields=/, { throw: "timeout", times: 1 });
    kobo.fail(/\/data\/.*query=/, { status: 502, times: 2 });
    expect(await sync("burco", "manual", SA)).toMatchObject({ status: "ok", inserted: 3 });
  });

  it("stops after the retries and records the error; the stored data stays; nothing is marked deleted", async () => {
    kobo.add(BURCO, 3);
    kobo.fail(/\/data\/.*fields=/, { throw: "timeout", times: 10 });
    await ageChecks();
    expect(await sync("burco")).toEqual({ status: "failed", code: "KOBO_TIMEOUT", http: null });
    expect(await stored("burco")).toBe(3);
    expect(await one("select count(*)::int as n from public.survey_submissions where project_key = 'burco' and deleted_in_kobo")).toEqual({ n: 0 });
    expect(await state("burco")).toMatchObject({ last_status: "failed", failed_tries: 1, last_error: "KOBO_TIMEOUT", run_id: null });
    expect((await runs("burco")).at(-1)).toMatchObject({ status: "failed", error_code: "KOBO_TIMEOUT" });
  });

  it("repeated failures count up without a history row each time, and the wait before the next try grows", async () => {
    kobo.fail(/./, { throw: "network", times: 100 });
    const rowsBefore = (await runs("burco")).length;
    await ageChecks();
    expect(await sync("burco")).toMatchObject({ status: "failed", code: "KOBO_NETWORK" });
    expect((await runs("burco")).length).toBe(rowsBefore);
    expect((await state("burco")).failed_tries).toBe(2);
    // Two failures in a row: the next automatic try waits 20 minutes, not 5.
    await db.query("update app.survey_sync_state set last_attempt_at = now() - interval '6 minutes' where project_key = 'burco'");
    const due = async () => (await as(db, "service_role", null, () => db.query<{ project_key: string }>("select project_key from public.survey_sync_due(5)"))).rows.map((r) => r.project_key);
    expect(await due()).not.toContain("burco");
    await db.query("update app.survey_sync_state set last_attempt_at = now() - interval '21 minutes' where project_key = 'burco'");
    expect(await due()).toContain("burco");
  });

  it("a refused key and a missing project are not retried", async () => {
    kobo.fail(/./, { status: 401, times: 1 });
    expect(await sync("burco", "manual", SA)).toEqual({ status: "failed", code: "KOBO_AUTH", http: 401 });
    expect(kobo.requests.length).toBe(1);
    kobo = new FakeKobo();
    kobo.assets.delete(BURCO);
    expect(await sync("burco", "manual", SA)).toEqual({ status: "failed", code: "KOBO_NOT_FOUND", http: 404 });
  });

  it("a wrong answer from Kobo fails cleanly; a record without an id is noted once", async () => {
    kobo.fail(/\/data\/.*fields=/, { body: '{"unexpected": true}', times: 1 });
    expect(await sync("burco", "manual", SA)).toMatchObject({ status: "failed", code: "KOBO_BAD_RESPONSE" });
    kobo = new FakeKobo();
    kobo.add(BURCO, 3);
    await sync("burco", "manual", SA);
    const store = (rows: unknown) => rpc("survey_sync_store", { p_run: "00000000-0000-4000-8000-000000000000", p_rows: rows });
    expect((await store([])).error?.message).toMatch(/SYNC_NO_RUN/);
    const begun = (await rpc("survey_sync_begin", { p_project: "burco", p_trigger: "manual", p_user: SA })).data as { run_id: string }[];
    const run = begun[0].run_id;
    for (let i = 0; i < 2; i++) await rpc("survey_sync_store", { p_run: run, p_rows: [{ no_id: true }, { _id: 99, _submission_time: "not a time" }] });
    await rpc("survey_sync_finish", { p_run: run, p_ok: true });
    expect(await one("select count(*)::int as n from public.survey_sync_errors where project_key = 'burco'")).toEqual({ n: 2 });
    expect(await one("select submitted_at from public.survey_submissions where project_key = 'burco' and kobo_id = 99")).toEqual({ submitted_at: null });
  });

  it("a failing project never stops another", async () => {
    kobo.add(HARGEISA, 2_350);
    kobo.add(BURCO, 3);
    kobo.fail(new RegExp(`/assets/${HARGEISA}/`), { status: 500, times: 100 });
    await ageChecks();
    expect(await sync("hargeisa")).toMatchObject({ status: "failed", code: "KOBO_SERVER", http: 500 });
    expect(await sync("burco")).toMatchObject({ status: "ok" });
  });
});

describe("one run at a time, switched-off projects", () => {
  it("refuses a second run of the same project; a run that never finished is closed as stopped after 15 minutes", async () => {
    const first = await rpc("survey_sync_begin", { p_project: "borama", p_trigger: "auto", p_user: null });
    expect(first.error).toBeNull();
    expect(await sync("borama", "manual", SA)).toEqual({ status: "skipped", reason: "running" });
    await db.query("update app.survey_sync_state set run_started_at = now() - interval '16 minutes' where project_key = 'borama'");
    kobo.add("aT6CT4vs3aKvYW2FxyfY6P", 0);
    expect((await sync("borama", "manual", SA)).status).not.toBe("skipped");
    expect((await runs("borama"))[0]).toMatchObject({ status: "stopped", error_code: "STOPPED" });
  });

  it("only Super Admin switches a project off; it is then not synced", async () => {
    expect(await errorOf(call(AG, "select public.survey_set_enabled('berbera', false)"))).toMatch(/not allowed/);
    expect(await errorOf(call(FIN, "select public.survey_set_enabled('berbera', false)"))).toMatch(/not allowed/);
    await call(SA, "select public.survey_set_enabled('berbera', false)");
    expect(await one("select count(*)::int as n from public.activity_log where action = 'survey.sync_disabled'")).toEqual({ n: 1 });
    expect(await sync("berbera", "manual", SA)).toEqual({ status: "skipped", reason: "disabled" });
    await ageChecks();
    const due = (await as(db, "service_role", null, () => db.query<{ project_key: string }>("select project_key from public.survey_sync_due(5)"))).rows.map((r) => r.project_key);
    expect(due).not.toContain("berbera");
    await call(SA, "select public.survey_set_enabled('berbera', true)");
  });
});

describe("access (Super Admin only, D-51)", () => {
  it("Sync now needs surveys.sync; a person cannot start a run as somebody else", async () => {
    expect(await sync("hargeisa_sme", "manual", AG)).toEqual({ status: "skipped", reason: "denied" });
    expect(await sync("hargeisa_sme", "manual", null)).toEqual({ status: "skipped", reason: "denied" });
    expect((await call<{ ok: boolean }>(SA, "select public.survey_may_sync() as ok")).rows[0].ok).toBe(true);
    expect((await call<{ ok: boolean }>(AG, "select public.survey_may_sync() as ok")).rows[0].ok).toBe(false);
  });

  it("nobody but the server writes survey data — not even Super Admin, and never through the tables", async () => {
    for (const user of [SA, AG, null]) {
      expect(await errorOf(call(user, "select * from public.survey_sync_begin('hargeisa', 'auto', null)")), String(user)).toMatch(/permission denied/);
      expect(await errorOf(call(user, "select public.survey_sync_store(gen_random_uuid(), '[]'::jsonb)")), String(user)).toMatch(/permission denied/);
      expect(await errorOf(call(user, "select * from public.survey_sync_due(5)")), String(user)).toMatch(/permission denied/);
      expect(await errorOf(call(user, "update public.survey_submissions set is_test = true")), String(user)).toMatch(/permission denied/);
      expect(await errorOf(call(user, "insert into public.survey_projects (key, name, asset_uid) values ('x', 'X', 'aXXXXXXXXXXXX')")), String(user)).toMatch(/permission denied/);
      expect(await errorOf(call(user, "select * from app.survey_sync_state")), String(user)).toMatch(/permission denied/);
    }
  });

  it("only Super Admin sees projects, history, errors and submissions", async () => {
    const seen = async (user: string | null, table: string) => (await call<{ n: number }>(user, `select count(*)::int as n from public.${table}`)).rows[0].n;
    for (const table of ["survey_projects", "survey_sync_runs", "survey_submissions", "survey_form_versions"]) {
      expect(await seen(SA, table), table).toBeGreaterThan(0);
      expect(await seen(AG, table), table).toBe(0);
      expect(await seen(FIN, table), table).toBe(0);
      expect(await errorOf(call(null, `select count(*) from public.${table}`)), table).toMatch(/permission denied/);
    }
    expect(await errorOf(call(AG, "select * from public.survey_overview()"))).toMatch(/not allowed/);
    expect(await errorOf(call(FIN, "select * from public.survey_overview()"))).toMatch(/not allowed/);
    expect((await call(SA, "select * from public.survey_overview()")).rows.length).toBe(5);
  });

  it("survey data never touches customers or sales", async () => {
    expect(await one("select (select count(*) from public.customers)::int as c, (select count(*) from public.sales)::int as s")).toEqual({ c: 0, s: 0 });
  });

  it("every survey table keeps a before/after history", async () => {
    const triggers = (await db.query<{ t: string }>(
      "select c.relname as t from pg_trigger g join pg_class c on c.oid = g.tgrelid where g.tgname = 'zz_change_log' and c.relname like 'survey_%' order by 1")).rows.map((r) => r.t);
    expect(triggers).toEqual(["survey_form_versions", "survey_projects", "survey_submissions", "survey_sync_errors", "survey_sync_runs", "survey_verifications"]);
  });
});

describe("Phase 18c — CRM verification never affects the sync (D-54, owner's mandatory rule)", () => {
  const BERBERA = "amoEcjapncRnusM2H6uh7o";
  const FU = "e0000000-0000-4000-8000-000000000004"; // Follow-up Team

  it("new, edited and deleted submissions still come in; the four verification values are never touched", async () => {
    await createUser(db, { id: FU, otpVerified: true });
    await db.query("insert into public.user_roles (user_id, role_key) values ($1, 'follow_up')", [FU]);
    const branch = (await one<{ id: string }>(
      "insert into public.branches (city_id, name) select id, 'Berbera Test Branch' from public.cities where name = 'Berbera' returning id")).id;

    kobo.assets.set(BERBERA, { name: "Berbera test", version: "vCurrent01", versions: new Map([["vCurrent01", form("current")]]), subs: new Map() });
    kobo.add(BERBERA, 3);
    expect(await sync("berbera", "manual", SA)).toMatchObject({ status: "ok", inserted: 3 });

    const id = (await one<{ id: string }>("select id from public.survey_submissions where project_key = 'berbera' and kobo_id = 1")).id;
    for (const [field, value] of [["crm_status", "verified_expired"], ["index_number", "12345678"], ["branch", branch]]) {
      await call(FU, "select public.survey_verify($1, $2, $3)", [id, field, value]);
    }
    const before = await one("select * from public.survey_verifications where submission_id = $1", [id]);

    // Kobo: submission 1 edited, 3 deleted, 4 new.
    const subs = kobo.assets.get(BERBERA)!.subs;
    Object.assign(subs.get(1)!, { "meta/instanceID": "uuid:i-1-1", Spend: 999 });
    subs.delete(3);
    kobo.add(BERBERA, 1, 4);
    expect(await sync("berbera", "manual", SA)).toMatchObject({ status: "ok", inserted: 1, updated: 1 });

    expect(await one("select (data ->> 'Spend')::int as spend, edits from public.survey_submissions where id = $1", [id])).toEqual({ spend: 999, edits: 1 });
    expect(await one("select deleted_in_kobo from public.survey_submissions where project_key = 'berbera' and kobo_id = 3")).toEqual({ deleted_in_kobo: true });
    expect(await stored("berbera")).toBe(4);
    expect(await one("select * from public.survey_verifications where submission_id = $1", [id])).toEqual(before);

    // A full reload also leaves them alone.
    expect(await sync("berbera", "backfill", SA)).toMatchObject({ status: "ok" });
    expect(await one("select * from public.survey_verifications where submission_id = $1", [id])).toEqual(before);
  });
});
