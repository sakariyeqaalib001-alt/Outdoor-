"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { t } from "@/lib/i18n";
import { SURVEY_PROJECT_KEYS } from "@/lib/kobo";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Switch a survey's sync on or off (integrations.manage — checked by public.survey_set_enabled). Its data stays. */
export async function setSurveyEnabled(project: string, enabled: boolean): Promise<{ ok?: true; error?: string; message?: string }> {
  const key = z.enum(SURVEY_PROJECT_KEYS).safeParse(project);
  if (!key.success || typeof enabled !== "boolean") return { error: t("surveys.errors.invalid") };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: t("auth.notConfigured") };
  const { error } = await supabase.rpc("survey_set_enabled", { p_project: key.data, p_enabled: enabled });
  if (error) return { error: t(error.message.includes("not allowed") ? "surveys.errors.denied" : "surveys.errors.failed") };
  revalidatePath("/surveys", "layout");
  return { ok: true, message: t(enabled ? "surveys.switchedOn" : "surveys.switchedOff") };
}

/** Mark a submission as a test entry, or remove the mark (surveys.quality — checked by public.survey_mark_test). */
export async function markSurveyTest(project: string, id: string, test: boolean): Promise<{ ok?: true; error?: string; message?: string }> {
  const key = z.enum(SURVEY_PROJECT_KEYS).safeParse(project);
  if (!key.success || !z.string().uuid().safeParse(id).success || typeof test !== "boolean") return { error: t("surveys.errors.invalid") };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: t("auth.notConfigured") };
  const { error } = await supabase.rpc("survey_mark_test", { p_submission: id, p_test: test });
  if (error) return { error: t(error.message.includes("not allowed") ? "surveys.errors.denied" : "surveys.errors.failed") };
  revalidatePath("/surveys", "layout");
  return { ok: true, message: t(test ? "surveys.detail.markedTest" : "surveys.detail.unmarkedTest") };
}
