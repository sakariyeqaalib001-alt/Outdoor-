import "server-only";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Survey projects (Phase 18a). Reads run as the signed-in user: survey_overview checks surveys.read; history and
 * errors are visible through RLS with surveys.history; form designs with surveys.read (Super Admin only, D-51).
 */
async function client() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured");
  return supabase;
}

export type SurveyCard = {
  key: string; name: string; asset_uid: string; city: string | null; enabled: boolean; kobo_name: string | null; sort_order: number;
  syncing: boolean; sync_started_at: string | null; last_attempt_at: string | null; last_success_at: string | null;
  last_status: "never" | "ok" | "failed"; last_error: string | null; last_http: number | null; failing_since: string | null; failed_tries: number;
  submissions: number; deleted: number; tests: number; latest_submission_at: string | null; form_versions: number; record_errors: number;
};

export async function getSurveyOverview(): Promise<SurveyCard[]> {
  const { data, error } = await (await client()).rpc("survey_overview");
  if (error) throw new Error(error.message);
  return ((data ?? []) as SurveyCard[]).map((r) => ({ ...r, submissions: Number(r.submissions), deleted: Number(r.deleted), tests: Number(r.tests),
    form_versions: Number(r.form_versions), record_errors: Number(r.record_errors) }));
}

export type SyncRun = {
  id: string; project_key: string; trigger: "auto" | "manual" | "backfill"; started_at: string; finished_at: string; status: "ok" | "failed" | "stopped";
  listed: number; fetched: number; inserted: number; updated: number; deleted: number; restored: number; record_errors: number;
  error_code: string | null; http_status: number | null; failed_tries: number; by: string | null;
};

export async function getSyncRuns(project: string | null, limit = 50): Promise<SyncRun[]> {
  let q = (await client())
    .from("survey_sync_runs")
    .select("id, project_key, trigger, started_at, finished_at, status, listed, fetched, inserted, updated, deleted, restored, record_errors, error_code, http_status, failed_tries, person:user_profiles!survey_sync_runs_requested_by_fkey(full_name)");
  if (project) q = q.eq("project_key", project);
  const { data, error } = await q.order("finished_at", { ascending: false }).limit(limit);
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as (Omit<SyncRun, "by"> & { person: { full_name: string } | null })[]).map(({ person, ...r }) => ({ ...r, by: person?.full_name ?? null }));
}

export type RecordError = { id: string; kobo_id: number | null; error_code: string; created_at: string };

export async function getRecordErrors(project: string): Promise<RecordError[]> {
  const { data, error } = await (await client())
    .from("survey_sync_errors").select("id, kobo_id, error_code, created_at").eq("project_key", project).order("created_at", { ascending: false }).limit(100);
  if (error) throw new Error(error.message);
  return (data ?? []) as RecordError[];
}

export type FormVersion = { version_uid: string; deployed_at: string | null; fetched_at: string };

export async function getFormVersions(project: string): Promise<FormVersion[]> {
  const { data, error } = await (await client())
    .from("survey_form_versions").select("version_uid, deployed_at, fetched_at").eq("project_key", project)
    .order("deployed_at", { ascending: false, nullsFirst: false }).order("fetched_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as FormVersion[];
}

export async function getFormContent(project: string, version: string): Promise<unknown> {
  const { data, error } = await (await client())
    .from("survey_form_versions").select("content").eq("project_key", project).eq("version_uid", version).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as { content: unknown } | null)?.content ?? null;
}

/** How many stored submissions were made with each form version. Needs surveys.submissions (else empty). */
export async function getVersionCounts(project: string): Promise<Map<string, number>> {
  const { data } = await (await client()).from("survey_submissions").select("form_version").eq("project_key", project).eq("deleted_in_kobo", false).limit(100_000);
  const m = new Map<string, number>();
  for (const r of (data ?? []) as { form_version: string | null }[]) if (r.form_version) m.set(r.form_version, (m.get(r.form_version) ?? 0) + 1);
  return m;
}
