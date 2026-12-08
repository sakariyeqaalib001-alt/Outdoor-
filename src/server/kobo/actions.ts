"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { t } from "@/lib/i18n";
import { SURVEY_PROJECT_KEYS } from "@/lib/kobo";
import { usesCompetitor, validVerifyValue, VERIFY_FIELDS } from "@/lib/kobo-verify";
import { getSurveyModel } from "@/server/kobo/dashboard";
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

export type VerifyResult = { ok?: true; error?: string; warning?: string };

/**
 * Record one CRM verification value on a submission (Phase 18c, D-54; surveys.verify — checked by public.survey_verify).
 * Former SOGASHO Customer History only for customers using a competitor. Never touches the Kobo answers or the sync.
 */
export async function saveVerification(project: string, id: string, field: string, value: string): Promise<VerifyResult> {
  const key = z.enum(SURVEY_PROJECT_KEYS).safeParse(project);
  const f = z.enum(VERIFY_FIELDS).safeParse(field);
  const v = typeof value === "string" ? value.trim() : "";
  if (!key.success || !f.success || !z.string().uuid().safeParse(id).success || !validVerifyValue(f.data, v)) {
    return { error: t(f.success && f.data === "index_number" ? "surveys.verify.indexInvalid" : "surveys.errors.invalid") };
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: t("auth.notConfigured") };
  if (f.data === "former_history" && v !== "") {
    const { data: sub } = await supabase.from("survey_submissions").select("data").eq("project_key", key.data).eq("id", id).maybeSingle();
    const model = await getSurveyModel(key.data);
    if (!sub || !usesCompetitor(model, (sub as { data: Record<string, unknown> }).data)) return { error: t("surveys.verify.formerOnlyCompetitor") };
  }
  const { data, error } = await supabase.rpc("survey_verify", { p_submission: id, p_field: f.data, p_value: v });
  if (error) {
    const m = error.message;
    return { error: t(m.includes("not allowed") ? "surveys.errors.denied" : m.includes("VERIFY_INDEX") ? "surveys.verify.indexInvalid"
      : m.includes("VERIFY_BRANCH") ? "surveys.verify.branchInvalid" : "surveys.errors.failed") };
  }
  revalidatePath(`/surveys/${key.data}/submissions`);
  const r = data as { other_submissions?: number; customer?: boolean } | null;
  const warnings = [
    r?.other_submissions ? t("surveys.verify.indexUsed", { n: r.other_submissions }) : null,
    r?.customer ? t("surveys.verify.indexCustomer") : null,
  ].filter(Boolean);
  return { ok: true, warning: warnings.length ? warnings.join(" ") : undefined };
}
