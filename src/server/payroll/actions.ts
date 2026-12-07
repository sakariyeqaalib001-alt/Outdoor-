"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { t } from "@/lib/i18n";
import { PAY_RULES, PAYROLL_ERRORS } from "@/lib/payroll";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Payroll actions (Phase 16). Each runs AS the signed-in user through a database function that checks the permission
 * (calculate / review: payroll.calculate; finalize: payroll.finalize; profiles, rules, groups: Super Admin).
 */
export type ActionResult = { ok?: true; error?: string; message?: string };

const month = z.string().regex(/^\d{4}-\d{2}-01$/);

function dbError(message: string | undefined): string {
  const key = Object.keys(PAYROLL_ERRORS).find((k) => message?.includes(k));
  return t(key ? PAYROLL_ERRORS[key] : "users.errors.genericError");
}

async function rpc(fn: string, args: Record<string, unknown>, ok: Parameters<typeof t>[0]): Promise<ActionResult> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: t("auth.notConfigured") };
  const { error } = await supabase.rpc(fn, args);
  if (error) return { error: dbError(error.message) };
  revalidatePath("/payroll", "layout");
  return { ok: true, message: t(ok) };
}

export async function calculatePayroll(m: string): Promise<ActionResult> {
  if (!month.safeParse(m).success) return { error: t("payroll.errors.month") };
  return rpc("payroll_calculate", { p_month: m }, "payroll.calculated");
}

export async function setReview(m: string, review: boolean): Promise<ActionResult> {
  if (!month.safeParse(m).success) return { error: t("payroll.errors.month") };
  return rpc("payroll_set_review", { p_month: m, p_review: review }, review ? "payroll.sentForReview" : "payroll.backToDraft");
}

export async function finalizePayroll(m: string): Promise<ActionResult> {
  if (!month.safeParse(m).success) return { error: t("payroll.errors.month") };
  return rpc("payroll_finalize", { p_month: m }, "payroll.finalized");
}

const profileSchema = z.object({
  user_id: z.string().uuid(),
  effective_month: month,
  pay_rule: z.enum(PAY_RULES),
  group_id: z.string().uuid(),
  base_salary: z.string().trim().max(12),
  zaad_number: z.string().trim().max(20),
  sort_position: z.string().trim().max(5),
  note: z.string().trim().max(300),
});
export type ProfileInput = z.infer<typeof profileSchema>;

export async function saveProfile(input: ProfileInput): Promise<ActionResult> {
  const p = profileSchema.safeParse(input);
  if (!p.success) return { error: t("payroll.errors.profile") };
  return rpc("save_payroll_profile", { p: { ...p.data, base_salary: p.data.base_salary || null, sort_position: p.data.sort_position || null } }, "payroll.profileSaved");
}

const ruleSchema = z.object({
  code: z.enum(PAY_RULES),
  effective_month: month,
  base_salary: z.number().min(0).max(100000),
  threshold: z.number().int().min(0).max(1000),
  rate: z.number().min(0).max(1000),
  band_target: z.number().int().min(1).max(1000),
  band_baseline: z.number().int().min(0).max(1000),
});

export async function saveRule(input: z.infer<typeof ruleSchema>): Promise<ActionResult> {
  const p = ruleSchema.safeParse(input);
  if (!p.success || p.data.band_baseline >= p.data.band_target) return { error: t("payroll.errors.rule") };
  return rpc("save_pay_rule", { p: p.data }, "payroll.ruleSaved");
}

export async function saveGroup(id: string | null, name: string, order: number, active: boolean): Promise<ActionResult> {
  if (id && !z.string().uuid().safeParse(id).success) return { error: t("payroll.errors.group") };
  return rpc("save_payroll_group", { p_id: id, p_name: name, p_order: order, p_active: active }, "payroll.groupSaved");
}
