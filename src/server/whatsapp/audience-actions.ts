"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { t, type MessageKey } from "@/lib/i18n";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { whatsappErrorKey } from "@/lib/whatsapp";
import { AUDIENCE_GROUPS, type AudienceFilters, type AudienceGroup, type AudiencePreview } from "@/lib/whatsapp-audiences";
import { databaseFilters, getSurveyChoices, previewAudience, type SurveyChoices } from "./audiences";

/**
 * WhatsApp audiences (W3, D-60, T-65): the live count, saving and switching off. Each runs AS the signed-in user
 * through database functions that check whatsapp.audiences.
 */
const group = z.enum(AUDIENCE_GROUPS);
const fail = (message: string | undefined) => ({ error: t(whatsappErrorKey(message) as MessageKey) });

export async function countAudience(g: AudienceGroup, filters: AudienceFilters): Promise<{ preview?: AudiencePreview; error?: string }> {
  if (!group.safeParse(g).success) return { error: t("whatsapp.audiences.errors.group") };
  try {
    return { preview: await previewAudience(g, filters) };
  } catch (e) {
    return fail((e as Error).message);
  }
}

export async function surveyChoices(project: string): Promise<SurveyChoices | null> {
  if (!/^[a-z][a-z_]*$/.test(project)) return null;
  try {
    return await getSurveyChoices(project);
  } catch {
    return null;
  }
}

export async function saveAudience(id: string | null, name: string, g: AudienceGroup, filters: AudienceFilters): Promise<{ ok?: true; id?: string; error?: string }> {
  if (!group.safeParse(g).success || (id !== null && !z.string().uuid().safeParse(id).success)) return { error: t("whatsapp.audiences.errors.group") };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: t("auth.notConfigured") };
  let p: Record<string, unknown>;
  try {
    p = await databaseFilters(g, filters);
  } catch (e) {
    return fail((e as Error).message);
  }
  const { data, error } = await supabase.rpc("whatsapp_audience_save", { p_id: id, p_name: name.trim(), p_audience: g, p_filters: p });
  if (error) return fail(error.message);
  revalidatePath("/whatsapp/audiences");
  return { ok: true, id: data as string };
}

export async function setAudienceActive(id: string, active: boolean): Promise<{ ok?: true; error?: string }> {
  if (!z.string().uuid().safeParse(id).success) return { error: t("whatsapp.errors.notFound") };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: t("auth.notConfigured") };
  const { error } = await supabase.rpc("whatsapp_audience_set_active", { p_id: id, p_active: active });
  if (error) return fail(error.message);
  revalidatePath("/whatsapp/audiences");
  return { ok: true };
}
