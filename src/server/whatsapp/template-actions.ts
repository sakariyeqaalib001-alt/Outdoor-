"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { t, type MessageKey } from "@/lib/i18n";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { whatsappErrorKey } from "@/lib/whatsapp";
import { AUDIENCES, fromMetaStatus, metaTemplateName, SAMPLE_VALUES, templateProblem, variablesIn, type Audience } from "@/lib/whatsapp-templates";
import { metaReady, submitTemplate, templateStatus } from "./meta";

/**
 * WhatsApp templates (W2, D-60, T-64). Saving and every status change run AS the signed-in user through database
 * functions that check whatsapp.templates; the call to Meta happens here on the server and is written to the call log.
 */
export type TemplateResult = { ok?: true; id?: string; error?: string; message?: string };

const uuid = z.string().uuid();
const input = z.object({
  name: z.string().trim().min(3).max(120),
  audience: z.enum(AUDIENCES),
  city_id: z.union([z.literal(""), uuid]),
  survey_project: z.string().max(40),
  language: z.enum(["en", "ar"]),
  category: z.enum(["marketing", "utility"]),
  header: z.string().max(60),
  body: z.string().max(1024),
  footer: z.string().max(60),
});
export type TemplateInput = z.infer<typeof input>;

const fail = (message: string | undefined): TemplateResult => ({ error: t(whatsappErrorKey(message)) });
const paths = (id?: string) => {
  revalidatePath("/whatsapp/templates");
  if (id) revalidatePath(`/whatsapp/templates/${id}`);
};

export async function saveTemplate(id: string | null, raw: TemplateInput): Promise<TemplateResult> {
  const parsed = input.safeParse(raw);
  if (!parsed.success || (id !== null && !uuid.safeParse(id).success)) return { error: t("whatsapp.templates.errors.body") };
  const problem = templateProblem(parsed.data);
  if (problem) return fail(problem);
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: t("auth.notConfigured") };
  const { data, error } = await supabase.rpc("whatsapp_template_save", { p_id: id, p: parsed.data });
  if (error) return fail(error.message);
  paths(data as string);
  return { ok: true, id: data as string, message: t("whatsapp.templates.form.saved") };
}

async function log(supabase: NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>, operation: "template_submit" | "template_status",
  r: { ok: boolean; httpStatus: number | null; category: string | null; errorCode: string | null }, templateId: string) {
  await supabase.rpc("whatsapp_log_call", {
    p_operation: operation, p_ok: r.ok, p_http_status: r.httpStatus, p_error_category: r.category, p_error_code: r.errorCode,
    p_message_id: null, p_details: { template_id: templateId }, p_check: null,
  });
}

/** Send a Draft / Rejected template to Meta for review, with an example value for every variable. */
export async function submitTemplateToMeta(id: string): Promise<TemplateResult> {
  if (!uuid.safeParse(id).success) return { error: t("whatsapp.errors.notFound") };
  if (!metaReady()) return { error: t("whatsapp.templates.page.notReady") };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: t("auth.notConfigured") };
  const { data: row } = await supabase.from("whatsapp_templates").select("name, audience, language, category, header, body, footer, status, version").eq("id", id).maybeSingle();
  if (!row) return { error: t("whatsapp.errors.notFound") };
  if (row.status !== "draft" && row.status !== "rejected") return { error: t("whatsapp.templates.errors.locked") };
  const problem = templateProblem({ audience: row.audience as Audience, category: row.category, header: row.header ?? "", body: row.body, footer: row.footer ?? "" });
  if (problem) return fail(problem);

  const metaName = metaTemplateName(row.name, row.version, randomUUID().replace(/-/g, ""));
  const r = await submitTemplate({
    name: metaName, language: row.language, category: row.category as "marketing" | "utility", header: row.header, body: row.body, footer: row.footer,
    examples: variablesIn(row.body).map((v) => ({ param_name: v, example: SAMPLE_VALUES[v] ?? v })),
  });
  await log(supabase, "template_submit", r, id);
  if (!r.ok || !r.data) return { error: t(`whatsapp.categories.${r.category ?? "unknown"}` as MessageKey) };
  const status = fromMetaStatus(r.data.status);
  const saved = await supabase.rpc("whatsapp_template_submitted", {
    p_id: id, p_meta_name: metaName, p_meta_id: r.data.id, p_status: status === "approved" || status === "rejected" ? status : "pending", p_meta_category: r.data.category,
  });
  if (saved.error) return fail(saved.error.message);
  paths(id);
  return { ok: true, message: t(status === "approved" ? "whatsapp.templates.page.submittedApproved" : status === "rejected" ? "whatsapp.templates.page.submittedRejected" : "whatsapp.templates.page.submitted") };
}

/** Ask Meta for a template's current status (and the reason when rejected). */
async function refreshOne(supabase: NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>, id: string, metaId: string): Promise<TemplateResult> {
  const r = await templateStatus(metaId);
  await log(supabase, "template_status", r, id);
  if (!r.ok || !r.data) return { error: t(`whatsapp.categories.${r.category ?? "unknown"}` as MessageKey) };
  const { error } = await supabase.rpc("whatsapp_template_status", {
    p_id: id, p_status: fromMetaStatus(r.data.status), p_reason: r.data.reason && r.data.reason !== "NONE" ? r.data.reason : null, p_meta_category: r.data.category,
  });
  return error ? fail(error.message) : { ok: true, message: t("whatsapp.templates.page.refreshed") };
}

export async function refreshTemplate(id: string): Promise<TemplateResult> {
  if (!uuid.safeParse(id).success) return { error: t("whatsapp.errors.notFound") };
  if (!metaReady()) return { error: t("whatsapp.templates.page.notReady") };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: t("auth.notConfigured") };
  const { data: row } = await supabase.from("whatsapp_templates").select("meta_template_id").eq("id", id).maybeSingle();
  if (!row?.meta_template_id) return { error: t("whatsapp.errors.notFound") };
  const r = await refreshOne(supabase, id, row.meta_template_id);
  paths(id);
  return r;
}

/**
 * When the Templates list or a template is opened: ask Meta about templates still waiting (checked more than a minute
 * ago, at most 10). Quietly does nothing without keys or on the training site. Called from the pages.
 */
export async function refreshWaitingTemplates(): Promise<void> {
  if (!metaReady()) return;
  const supabase = await createSupabaseServerClient();
  if (!supabase) return;
  const since = new Date(Date.now() - 60_000).toISOString();
  const { data } = await supabase.from("whatsapp_templates").select("id, meta_template_id")
    .eq("status", "pending").not("meta_template_id", "is", null).or(`status_checked_at.is.null,status_checked_at.lt.${since}`).limit(10);
  for (const row of (data ?? []) as { id: string; meta_template_id: string }[]) await refreshOne(supabase, row.id, row.meta_template_id);
}

export async function setTemplateActive(id: string, on: boolean): Promise<TemplateResult> {
  if (!uuid.safeParse(id).success) return { error: t("whatsapp.errors.notFound") };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: t("auth.notConfigured") };
  const { error } = await supabase.rpc("whatsapp_template_set_active", { p_id: id, p_active: on });
  if (error) return fail(error.message);
  paths(id);
  return { ok: true, message: t(on ? "whatsapp.templates.page.switchedOn" : "whatsapp.templates.page.switchedOff") };
}

export async function duplicateTemplate(id: string): Promise<TemplateResult> {
  if (!uuid.safeParse(id).success) return { error: t("whatsapp.errors.notFound") };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: t("auth.notConfigured") };
  const { data, error } = await supabase.rpc("whatsapp_template_duplicate", { p_id: id });
  if (error) return fail(error.message);
  paths(id);
  return { ok: true, id: data as string, message: t("whatsapp.templates.page.duplicated") };
}
