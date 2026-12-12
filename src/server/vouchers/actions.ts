"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { t, type MessageKey } from "@/lib/i18n";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Voucher Management V1 actions (D-58, T-54). Each runs AS the signed-in user through a database function that checks
 * vouchers.manage (campaigns), Super Admin (raising a quantity, revoking), settings.manage (offers), vouchers.allocate
 * (allocate, take back, cancel a handout) or vouchers.distribute (hand a voucher to a customer, V2).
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
  VOUCHER_NOT_ENOUGH: "vouchers.errors.notEnough",
  VOUCHER_AGENT: "vouchers.errors.agent",
  VOUCHER_CAMPAIGN_ENDED: "vouchers.errors.campaignEnded",
  VOUCHER_NOT_YOURS: "vouchers.errors.notYours",
  VOUCHER_NOT_HELD: "vouchers.errors.notHeld",
  VOUCHER_CUSTOMER_TYPE: "vouchers.errors.customerType",
  VOUCHER_ALREADY_GIVEN: "vouchers.errors.alreadyGiven",
  VOUCHER_CUSTOMER_NAME: "vouchers.errors.customerName",
  VOUCHER_CITY: "vouchers.errors.city",
  VOUCHER_NOT_DISTRIBUTED: "vouchers.errors.notDistributed",
  VOUCHER_NOT_REVOCABLE: "vouchers.errors.notRevocable",
  INVALID_PHONE: "vouchers.errors.phone",
  PHONE_PREFIX: "vouchers.errors.phonePrefix",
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

/* V2 — allocation and handing out (D-58, T-55) */
const uuid = z.string().uuid();

async function run(fn: string, args: Record<string, unknown>) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: t("auth.notConfigured") } as const;
  const { data, error } = await supabase.rpc(fn, args);
  if (error) return { error: dbError(error.message) } as const;
  revalidatePath("/vouchers", "layout");
  return { data } as const;
}

export async function allocateVouchers(campaign: string, agent: string, count: number, agentName: string): Promise<VoucherResult> {
  if (!uuid.safeParse(campaign).success || !uuid.safeParse(agent).success) return { error: t("vouchers.errors.invalid") };
  if (!Number.isInteger(count) || count < 1) return { error: t("vouchers.errors.quantity") };
  const r = await run("voucher_allocate", { p_campaign: campaign, p_agent: agent, p_count: count });
  if ("error" in r) return { error: r.error };
  const range = (r.data as { first_seq: number; last_seq: number }[])[0];
  return { ok: true, message: t("vouchers.alloc.done", { n: count, from: range.first_seq, to: range.last_seq, name: agentName }) };
}

export async function takeBackVouchers(campaign: string, agent: string, count: number, reason: string): Promise<VoucherResult> {
  if (!uuid.safeParse(campaign).success || !uuid.safeParse(agent).success || !Number.isInteger(count)) return { error: t("vouchers.errors.invalid") };
  if (reason.trim().length < 5) return { error: t("vouchers.errors.reason") };
  const r = await run("voucher_take_back", { p_campaign: campaign, p_agent: agent, p_count: count, p_reason: reason.trim() });
  return "error" in r ? { error: r.error } : { ok: true, message: t("vouchers.takeBack.done", { n: count }) };
}

export async function giveVoucher(code: string, name: string, phone: string, city: string): Promise<VoucherResult> {
  if (!uuid.safeParse(city).success) return { error: t("vouchers.errors.city") };
  if (name.trim().length < 2) return { error: t("vouchers.errors.customerName") };
  const r = await run("voucher_distribute", { p_code: code, p_name: name.trim(), p_phone: phone, p_city: city });
  return "error" in r ? { error: r.error } : { ok: true, id: r.data as string, message: t("vouchers.give.done", { code: code.toUpperCase(), name: name.trim() }) };
}

export async function cancelHandout(voucher: string, reason: string): Promise<VoucherResult> {
  if (!uuid.safeParse(voucher).success) return { error: t("vouchers.errors.invalid") };
  if (reason.trim().length < 5) return { error: t("vouchers.errors.reason") };
  const r = await run("voucher_cancel_handout", { p_voucher: voucher, p_reason: reason.trim() });
  return "error" in r ? { error: r.error } : { ok: true, message: t("vouchers.cancelHandout.done") };
}

export async function revokeVoucher(voucher: string, reason: string): Promise<VoucherResult> {
  if (!uuid.safeParse(voucher).success) return { error: t("vouchers.errors.invalid") };
  if (reason.trim().length < 5) return { error: t("vouchers.errors.reason") };
  const r = await run("voucher_revoke", { p_voucher: voucher, p_reason: reason.trim() });
  return "error" in r ? { error: r.error } : { ok: true, message: t("vouchers.revoke.done") };
}
