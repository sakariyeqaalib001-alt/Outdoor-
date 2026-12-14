import "server-only";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { Audience, TemplateStatus } from "@/lib/whatsapp-templates";

/** WhatsApp templates (W2, D-60): reads. Row Level Security limits them to Marketing Manager and Super Admin. */
async function client() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured");
  return supabase;
}

export type TemplateRow = {
  id: string; name: string; audience: Audience; city_id: string | null; survey_project: string | null; language: "en" | "ar";
  category: "marketing" | "utility"; header: string | null; body: string; footer: string | null; status: TemplateStatus;
  meta_name: string | null; meta_template_id: string | null; meta_category: string | null; rejected_reason: string | null;
  is_active: boolean; version: number; copied_from: string | null; submitted_at: string | null; status_checked_at: string | null;
  created_at: string; updated_at: string; city: string | null; survey: string | null; created_by_name: string | null;
};

const SELECT = "*, cities(name), user_profiles!whatsapp_templates_created_by_fkey(full_name)";
type Raw = Omit<TemplateRow, "city" | "survey" | "created_by_name"> & { cities: { name: string } | null; user_profiles: { full_name: string } | null };
const shape = (r: Raw, surveys: Map<string, string>): TemplateRow => {
  const { cities, user_profiles, ...rest } = r;
  return { ...rest, city: cities?.name ?? null, survey: r.survey_project ? surveys.get(r.survey_project) ?? r.survey_project : null, created_by_name: user_profiles?.full_name ?? null };
};

/** Survey names through public.whatsapp_template_surveys (the Kobo tables are not opened to Marketing). */
async function surveyNames(): Promise<{ key: string; name: string }[]> {
  const { data } = await (await client()).rpc("whatsapp_template_surveys");
  return (data ?? []) as { key: string; name: string }[];
}
const surveyMap = (list: { key: string; name: string }[]) => new Map(list.map((s) => [s.key, s.name]));

export async function listTemplates(f: { audience?: string; status?: string; q?: string }): Promise<TemplateRow[]> {
  let query = (await client()).from("whatsapp_templates").select(SELECT).order("updated_at", { ascending: false }).limit(300);
  if (f.audience) query = query.eq("audience", f.audience);
  if (f.status) query = query.eq("status", f.status);
  if (f.q) query = query.ilike("name", `%${f.q.replace(/[%_]/g, "")}%`);
  const [{ data, error }, surveys] = await Promise.all([query, surveyNames()]);
  if (error) throw new Error(error.message);
  const names = surveyMap(surveys);
  return ((data ?? []) as unknown as Raw[]).map((r) => shape(r, names));
}

export type TemplateEvent = { id: string; action: string; details: Record<string, unknown>; occurred_at: string; actor: string | null };

export async function getTemplate(id: string): Promise<{ template: TemplateRow; events: TemplateEvent[] } | null> {
  const supabase = await client();
  const [t, e, surveys] = await Promise.all([
    supabase.from("whatsapp_templates").select(SELECT).eq("id", id).maybeSingle(),
    supabase.from("whatsapp_template_events").select("id, action, details, occurred_at, user_profiles(full_name)").eq("template_id", id).order("occurred_at", { ascending: false }),
    surveyNames(),
  ]);
  if (!t.data) return null;
  return {
    template: shape(t.data as unknown as Raw, surveyMap(surveys)),
    events: ((e.data ?? []) as unknown as (Omit<TemplateEvent, "actor"> & { user_profiles: { full_name: string } | null })[]).map((r) => ({
      ...r, actor: r.user_profiles?.full_name ?? null,
    })),
  };
}

export type TemplateFormOptions = { cities: { id: string; name: string }[]; surveys: { key: string; name: string }[] };

export async function getTemplateFormOptions(): Promise<TemplateFormOptions> {
  const supabase = await client();
  const [cities, surveys] = await Promise.all([supabase.from("cities").select("id, name").eq("is_active", true).order("name"), surveyNames()]);
  return { cities: (cities.data ?? []) as TemplateFormOptions["cities"], surveys };
}
