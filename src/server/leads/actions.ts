"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { t } from "@/lib/i18n";
import { leadErrorKey } from "@/lib/leads";
import { createSupabaseServerClient } from "@/lib/supabase/server";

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
});

function payload(input: LeadInput) {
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
  revalidatePath("/leads", "layout");
  return interpret(data as Raw);
}

export async function updateLead(id: string, input: LeadInput): Promise<LeadResult> {
  const parsed = schema.safeParse(input);
  if (!uuid.safeParse(id).success || !parsed.success) return { ok: false, error: t("leads.errors.invalid") };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, error: t("auth.notConfigured") };
  const { data, error } = await supabase.rpc("lead_update", { p_lead: id, p: payload(parsed.data) });
  if (error) return { ok: false, error: t(leadErrorKey(error.message)) };
  revalidatePath("/leads", "layout");
  return interpret(data as Raw);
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
