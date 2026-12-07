"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { t } from "@/lib/i18n";
import { leaveErrorKey } from "@/lib/leave";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Leave actions (Phase 17). Each runs AS the signed-in user through a database function that checks the permission
 * (requests go through /api/leave/request because of the medical certificate; decide / cancel: leave.review; entitlements: leave.assign),
 * so hiding a button is never the control.
 */
export type ActionResult = { ok?: true; error?: string; message?: string };

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

function refresh() {
  revalidatePath("/leave", "layout");
  revalidatePath("/notifications");
}

async function rpc(fn: string, args: Record<string, unknown>, ok: Parameters<typeof t>[0]): Promise<ActionResult> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: t("auth.notConfigured") };
  const { error } = await supabase.rpc(fn, args);
  if (error) return { error: t(leaveErrorKey(error.message)) };
  refresh();
  return { ok: true, message: t(ok) };
}

/** Working days for the form (null when the dates are not a valid range). */
export async function previewDays(from: string, to: string): Promise<number | null> {
  if (!date.safeParse(from).success || !date.safeParse(to).success) return null;
  const supabase = await createSupabaseServerClient();
  if (!supabase) return null;
  const { data, error } = await supabase.rpc("leave_days_preview", { p_from: from, p_to: to });
  return error ? null : (data as number | null);
}

export async function decideLeave(id: string, approve: boolean, note: string): Promise<ActionResult> {
  if (!z.string().uuid().safeParse(id).success || note.length > 500) return { error: t("leave.errors.invalid") };
  return rpc("decide_leave", { p_request: id, p_approve: approve, p_note: note.trim() || null }, approve ? "leave.approved" : "leave.rejected");
}

export async function cancelLeave(id: string, reason: string): Promise<ActionResult> {
  if (!z.string().uuid().safeParse(id).success || reason.length > 500) return { error: t("leave.errors.invalid") };
  return rpc("cancel_leave", { p_request: id, p_reason: reason.trim() }, "leave.cancelledDone");
}

const entitlementSchema = z.object({
  user_id: z.string().uuid(),
  year: z.number().int().min(2020).max(2100),
  days: z.number().int().min(0).max(366),
  note: z.string().trim().max(300),
});

export async function setEntitlement(input: z.infer<typeof entitlementSchema>): Promise<ActionResult> {
  const p = entitlementSchema.safeParse(input);
  if (!p.success) return { error: t("leave.errors.entitlement") };
  return rpc("set_leave_entitlement", { p_user: p.data.user_id, p_year: p.data.year, p_days: p.data.days, p_note: p.data.note || null }, "leave.entitlementSaved");
}
