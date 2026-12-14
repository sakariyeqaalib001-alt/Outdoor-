"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { t } from "@/lib/i18n";
import { leadErrorKey } from "@/lib/leads";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { recordConsent } from "@/server/whatsapp/consent";

/**
 * Lead Management L1 (D-59, T-59). The database (public.lead_create / lead_update / lead_lost_reason_save) checks the
 * permission, the scope, every field, the follow-up rules and the one-open-lead-per-phone rule; this file only shapes
 * the input and turns error codes into messages.
 */
export type LeadInput = {
  client_request_id: string;
  customer_kind: "individual" | "business";
  full_name: string;
  business_name: string;
  phone: string;
  service: string;
  service_other: string;
  branch_id: string;
  district_id: string;
  area: string;
  status: "hot" | "potential" | "cold";
  next_follow_up: string;
  notes: string;
  whatsapp_consent: boolean; // "agreed to receive WhatsApp messages" (W1, D-60) — kept apart from the lead itself
};

export type LeadResult =
  | { ok: true; leadId: string; leadNo?: string; existingCustomer?: boolean }
  | { ok: false; error: string; ownLead?: { id: string; no: string } };

const uuid = z.string().uuid();
const schema = z.object({
  client_request_id: uuid,
  customer_kind: z.enum(["individual", "business"]),
  full_name: z.string().trim().max(120),
  business_name: z.string().trim().max(120),
  phone: z.string().trim().max(20),
  service: z.union([z.literal("other"), uuid]),
  service_other: z.string().trim().max(80),
  branch_id: uuid,
  district_id: uuid,
  area: z.string().trim().max(100),
  status: z.enum(["hot", "potential", "cold"]),
  next_follow_up: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]),
  notes: z.string().trim().max(1000),
  whatsapp_consent: z.boolean(),
});

function payload(full: LeadInput) {
  const input: Omit<LeadInput, "whatsapp_consent"> & { whatsapp_consent?: boolean } = { ...full };
  delete input.whatsapp_consent; // kept apart from the lead (W1)
  return { ...input, next_follow_up: input.next_follow_up || null, business_name: input.business_name || null, notes: input.notes || null };
}

type Raw = { status: "ok" | "duplicate" | "own_duplicate"; lead_id?: string; lead_no?: string; existing_customer?: boolean };

function interpret(data: Raw): LeadResult {
  if (data.status === "duplicate") return { ok: false, error: t("leads.errors.duplicate") };
  if (data.status === "own_duplicate") return { ok: false, error: t("leads.errors.ownDuplicate", { no: data.lead_no ?? "" }), ownLead: { id: data.lead_id!, no: data.lead_no ?? "" } };
  return { ok: true, leadId: data.lead_id!, leadNo: data.lead_no, existingCustomer: data.existing_customer };
}

export async function createLead(input: LeadInput): Promise<LeadResult> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, error: t("leads.errors.invalid") };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, error: t("auth.notConfigured") };
  const { data, error } = await supabase.rpc("lead_create", { p: payload(parsed.data) });
  if (error) return { ok: false, error: t(leadErrorKey(error.message)) };
  const result = interpret(data as Raw);
  if (result.ok) await recordConsent(supabase, "lead", result.leadId, parsed.data.whatsapp_consent);
  revalidatePath("/leads", "layout");
  return result;
}

export async function updateLead(id: string, input: LeadInput): Promise<LeadResult> {
  const parsed = schema.safeParse(input);
  if (!uuid.safeParse(id).success || !parsed.success) return { ok: false, error: t("leads.errors.invalid") };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, error: t("auth.notConfigured") };
  const { data, error } = await supabase.rpc("lead_update", { p_lead: id, p: payload(parsed.data) });
  if (error) return { ok: false, error: t(leadErrorKey(error.message)) };
  const result = interpret(data as Raw);
  if (result.ok) await recordConsent(supabase, "lead", id, parsed.data.whatsapp_consent);
  revalidatePath("/leads", "layout");
  return result;
}

export type ReasonResult = { ok?: boolean; error?: string; message?: string };

/** Settings → Leads: add or rename a Lost reason, or switch it off (Super Admin). */
export async function saveLostReason(id: string | null, name: string, active: boolean): Promise<ReasonResult> {
  if ((id !== null && !uuid.safeParse(id).success) || name.trim().length < 2 || name.trim().length > 80) return { error: t("leads.errors.reasonName") };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: t("auth.notConfigured") };
  const { error } = await supabase.rpc("lead_lost_reason_save", { p_id: id, p_name: name.trim(), p_active: active });
  if (error) return { error: t(leadErrorKey(error.message)) };
  revalidatePath("/settings/leads");
  return { ok: true, message: t("leads.settings.reasonSaved") };
}

/* ---------------------------------------------------------------------------------------------------------------
 * L2 — follow-ups, moving a lead, reopening (D-59, T-60)
 * ------------------------------------------------------------------------------------------------------------- */

export type FollowUpInput = {
  method: "call" | "visit" | "message";
  reached: boolean;
  comment: string;
  action: "continue" | "lost";
  status: "hot" | "potential" | "cold";
  next_follow_up: string;
  lost_reason_id: string;
};
export type SimpleResult = { ok: true; message?: string } | { ok: false; error: string };

const followUpSchema = z.object({
  method: z.enum(["call", "visit", "message"]),
  reached: z.boolean(),
  comment: z.string().trim().min(2).max(1000),
  action: z.enum(["continue", "lost"]),
  status: z.enum(["hot", "potential", "cold"]),
  next_follow_up: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]),
  lost_reason_id: z.union([z.literal(""), uuid]),
});

/** Record a follow-up: keep following up (status + next date) or close the lead as Lost (reason). */
export async function recordFollowUp(leadId: string, input: FollowUpInput): Promise<SimpleResult> {
  const parsed = followUpSchema.safeParse(input);
  if (!uuid.safeParse(leadId).success) return { ok: false, error: t("leads.errors.invalid") };
  if (!parsed.success) return { ok: false, error: t(input.comment.trim().length < 2 ? "leads.errors.comment" : "leads.errors.invalid") };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, error: t("auth.notConfigured") };
  const p = parsed.data;
  const { error } = await supabase.rpc("lead_follow_up", {
    p_lead: leadId,
    p: { ...p, next_follow_up: p.next_follow_up || null, lost_reason_id: p.lost_reason_id || null },
  });
  if (error) return { ok: false, error: t(leadErrorKey(error.message)) };
  revalidatePath("/leads", "layout");
  return { ok: true };
}

/** Move an open lead to another agent (Team Leader: their team · Super Admin: the lead's city), with a reason. */
export async function reassignLead(leadId: string, agentId: string, reason: string, agentName: string): Promise<SimpleResult> {
  if (!uuid.safeParse(leadId).success || !uuid.safeParse(agentId).success) return { ok: false, error: t("leads.errors.agent") };
  if (reason.trim().length < 5) return { ok: false, error: t("leads.errors.reason") };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, error: t("auth.notConfigured") };
  const { error } = await supabase.rpc("lead_reassign", { p_lead: leadId, p_agent: agentId, p_reason: reason.trim() });
  if (error) return { ok: false, error: t(leadErrorKey(error.message)) };
  revalidatePath("/leads", "layout");
  return { ok: true, message: t("leads.reassign.done", { name: agentName }) };
}

/** Reopen a Lost lead (Team Leader: their team · Super Admin), with a reason, the status and the next date. */
export async function reopenLead(leadId: string, input: { reason: string; status: "hot" | "potential" | "cold"; next_follow_up: string }): Promise<SimpleResult> {
  if (!uuid.safeParse(leadId).success) return { ok: false, error: t("leads.errors.invalid") };
  if (input.reason.trim().length < 5) return { ok: false, error: t("leads.errors.reason") };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, error: t("auth.notConfigured") };
  const { error } = await supabase.rpc("lead_reopen", {
    p_lead: leadId,
    p: { reason: input.reason.trim(), status: input.status, next_follow_up: input.next_follow_up || null },
  });
  if (error) return { ok: false, error: t(leadErrorKey(error.message)) };
  revalidatePath("/leads", "layout");
  return { ok: true, message: t("leads.reopen.done") };
}
