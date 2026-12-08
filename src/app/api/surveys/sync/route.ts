import { revalidatePath } from "next/cache";
import { z } from "zod";
import { t } from "@/lib/i18n";
import { SURVEY_PROJECT_KEYS } from "@/lib/kobo";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSessionId } from "@/server/auth/session";
import { runSurveySync } from "@/server/kobo/run";

/**
 * "Sync now" and "Reload all submissions" (Phase 18a, D-51). The signed-in person must hold surveys.sync — checked
 * here as that person (RLS function) and again by the database when the run starts. Runs while the request waits.
 */
const fields = z.object({ project: z.enum(SURVEY_PROJECT_KEYS), full: z.boolean().optional() });

export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return Response.json({ error: t("auth.notConfigured") }, { status: 503 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: t("surveys.errors.invalid") }, { status: 400 });
  }
  const parsed = fields.safeParse(body);
  if (!parsed.success) return Response.json({ error: t("surveys.errors.invalid") }, { status: 400 });
  const [{ data: allowed }, ids] = await Promise.all([supabase.rpc("survey_may_sync"), getSessionId(supabase)]);
  if (allowed !== true || !ids) return Response.json({ error: t("surveys.errors.denied") }, { status: 403 });

  const result = await runSurveySync(parsed.data.project, parsed.data.full ? "backfill" : "manual", ids.userId);
  revalidatePath("/surveys", "layout");
  if (result.status === "ok") {
    return Response.json({ ok: true, message: t("surveys.syncDone", { inserted: result.inserted, updated: result.updated }) });
  }
  if (result.status === "skipped") return Response.json({ error: t(`surveys.skipped.${result.reason}`) }, { status: 409 });
  return Response.json({ error: t(`surveys.errorCodes.${result.code}`) }, { status: 502 });
}
