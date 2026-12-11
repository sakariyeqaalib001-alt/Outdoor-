"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { t, type MessageKey } from "@/lib/i18n";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Voucher Management V1 actions (D-58, T-54). Each runs AS the signed-in user through a database function that checks
 * vouchers.manage (campaigns), Super Admin (raising a quantity) or settings.manage (offers).
 */
export type VoucherResult = { ok?: true; id?: string; error?: string; message?: string };

const ERRORS: Record<string, MessageKey> = {
  VOUCHER_QUANTITY: "vouchers.errors.quantity",
  VOUCHER_NAME_TAKEN: "vouchers.errors.nameTaken",
  VOUCHER_TYPE_TAKEN: "vouchers.errors.typeTaken",
  VOUCHER_TYPE: "vouchers.errors.type",
  VOUCHER_REASON: "vouchers.errors.reason",
  VOUCHER_TERMS_LOCKED: "vouchers.errors.termsLocked",
  VOUCHER_OVER_QUANTITY: "vouchers.errors.quantity",
  VOUCHER_INVALID: "vouchers.errors.invalid",
  "not allowed": "vouchers.errors.notAllowed",
};

function dbError(message: string | undefined): string {
  const key = Object.keys(ERRORS).find((k) => message?.includes(k));
  return t(key ? ERRORS[key] : "users.errors.genericError");
}

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const campaignInput = z.object({
  name: z.string().trim().min(3).max(120),
  customer_type: z.enum(["all", "new", "existing", "expired"]),
  voucher_type_id: z.string().uuid(),
  start_date: date,
  expiry_date: date,
});

export async function createCampaign(input: z.input<typeof campaignInput> & { quantity: number }): Promise<VoucherResult> {
  const parsed = campaignInput.safeParse(input);
  if (!parsed.success || !Number.isInteger(input.quantity)) return { error: t("vouchers.errors.invalid") };
  if (input.quantity < 1 || input.quantity > 50000) return { error: t("vouchers.errors.quantity") };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: t("auth.notConfigured") };
  const { data, error } = await supabase.rpc("voucher_campaign_create", { p: { ...parsed.data, quantity: input.quantity } });
  if (error) return { error: dbError(error.message) };
  revalidatePath("/vouchers", "layout");
  return { ok: true, id: data as string, message: t("vouchers.created", { n: input.quantity }) };
}

export async function updateCampaign(id: string, input: z.input<typeof campaignInput>): Promise<VoucherResult> {
  const parsed = campaignInput.safeParse(input);
  if (!z.string().uuid().safeParse(id).success || !parsed.success) return { error: t("vouchers.errors.invalid") };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: t("auth.notConfigured") };
  const { error } = await supabase.rpc("voucher_campaign_update", { p_campaign: id, p: parsed.data });
  if (error) return { error: dbError(error.message) };
  revalidatePath("/vouchers", "layout");
  return { ok: true, message: t("vouchers.saved") };
}

export async function increaseQuantity(id: string, quantity: number, reason: string): Promise<VoucherResult> {
  if (!z.string().uuid().safeParse(id).success || !Number.isInteger(quantity)) return { error: t("vouchers.errors.invalid") };
  if (reason.trim().length < 5) return { error: t("vouchers.errors.reason") };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: t("auth.notConfigured") };
  const { data, error } = await supabase.rpc("voucher_campaign_increase", { p_campaign: id, p_quantity: quantity, p_reason: reason.trim() });
  if (error) return { error: dbError(error.message) };
  revalidatePath("/vouchers", "layout");
  return { ok: true, message: t("vouchers.increased", { n: Number(data) }) };
}

export async function saveVoucherType(id: string | null, code: string, name: string, active: boolean): Promise<VoucherResult> {
  if (id && !z.string().uuid().safeParse(id).success) return { error: t("vouchers.errors.invalid") };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: t("auth.notConfigured") };
  const { error } = await supabase.rpc("voucher_type_save", { p_id: id, p_code: code, p_name: name, p_active: active });
  if (error) return { error: dbError(error.message) };
  revalidatePath("/vouchers", "layout");
  revalidatePath("/settings/lists");
  return { ok: true, message: t("vouchers.typeSaved") };
}
