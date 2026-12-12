import "server-only";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Voucher Management V4 (D-58, T-57): checking a voucher at a branch, the redemptions list, the agent's redeemed vouchers
 * and what New Sale is filled with. Each read runs AS the signed-in user through a database function that checks
 * vouchers.redeem, vouchers.distribute or sales.create and the user's branch.
 */

export type Verdict = "valid" | "revoked" | "redeemed" | "not_given" | "not_started" | "ended" | "wrong_branch" | "customer_type";
export type VerifyResult =
  | { found: false }
  | {
      found: true; id: string; code: string; seq: number; status: string; verdict: Verdict;
      campaign: string; offer: string; customer_type: "all" | "new" | "existing" | "expired"; start_date: string; expiry_date: string;
      customer_name: string | null; phone_masked: string | null; city: string | null; agent: string | null; own_card: boolean;
      redeemed_at: string | null; redeemed_branch: string | null; redeemed_by: string | null;
      my_branch: string | null; my_branch_name: string | null; choose_branch: boolean;
      all_branches: boolean; branches: { id: string; name: string }[];
    };

export type Redemption = {
  voucher_id: string; code: string; seq: number; campaign: string; offer: string; customer_name: string; phone_masked: string;
  city: string | null; branch: string; redeemed_at: string; redeemed_by: string | null; agent: string | null;
  sale_state: "open" | "pending" | "approved" | "missed"; deadline: string; can_reverse: boolean;
};

export type MyRedeemed = {
  voucher_id: string; code: string; seq: number; campaign: string; offer: string; customer_name: string; customer_phone: string;
  branch: string; redeemed_at: string; deadline: string; sale_id: string | null; state: Redemption["sale_state"];
};

export type SalePrefill = {
  voucher_id: string; code: string; campaign: string; offer: string; customer_type: "new" | "retention"; full_name: string;
  phone: string; index: string | null; city_id: string; branch_id: string; branch: string; deadline: string;
};

export type BranchOption = { id: string; name: string; city: string };

async function client() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured");
  return supabase;
}

/** A QR identity (32 hex) or a typed code. Every check is logged in the database. */
export async function verifyVoucher(input: string): Promise<VerifyResult> {
  const { data, error } = await (await client()).rpc("voucher_verify", { p_input: input });
  if (error) throw new Error(error.message);
  return data as VerifyResult;
}

export async function listRedemptions(from: string, to: string): Promise<Redemption[]> {
  const { data, error } = await (await client()).rpc("voucher_redemptions", { p_from: from, p_to: to });
  if (error) throw new Error(error.message);
  return (data ?? []) as Redemption[];
}

export async function getMyRedeemed(): Promise<MyRedeemed[]> {
  const { data, error } = await (await client()).rpc("voucher_my_redeemed");
  if (error) throw new Error(error.message);
  return (data ?? []) as MyRedeemed[];
}

/** What New Sale is filled with, or the reason the sale cannot be registered (error code). */
export async function getSalePrefill(voucher: string): Promise<{ prefill: SalePrefill } | { error: string }> {
  const { data, error } = await (await client()).rpc("voucher_sale_prefill", { p_voucher: voucher });
  if (error) return { error: error.message };
  return { prefill: data as SalePrefill };
}

/** Active branches with their city, for the campaign form and Super Admin's branch choice. */
export async function listBranches(): Promise<BranchOption[]> {
  const { data } = await (await client()).from("branches").select("id, name, cities(name)").eq("is_active", true).order("name");
  type Raw = { id: string; name: string; cities: { name: string } | { name: string }[] | null };
  return ((data ?? []) as Raw[]).map((b) => ({
    id: b.id, name: b.name, city: (Array.isArray(b.cities) ? b.cities[0]?.name : b.cities?.name) ?? "",
  }));
}

export async function getCampaignBranches(campaign: string): Promise<{ all: boolean; ids: string[] }> {
  const supabase = await client();
  const [c, rows] = await Promise.all([
    supabase.from("voucher_campaigns").select("all_branches").eq("id", campaign).maybeSingle(),
    supabase.from("voucher_campaign_branches").select("branch_id").eq("campaign_id", campaign),
  ]);
  return {
    all: (c.data as { all_branches: boolean } | null)?.all_branches ?? true,
    ids: ((rows.data ?? []) as { branch_id: string }[]).map((r) => r.branch_id),
  };
}

export async function getCampaignBranchCounts(campaign: string): Promise<{ branch: string; redeemed: number }[]> {
  const { data, error } = await (await client()).rpc("voucher_campaign_branch_counts", { p_campaign: campaign });
  if (error) throw new Error(error.message);
  return (data ?? []) as { branch: string; redeemed: number }[];
}

/** The voucher a sale was registered from (paid at the branch), if any; the code shows only to those who may see the voucher. */
export async function getSaleVoucher(saleId: string): Promise<{ code: string | null } | null> {
  const supabase = await client();
  const { data } = await supabase.from("voucher_sales").select("voucher_id").eq("sale_id", saleId).maybeSingle();
  if (!data) return null;
  const v = await supabase.from("vouchers").select("code").eq("id", (data as { voucher_id: string }).voucher_id).maybeSingle();
  return { code: (v.data as { code: string } | null)?.code ?? null };
}
