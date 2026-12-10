import "server-only";
import { kpiPaths, pairsFrom, surveyKpis, type SurveyKpis } from "@/lib/kobo-kpis";
import { buildModel, type SurveyModel } from "@/lib/kobo-model";
import type { Verification } from "@/lib/kobo-verify";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Survey dashboards and lists (Phase 18b). Everything runs as the signed-in user; the database functions check
 * surveys.read (counts) and surveys.submissions (answers) — Super Admin only at release (D-51).
 */
async function client() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured");
  return supabase;
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T[]> {
  const { data, error } = await (await client()).rpc(fn, args);
  if (error) throw new Error(error.message);
  return (data ?? []) as T[];
}

/** The survey's question model from every kept form version (newest deployed first). */
export async function getSurveyModel(project: string): Promise<SurveyModel> {
  const { data, error } = await (await client())
    .from("survey_form_versions").select("version_uid, content, deployed_at, fetched_at").eq("project_key", project)
    .order("deployed_at", { ascending: false, nullsFirst: false }).order("fetched_at", { ascending: false });
  if (error) throw new Error(error.message);
  return buildModel((data ?? []) as { version_uid: string; content: unknown }[]);
}

export type Totals = { project_key: string; total: number; today: number; week: number; month: number; first_at: string | null; last_at: string | null };

export async function getTotals(from: string | null, to: string | null): Promise<Totals[]> {
  const rows = await rpc<Totals>("survey_totals", { p_from: from, p_to: to });
  return rows.map((r) => ({ ...r, total: Number(r.total), today: Number(r.today), week: Number(r.week), month: Number(r.month) }));
}

export type TrendRow = { project_key: string; bucket: string; n: number };

export async function getTrend(project: string | null, from: string | null, to: string | null, grain: string): Promise<TrendRow[]> {
  const rows = await rpc<TrendRow>("survey_trend", { p_project: project, p_from: from, p_to: to, p_grain: grain });
  return rows.map((r) => ({ ...r, bucket: String(r.bucket).slice(0, 10), n: Number(r.n) }));
}

/** Answer counts per path: path → (choice name → count). */
export async function getCounts(project: string, from: string | null, to: string | null, paths: string[]): Promise<Map<string, Map<string, number>>> {
  const out = new Map<string, Map<string, number>>();
  if (paths.length === 0) return out;
  for (const r of await rpc<{ path: string; value: string; n: number }>("survey_counts", { p_project: project, p_from: from, p_to: to, p_paths: paths })) {
    const m = out.get(r.path) ?? new Map<string, number>();
    m.set(r.value, (m.get(r.value) ?? 0) + Number(r.n));
    out.set(r.path, m);
  }
  return out;
}

/** Counts for a role, adding up every path it has had (choice name → count). */
export function roleCounts(counts: Map<string, Map<string, number>>, paths: string[] | undefined): Map<string, number> {
  const m = new Map<string, number>();
  for (const p of paths ?? []) for (const [v, n] of counts.get(p) ?? []) m.set(v, (m.get(v) ?? 0) + n);
  return m;
}

export type Quality = { bad_phone: number; dup_phone: number; no_gps: number; old_version: number; tests: number; deleted: number };

export async function getQuality(project: string, phonePath: string | null, gps: boolean, latest: string | null): Promise<Quality> {
  const [r] = await rpc<Quality>("survey_quality", { p_project: project, p_phone_path: phonePath, p_gps: gps, p_latest_version: latest });
  const n = (v: unknown) => Number(v ?? 0);
  return { bad_phone: n(r?.bad_phone), dup_phone: n(r?.dup_phone), no_gps: n(r?.no_gps), old_version: n(r?.old_version), tests: n(r?.tests), deleted: n(r?.deleted) };
}

export type SubmissionRow = {
  id: string; kobo_id: number; submitted_at: string | null; form_version: string | null; data: Record<string, unknown>; edits: number;
  deleted_in_kobo: boolean; is_test: boolean; test_marked_at: string | null;
};

export async function listSubmissions(project: string, p: Record<string, unknown>): Promise<{ rows: SubmissionRow[]; total: number }> {
  const rows = await rpc<SubmissionRow & { total: number }>("survey_list", { p_project: project, p });
  const total = Number(rows[0]?.total ?? 0);
  return { rows: rows.map((r) => { const { total: _ignored, ...rest } = r; void _ignored; return { ...rest, kobo_id: Number(rest.kobo_id) }; }), total };
}

/**
 * Every matching submission, read page by page (the API answers at most 1,000 rows at a time), up to `cap`.
 * `p` is a survey_list filter (listParams); its limit and offset are replaced.
 */
export async function listAllSubmissions(project: string, p: Record<string, unknown>, cap: number): Promise<SubmissionRow[]> {
  const PAGE = 1000;
  const all: SubmissionRow[] = [];
  for (let offset = 0; offset < cap; offset += PAGE) {
    const { rows } = await listSubmissions(project, { ...p, limit: Math.min(PAGE, cap - offset), offset });
    all.push(...rows);
    if (rows.length < Math.min(PAGE, cap - offset)) break;
  }
  return all;
}

export async function getPoints(project: string, from: string | null, to: string | null): Promise<{ id: string; lat: number; lng: number }[]> {
  return (await rpc<{ id: string; lat: number; lng: number }>("survey_points", { p_project: project, p_from: from, p_to: to }))
    .map((r) => ({ id: r.id, lat: Number(r.lat), lng: Number(r.lng) }));
}

export type SubmissionDetail = SubmissionRow & { project_key: string; first_synced_at: string; last_changed_at: string; marked_by: string | null };

export async function getSubmission(project: string, id: string): Promise<SubmissionDetail | null> {
  const { data, error } = await (await client())
    .from("survey_submissions")
    .select("id, project_key, kobo_id, submitted_at, form_version, data, edits, deleted_in_kobo, is_test, test_marked_at, first_synced_at, last_changed_at, marker:user_profiles!survey_submissions_test_marked_by_fkey(full_name)")
    .eq("project_key", project).eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const { marker, ...r } = data as unknown as SubmissionDetail & { marker: { full_name: string } | null };
  return { ...r, kobo_id: Number(r.kobo_id), marked_by: marker?.full_name ?? null };
}

/** The KPI cards of one survey (ISP market share, SOGASHO status and service; D-53). Counts only (surveys.read). */
export async function getKpis(project: string, model: SurveyModel, from: string | null, to: string | null, submissions: number): Promise<SurveyKpis> {
  const paths = kpiPaths(model);
  const pairs = async (b: string[]) =>
    paths.provider.length === 0 && b.length === 0
      ? new Map()
      : pairsFrom(await rpc<{ a: string; b: string; n: number }>("survey_pairs", { p_project: project, p_from: from, p_to: to, p_a: paths.provider, p_b: b }));
  const [alternative, status, service] = await Promise.all([
    pairs(paths.alternative),
    paths.status.length && paths.provider.length ? pairs(paths.status) : Promise.resolve(new Map()),
    paths.service.length && paths.provider.length ? pairs(paths.service) : Promise.resolve(new Map()),
  ]);
  return surveyKpis(model, submissions, { alternative, status, service });
}

/** The four CRM verification values of the listed submissions (Phase 18c, D-54), by submission id. */
export async function getVerifications(project: string, ids: string[]): Promise<Map<string, Verification>> {
  if (ids.length === 0) return new Map();
  const rows = await rpc<Verification>("survey_verification_list", { p_project: project, p_ids: ids });
  return new Map(rows.map((r) => [r.submission_id, r]));
}

/** The verification values of any number of submissions, read 1,000 at a time. */
export async function getAllVerifications(project: string, ids: string[]): Promise<Map<string, Verification>> {
  const all = new Map<string, Verification>();
  for (let i = 0; i < ids.length; i += 1000) {
    for (const [id, v] of await getVerifications(project, ids.slice(i, i + 1000))) all.set(id, v);
  }
  return all;
}

/** Registered, active branches of the survey's city (Assigned Branch choices). */
export async function getSurveyBranches(project: string): Promise<{ id: string; name: string }[]> {
  return rpc<{ id: string; name: string }>("survey_branches", { p_project: project });
}
