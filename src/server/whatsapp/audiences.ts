import "server-only";
import { buildModel, type SurveyModel } from "@/lib/kobo-model";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { cleanFilters, SURVEY_FILTER_ROLES, type AudienceFilters, type AudienceGroup, type AudiencePreview } from "@/lib/whatsapp-audiences";

/**
 * WhatsApp audiences (W3, D-60): reads and the survey translation. A survey's phone / name questions and its answer
 * choices come from its form versions (questions only), the same way the survey dashboards read them.
 */
async function client() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured");
  return supabase;
}

type Option = { id: string; name: string };
export type AudienceOptions = {
  cities: Option[]; branches: (Option & { city_id: string })[]; products: Option[]; districts: (Option & { city_id: string })[];
  agents: Option[]; campaigns: Option[]; surveys: { key: string; name: string }[];
};

export async function getAudienceOptions(): Promise<AudienceOptions> {
  const supabase = await client();
  const [cities, branches, products, districts, rpc] = await Promise.all([
    supabase.from("cities").select("id, name").eq("is_active", true).order("name"),
    supabase.from("branches").select("id, name, city_id").eq("is_active", true).order("name"),
    supabase.from("products").select("id, code").order("sort_order"),
    supabase.from("districts").select("id, name, city_id").eq("is_active", true).order("name"),
    supabase.rpc("whatsapp_audience_options"),
  ]);
  const o = (rpc.data ?? {}) as { surveys?: { key: string; name: string }[]; campaigns?: Option[]; agents?: Option[] };
  return {
    cities: (cities.data ?? []) as Option[],
    branches: (branches.data ?? []) as AudienceOptions["branches"],
    products: ((products.data ?? []) as { id: string; code: string }[]).map((p) => ({ id: p.id, name: p.code })),
    districts: (districts.data ?? []) as AudienceOptions["districts"],
    agents: o.agents ?? [], campaigns: o.campaigns ?? [], surveys: o.surveys ?? [],
  };
}

async function surveyModel(project: string): Promise<SurveyModel> {
  const { data, error } = await (await client()).rpc("whatsapp_survey_forms", { p_project: project });
  if (error) throw new Error(error.message);
  return buildModel((data ?? []) as { version_uid: string; content: unknown }[]);
}

export type SurveyChoices = { hasPhone: boolean; roles: Partial<Record<(typeof SURVEY_FILTER_ROLES)[number], { label: string; choices: { name: string; label: string }[] }>> };

/** The survey's filterable questions and their answer choices (for the Audience builder). */
export async function getSurveyChoices(project: string): Promise<SurveyChoices> {
  const model = await surveyModel(project);
  const roles: SurveyChoices["roles"] = {};
  for (const role of SURVEY_FILTER_ROLES) {
    const info = model.roles[role];
    if (info && info.choices.size > 0) roles[role] = { label: info.label, choices: [...info.choices].map(([name, label]) => ({ name, label })) };
  }
  return { hasPhone: Boolean(model.roles.phone), roles };
}

/** What the database needs for a group's filters: for a survey, its phone / name questions and answer conditions. */
export async function databaseFilters(group: AudienceGroup, raw: AudienceFilters): Promise<Record<string, unknown>> {
  const f = cleanFilters(group, raw);
  if (group !== "survey" || !f.project) return { ...f };
  const model = await surveyModel(f.project);
  const filters: { path: string; values: string[] }[] = [];
  let either: { path: string; values: string[] }[] = [];
  for (const [role, value] of Object.entries(f.roles ?? {})) {
    const info = model.roles[role as (typeof SURVEY_FILTER_ROLES)[number]];
    if (!info || !value || !info.choices.has(value)) continue;
    if (info.paths.length === 1) filters.push({ path: info.paths[0], values: [value] });
    else either = [...either, ...info.paths.map((path) => ({ path, values: [value] }))];
  }
  return { ...f, phone_path: model.roles.phone?.paths[0] ?? null, name_path: model.roles.name?.paths[0] ?? null, filters, either };
}

export async function previewAudience(group: AudienceGroup, raw: AudienceFilters): Promise<AudiencePreview> {
  const p = await databaseFilters(group, raw);
  const { data, error } = await (await client()).rpc("whatsapp_audience_preview", { p_audience: group, p });
  if (error) throw new Error(error.message);
  return data as AudiencePreview;
}

export type SavedAudience = { id: string; name: string; audience: AudienceGroup; filters: AudienceFilters; is_active: boolean; updated_at: string };

export async function listAudiences(): Promise<SavedAudience[]> {
  const { data, error } = await (await client()).from("whatsapp_audiences").select("id, name, audience, filters, is_active, updated_at")
    .order("is_active", { ascending: false }).order("updated_at", { ascending: false }).limit(200);
  if (error) throw new Error(error.message);
  return (data ?? []) as SavedAudience[];
}

export async function getAudience(id: string): Promise<SavedAudience | null> {
  const { data } = await (await client()).from("whatsapp_audiences").select("id, name, audience, filters, is_active, updated_at").eq("id", id).maybeSingle();
  return (data ?? null) as SavedAudience | null;
}
