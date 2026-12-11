import "server-only";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Voucher Management V1 (D-58, T-54): campaigns, their generated vouchers and the counters. Reads only; the database
 * checks vouchers.read and generates the vouchers itself.
 */

export type CampaignSummary = {
  campaign_id: string; name: string; customer_type: "all" | "new" | "existing" | "expired"; voucher_type: string; start_date: string; expiry_date: string;
  approved: number; generated: number; unallocated: number; allocated: number; distributed: number; redeemed: number; revoked: number;
  expired: number; active: number; remaining: number; phase: "upcoming" | "running" | "ended";
};
export type VoucherRow = { id: string; seq: number; code: string; status: string };
export type QuantityChange = { from_quantity: number; to_quantity: number; reason: string; changed_at: string; changed_by_name: string | null };
export type VoucherType = { id: string; code: string; name: string; is_active: boolean };

async function client() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured");
  return supabase;
}

export async function listCampaigns(): Promise<CampaignSummary[]> {
  const { data, error } = await (await client()).rpc("voucher_campaign_summary");
  if (error) throw new Error(error.message);
  return (data ?? []) as CampaignSummary[];
}

export async function getCampaign(id: string): Promise<{
  summary: CampaignSummary | null; voucherTypeId: string | null; vouchers: VoucherRow[]; changes: QuantityChange[];
}> {
  const supabase = await client();
  const [all, campaign, vouchers, changes] = await Promise.all([
    listCampaigns(),
    supabase.from("voucher_campaigns").select("voucher_type_id").eq("id", id).maybeSingle(),
    supabase.from("vouchers").select("id, seq, code, status").eq("campaign_id", id).order("seq").limit(1000),
    supabase.from("voucher_quantity_changes").select("from_quantity, to_quantity, reason, changed_at, changed_by").eq("campaign_id", id).order("changed_at", { ascending: false }),
  ]);
  const rows = (changes.data ?? []) as { from_quantity: number; to_quantity: number; reason: string; changed_at: string; changed_by: string }[];
  const ids = [...new Set(rows.map((r) => r.changed_by))];
  const names = ids.length ? ((await supabase.from("user_profiles").select("id, full_name").in("id", ids)).data ?? []) as { id: string; full_name: string }[] : [];
  return {
    summary: all.find((c) => c.campaign_id === id) ?? null,
    voucherTypeId: (campaign.data as { voucher_type_id: string } | null)?.voucher_type_id ?? null,
    vouchers: (vouchers.data ?? []) as VoucherRow[],
    changes: rows.map((r) => ({ ...r, changed_by_name: names.find((n) => n.id === r.changed_by)?.full_name ?? null })),
  };
}

export async function listVoucherTypes(): Promise<VoucherType[]> {
  const { data } = await (await client()).from("voucher_types").select("id, code, name, is_active").order("sort_order");
  return (data ?? []) as VoucherType[];
}
