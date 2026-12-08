import "server-only";
import { SYNC_EVERY_MINUTES } from "@/lib/kobo";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createKoboClient, KoboError } from "./client";
import { syncProject, type Rpc, type SyncResult, type Trigger } from "./sync";

/**
 * Runs survey syncs on the server (Phase 18a, T-35). The secret key is used only to call the survey_sync_* database
 * functions (service_role); "Sync now" checks the person's permission first (src/app/api/surveys/sync/route.ts) and the
 * database checks it again. The Kobo token comes from KOBO_API_TOKEN and is never logged or returned.
 */
export function koboConfigured(): boolean {
  return Boolean(process.env.KOBO_API_TOKEN) && Boolean(process.env.SUPABASE_SECRET_KEY);
}

function deps(): { rpc: Rpc; baseUrl: string; token: string } | null {
  const admin = createSupabaseAdminClient();
  const token = process.env.KOBO_API_TOKEN ?? "";
  if (!admin || !token) return null;
  const rpc: Rpc = async (fn, args) => {
    const { data, error } = await admin.rpc(fn, args);
    return { data, error: error ? { message: error.message } : null };
  };
  return { rpc, token, baseUrl: process.env.KOBO_SERVER_URL || "https://kf.kobotoolbox.org" };
}

export async function runSurveySync(project: string, trigger: Trigger, userId: string | null = null): Promise<SyncResult> {
  const d = deps();
  if (!d) return { status: "failed", code: "KOBO_NOT_CONFIGURED", http: null };
  try {
    const kobo = createKoboClient({ baseUrl: d.baseUrl, token: d.token });
    return await syncProject({ rpc: d.rpc, kobo, project, trigger, userId });
  } catch (e) {
    const code = e instanceof KoboError ? e.code : "DATABASE";
    console.error(`[kobo] ${project}: sync could not start (${code})`);
    return { status: "failed", code, http: null };
  }
}

let busy = false;

/** One automatic round: every switched-on project that is due, one after the other. */
export async function runDueSurveySyncs(): Promise<{ project: string; result: SyncResult }[]> {
  const d = deps();
  if (!d || busy) return [];
  busy = true;
  try {
    const { data, error } = await d.rpc("survey_sync_due", { p_minutes: SYNC_EVERY_MINUTES });
    if (error) {
      console.error("[kobo] could not read which surveys are due");
      return [];
    }
    const out: { project: string; result: SyncResult }[] = [];
    for (const row of (data ?? []) as { project_key: string }[]) {
      const result = await runSurveySync(row.project_key, "auto");
      if (result.status === "failed") console.error(`[kobo] ${row.project_key}: sync failed (${result.code}${result.http ? ` ${result.http}` : ""})`);
      out.push({ project: row.project_key, result });
    }
    return out;
  } finally {
    busy = false;
  }
}
