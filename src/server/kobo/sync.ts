import { syncErrorCode, type SyncErrorCode } from "@/lib/kobo";
import { KoboError, type KoboClient } from "./client";

/**
 * One sync run for one survey project (Phase 18a, D-51, T-35). Kept free of Next.js and Supabase imports so the
 * database tests can run it against PGlite with a stand-in Kobo.
 *
 *  1. survey_sync_begin — refuses a second run for the same project (no overlapping jobs) or a switched-off project.
 *  2. Read the project and keep its deployed form version.
 *  3. List every submission's id, instanceID and validation status, page by page (light list).
 *  4. survey_sync_compare — the database returns the ids that are new or edited, and marks the ones gone from a
 *     complete list as deleted in Kobo.
 *  5. Fetch those in batches and survey_sync_store them (no duplicates: one row per project and Kobo id).
 *  6. Keep any older form version a submission was made with.
 *  7. survey_sync_finish — success, or the error code (and HTTP status) for the Integration page.
 *
 * Each project runs on its own: a failure here never touches another project.
 */
export type Rpc = (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;

export type Trigger = "auto" | "manual" | "backfill";

export type SyncResult =
  | { status: "ok"; listed: number; fetched: number; inserted: number; updated: number; errors: number }
  | { status: "failed"; code: SyncErrorCode; http: number | null }
  | { status: "skipped"; reason: "running" | "disabled" | "unknown" | "denied" };

const LIST_PAGE = 1000;
const FETCH_BATCH = 100;
const MAX_PAGES = 500;
const LIGHT_FIELDS = JSON.stringify(["_id", "meta/instanceID", "_validation_status"]);
const BY_ID = JSON.stringify({ _id: 1 });

class DatabaseError extends Error {}

async function call<T>(rpc: Rpc, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await rpc(fn, args);
  if (error) throw new DatabaseError(error.message);
  return data as T;
}

export async function syncProject(opts: {
  rpc: Rpc;
  kobo: KoboClient;
  project: string;
  trigger: Trigger;
  userId?: string | null;
  /** Pause between Kobo requests, to stay gentle with the API. */
  pause?: () => Promise<void>;
}): Promise<SyncResult> {
  const { rpc, kobo, project, trigger } = opts;
  const pause = opts.pause ?? (() => new Promise<void>((r) => setTimeout(r, 250)));

  const begun = await rpc("survey_sync_begin", { p_project: project, p_trigger: trigger, p_user: opts.userId ?? null });
  if (begun.error) {
    const m = begun.error.message;
    if (m.includes("SYNC_RUNNING")) return { status: "skipped", reason: "running" };
    if (m.includes("SYNC_DISABLED")) return { status: "skipped", reason: "disabled" };
    if (m.includes("SYNC_UNKNOWN_PROJECT")) return { status: "skipped", reason: "unknown" };
    if (m.includes("not allowed")) return { status: "skipped", reason: "denied" };
    throw new DatabaseError(m);
  }
  const row = (Array.isArray(begun.data) ? begun.data[0] : begun.data) as { run_id: string; asset_uid: string } | undefined;
  if (!row?.run_id) throw new DatabaseError("survey_sync_begin returned nothing");
  const run = row.run_id;
  const uid = row.asset_uid;

  try {
    // 2. The project and its deployed form design.
    const asset = await kobo.asset(uid);
    await call(rpc, "survey_sync_form", {
      p_run: run, p_version: asset.version, p_content: asset.content, p_deployed_at: asset.deployedAt, p_kobo_name: asset.name,
    });

    // 3. Light list of every submission.
    const list: { id: number; iid: string | null; vs: string | null }[] = [];
    let complete = false;
    for (let pageNo = 0; pageNo < MAX_PAGES; pageNo++) {
      await pause();
      const page = await kobo.data(uid, { fields: LIGHT_FIELDS, sort: BY_ID, limit: String(LIST_PAGE), start: String(pageNo * LIST_PAGE) });
      for (const r of page.results) {
        const id = Number(r._id);
        if (!Number.isSafeInteger(id) || id <= 0) continue;
        const vs = r._validation_status as { uid?: unknown } | null | undefined;
        list.push({ id, iid: typeof r["meta/instanceID"] === "string" ? (r["meta/instanceID"] as string) : null, vs: typeof vs?.uid === "string" ? vs.uid : null });
      }
      if (!page.next || page.results.length === 0) {
        complete = true;
        break;
      }
    }

    // 4. What is new or edited (and what was deleted in Kobo).
    const ids = (await call<(number | string)[] | null>(rpc, "survey_sync_compare", { p_run: run, p_list: list, p_complete: complete })) ?? [];

    // 5. Fetch and store, batch by batch: stored batches stay even if a later one fails.
    const versions = new Set<string>();
    let fetched = 0, inserted = 0, updated = 0, errors = 0;
    for (let i = 0; i < ids.length; i += FETCH_BATCH) {
      const batch = ids.slice(i, i + FETCH_BATCH).map(Number);
      await pause();
      const page = await kobo.data(uid, { query: JSON.stringify({ _id: { $in: batch } }), sort: BY_ID, limit: String(FETCH_BATCH) });
      for (const r of page.results) if (typeof r.__version__ === "string") versions.add(r.__version__);
      const stored = await call<{ inserted: number; updated: number; errors: number }>(rpc, "survey_sync_store", { p_run: run, p_rows: page.results });
      fetched += page.results.length;
      inserted += stored?.inserted ?? 0;
      updated += stored?.updated ?? 0;
      errors += stored?.errors ?? 0;
    }

    // 6. Older form versions the submissions were made with.
    if (versions.size) {
      const known = new Set((await call<string[] | null>(rpc, "survey_sync_versions", { p_run: run })) ?? []);
      for (const v of versions) {
        if (known.has(v) || !/^[A-Za-z0-9_-]{4,64}$/.test(v)) continue;
        await pause();
        const old = await kobo.version(uid, v);
        if (old) await call(rpc, "survey_sync_form", { p_run: run, p_version: v, p_content: old.content, p_deployed_at: old.deployedAt });
      }
    }

    await call(rpc, "survey_sync_finish", { p_run: run, p_ok: true });
    return { status: "ok", listed: list.length, fetched, inserted, updated, errors };
  } catch (e) {
    const code: SyncErrorCode = e instanceof KoboError ? e.code : e instanceof DatabaseError ? "DATABASE" : syncErrorCode(null);
    const http = e instanceof KoboError ? e.http : null;
    await rpc("survey_sync_finish", { p_run: run, p_ok: false, p_error_code: code, p_http: http }).catch(() => undefined);
    return { status: "failed", code, http };
  }
}
