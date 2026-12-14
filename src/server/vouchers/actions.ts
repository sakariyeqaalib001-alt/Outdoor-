"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { t, type MessageKey } from "@/lib/i18n";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { recordConsent } from "@/server/whatsapp/consent";

import { parseCardList } from "@/lib/voucher-print";
import { batchInput, layoutInput, type BatchInput } from "@/lib/voucher-print-input";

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
  VOUCHER_PRINT_SETTINGS: "vouchers.print.errors.settings",
  VOUCHER_PRINT_DESIGN: "vouchers.print.errors.design",
  VOUCHER_PRINT_LAYOUT: "vouchers.print.errors.layout",
  VOUCHER_PRINT_RANGE: "vouchers.print.errors.range",
  VOUCHER_PRINT_EMPTY: "vouchers.print.errors.empty",
  VOUCHER_PRINT_STATUS: "vouchers.print.errors.status",
  VOUCHER_PRINT_QUANTITY: "vouchers.print.errors.quantity",
  VOUCHER_PRINT_TOO_MANY: "vouchers.print.errors.tooMany",
  FILE_TYPE: "vouchers.print.errors.fileType",
  FILE_SIZE: "vouchers.print.errors.fileSize",
  FILE_MISSING: "vouchers.print.errors.upload",
  FILE_INVALID: "vouchers.print.errors.upload",
  VOUCHER_PRINT_NOT_IN_BATCH: "vouchers.print.errors.notInBatch",
  VOUCHER_QR_ADDRESS: "vouchers.print.errors.noAddress",
  VOUCHER_NO_BRANCH: "vouchers.redeem.errors.noBranch",
  VOUCHER_SELF: "vouchers.redeem.errors.self",
  VOUCHER_REVOKED: "vouchers.redeem.errors.revoked",
  VOUCHER_ALREADY_REDEEMED: "vouchers.redeem.errors.alreadyRedeemed",
  VOUCHER_NOT_GIVEN: "vouchers.redeem.errors.notGiven",
  VOUCHER_NOT_STARTED: "vouchers.redeem.errors.notStarted",
  VOUCHER_WRONG_BRANCH: "vouchers.redeem.errors.wrongBranch",
  VOUCHER_PHONE_MISMATCH: "vouchers.redeem.errors.phoneMismatch",
  VOUCHER_NOT_REDEEMED: "vouchers.redeem.errors.notRedeemed",
  VOUCHER_HAS_SALE: "vouchers.redeem.errors.hasSale",
  VOUCHER_BRANCHES: "vouchers.form.branchesRequired",
  "not allowed": "vouchers.errors.notAllowed",
};

export async function voucherErrorText(message: string | undefined): Promise<string> {
  return dbError(message);
}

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

/** Branches that accept a campaign (V4): all, or the chosen ones. */
export type CampaignBranches = { all: boolean; ids: string[] };
const branchesInput = z.object({ all: z.boolean(), ids: z.array(z.string().uuid()).max(500) });

async function saveBranches(supabase: NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>, id: string, b: CampaignBranches) {
  const { error } = await supabase.rpc("voucher_campaign_set_branches", { p_campaign: id, p_all: b.all, p_branches: b.all ? null : b.ids });
  return error ? dbError(error.message) : null;
}

export async function createCampaign(
  input: z.input<typeof campaignInput> & { quantity: number },
  branches: CampaignBranches = { all: true, ids: [] },
): Promise<VoucherResult> {
  const parsed = campaignInput.safeParse(input);
  const where = branchesInput.safeParse(branches);
  if (!parsed.success || !where.success || !Number.isInteger(input.quantity)) return { error: t("vouchers.errors.invalid") };
  if (!where.data.all && where.data.ids.length === 0) return { error: t("vouchers.form.branchesRequired") };
  if (input.quantity < 1 || input.quantity > 50000) return { error: t("vouchers.errors.quantity") };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: t("auth.notConfigured") };
  const { data, error } = await supabase.rpc("voucher_campaign_create", { p: { ...parsed.data, quantity: input.quantity } });
  if (error) return { error: dbError(error.message) };
  const branchError = where.data.all ? null : await saveBranches(supabase, data as string, where.data);
  revalidatePath("/vouchers", "layout");
  if (branchError) return { error: branchError, id: data as string };
  return { ok: true, id: data as string, message: t("vouchers.created", { n: input.quantity }) };
}

export async function updateCampaign(id: string, input: z.input<typeof campaignInput>, branches: CampaignBranches): Promise<VoucherResult> {
  const parsed = campaignInput.safeParse(input);
  const where = branchesInput.safeParse(branches);
  if (!z.string().uuid().safeParse(id).success || !parsed.success || !where.success) return { error: t("vouchers.errors.invalid") };
  if (!where.data.all && where.data.ids.length === 0) return { error: t("vouchers.form.branchesRequired") };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: t("auth.notConfigured") };
  const { error } = await supabase.rpc("voucher_campaign_update", { p_campaign: id, p: parsed.data });
  if (error) return { error: dbError(error.message) };
  const branchError = await saveBranches(supabase, id, where.data);
  revalidatePath("/vouchers", "layout");
  if (branchError) return { error: branchError };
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

export async function giveVoucher(code: string, name: string, phone: string, city: string, whatsappConsent = false): Promise<VoucherResult> {
  if (!uuid.safeParse(city).success) return { error: t("vouchers.errors.city") };
  if (name.trim().length < 2) return { error: t("vouchers.errors.customerName") };
  const r = await run("voucher_distribute", { p_code: code, p_name: name.trim(), p_phone: phone, p_city: city });
  if (!("error" in r)) {
    const supabase = await createSupabaseServerClient();
    if (supabase) await recordConsent(supabase, "voucher", r.data as string, whatsappConsent);
  }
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

/* V3 — Design & Print (D-58, T-56): print settings, batches, status and reprints. vouchers.print is checked in the database. */


const printPaths = () => { revalidatePath("/vouchers/print", "layout"); };

export async function savePrintSettings(input: { qr_base_url: string; bleed_mm: number; safe_mm: number; gap_mm: number; crop_marks: boolean }): Promise<VoucherResult> {
  const url = input.qr_base_url.trim().toLowerCase().replace(/\/+$/, "");
  if (url && !/^https:\/\/[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:[0-9]{2,5})?$/.test(url)) return { error: t("vouchers.print.errors.address") };
  const layout = layoutInput.omit({ size: true }).safeParse(input);
  if (!layout.success) return { error: t("vouchers.print.errors.layout") };
  const r = await run("voucher_print_settings_save", { p: { ...layout.data, qr_base_url: url || null } });
  if ("error" in r) return { error: r.error };
  printPaths();
  return { ok: true, message: t("vouchers.print.settings.saved") };
}

export async function countPrintCards(campaign: string, personalised: boolean, from: number | null, to: number | null): Promise<{ total: number } | { error: string }> {
  if (!uuid.safeParse(campaign).success) return { error: t("vouchers.errors.invalid") };
  const r = await run("voucher_print_select", { p_campaign: campaign, p_personalised: personalised, p_from: from, p_to: to, p_limit: 1 });
  if ("error" in r) return { error: r.error ?? t("users.errors.genericError") };
  return { total: ((r.data ?? []) as { total: number }[])[0]?.total ?? 0 };
}

export async function createPrintBatch(input: BatchInput): Promise<VoucherResult> {
  const parsed = batchInput.safeParse(input);
  if (!parsed.success) return { error: t("vouchers.print.errors.design") };
  const r = await run("voucher_print_batch_create", { p: parsed.data });
  if ("error" in r) return { error: r.error };
  printPaths();
  return { ok: true, id: r.data as string };
}

export async function markPrintBatch(id: string, action: "sent" | "printed" | "cancel", quantity: number | null, reason: string | null): Promise<VoucherResult> {
  if (!uuid.safeParse(id).success || !["sent", "printed", "cancel"].includes(action)) return { error: t("vouchers.errors.invalid") };
  if (action === "cancel" && (reason ?? "").trim().length < 5) return { error: t("vouchers.errors.reason") };
  if (action === "printed" && (quantity === null || !Number.isInteger(quantity) || quantity < 0)) return { error: t("vouchers.print.errors.quantity") };
  const r = await run("voucher_print_batch_mark", { p_batch: id, p_action: action, p_quantity: quantity, p_reason: reason?.trim() ?? null });
  if ("error" in r) return { error: r.error };
  printPaths();
  return { ok: true, message: t(`vouchers.print.batch.done.${action}`) };
}

export async function reprintCards(id: string, cards: string, reason: string): Promise<VoucherResult> {
  const seqs = parseCardList(cards);
  if (!uuid.safeParse(id).success) return { error: t("vouchers.errors.invalid") };
  if (!seqs) return { error: t("vouchers.print.errors.cardList") };
  if (reason.trim().length < 5) return { error: t("vouchers.errors.reason") };
  const r = await run("voucher_print_reprint", { p_batch: id, p_seqs: seqs, p_reason: reason.trim() });
  if ("error" in r) return { error: r.error };
  printPaths();
  return { ok: true, id: r.data as string };
}

export async function clearArtwork(campaign: string): Promise<VoucherResult> {
  if (!uuid.safeParse(campaign).success) return { error: t("vouchers.errors.invalid") };
  const r = await run("voucher_campaign_artwork_clear", { p_campaign: campaign });
  if ("error" in r) return { error: r.error };
  printPaths();
  return { ok: true, message: t("vouchers.print.form.artworkRemoved") };
}

/* V4 — redemption at a branch and undoing it (D-58, T-57). vouchers.redeem / vouchers.reverse and the branch are checked in the database. */

export async function redeemVoucher(voucher: string, phone: string, branch: string | null): Promise<VoucherResult> {
  if (!uuid.safeParse(voucher).success || (branch !== null && !uuid.safeParse(branch).success)) return { error: t("vouchers.errors.invalid") };
  if (phone.replace(/\D/g, "").length < 7) return { error: t("vouchers.errors.phone") };
  // V5: voucher_redeem_attempt records a refusal (e.g. a wrong phone) for the branch dashboard and returns its code.
  const r = await run("voucher_redeem_attempt", { p_voucher: voucher, p_phone: phone, p_branch: branch });
  if ("error" in r) return { error: r.error };
  const refused = (r.data as { error?: string } | null)?.error;
  if (refused) return { error: dbError(refused) };
  const done = r.data as { branch: string; code: string };
  return { ok: true, message: t("vouchers.redeem.done", { code: done.code, branch: done.branch }) };
}

export async function reverseRedemption(voucher: string, reason: string): Promise<VoucherResult> {
  if (!uuid.safeParse(voucher).success) return { error: t("vouchers.errors.invalid") };
  if (reason.trim().length < 5) return { error: t("vouchers.errors.reason") };
  const r = await run("voucher_redemption_reverse", { p_voucher: voucher, p_reason: reason.trim() });
  return "error" in r ? { error: r.error } : { ok: true, message: t("vouchers.redemptions.undone") };
}
