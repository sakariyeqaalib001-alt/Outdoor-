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
  summary: CampaignSummary | null; voucherTypeId: string | null; changes: QuantityChange[];
}> {
  const supabase = await client();
  const [all, campaign, changes] = await Promise.all([
    listCampaigns(),
    supabase.from("voucher_campaigns").select("voucher_type_id").eq("id", id).maybeSingle(),
    supabase.from("voucher_quantity_changes").select("from_quantity, to_quantity, reason, changed_at, changed_by").eq("campaign_id", id).order("changed_at", { ascending: false }),
  ]);
  const rows = (changes.data ?? []) as { from_quantity: number; to_quantity: number; reason: string; changed_at: string; changed_by: string }[];
  const ids = [...new Set(rows.map((r) => r.changed_by))];
  const names = ids.length ? ((await supabase.from("user_profiles").select("id, full_name").in("id", ids)).data ?? []) as { id: string; full_name: string }[] : [];
  return {
    summary: all.find((c) => c.campaign_id === id) ?? null,
    voucherTypeId: (campaign.data as { voucher_type_id: string } | null)?.voucher_type_id ?? null,
    changes: rows.map((r) => ({ ...r, changed_by_name: names.find((n) => n.id === r.changed_by)?.full_name ?? null })),
  };
}

export async function listVoucherTypes(): Promise<VoucherType[]> {
  const { data } = await (await client()).from("voucher_types").select("id, code, name, is_active").order("sort_order");
  return (data ?? []) as VoucherType[];
}

/* ---------------------------------------------------------------------------------------------------------------
 * V2 — allocation and handing out (D-58, T-55)
 * ------------------------------------------------------------------------------------------------------------- */

export type CampaignAgent = {
  agent_id: string; full_name: string; team_name: string | null; holding: number; distributed: number; redeemed: number; revoked: number;
  first_held: number | null; last_held: number | null;
};
export type AllocatableAgent = { id: string; full_name: string; team_name: string | null };
export type MyCampaign = {
  campaign_id: string; name: string; customer_type: CampaignSummary["customer_type"]; voucher_type: string; start_date: string; expiry_date: string;
  phase: CampaignSummary["phase"]; holding: number; distributed: number; redeemed: number; first_held: number | null; last_held: number | null;
};
export type MyVoucher = {
  id: string; campaign_id: string; seq: number; code: string; status: string; customer_name: string | null; customer_phone: string | null;
  city: string | null; distributed_at: string | null;
};
export type CampaignVoucher = VoucherRow & { agent_name: string | null; customer_name: string | null; customer_phone: string | null };
export type City = { id: string; name: string };

export async function getCampaignAgents(id: string): Promise<CampaignAgent[]> {
  const { data, error } = await (await client()).rpc("voucher_campaign_agents", { p_campaign: id });
  if (error) throw new Error(error.message);
  return (data ?? []) as CampaignAgent[];
}

export async function listAllocatableAgents(): Promise<AllocatableAgent[]> {
  const { data, error } = await (await client()).rpc("voucher_allocatable_agents");
  if (error) throw new Error(error.message);
  return (data ?? []) as AllocatableAgent[];
}

/** Vouchers of a campaign the caller may see (all, or their team's), with holder and customer; optional code search. */
export async function listCampaignVouchers(id: string, q?: string): Promise<CampaignVoucher[]> {
  const supabase = await client();
  let query = supabase.from("vouchers").select("id, seq, code, status, agent_id, customer_name, customer_phone").eq("campaign_id", id).order("seq").limit(1000);
  const code = q?.toUpperCase().replace(/[^A-Z0-9-]/g, "");
  if (code) query = query.ilike("code", `%${code}%`);
  const { data } = await query;
  const rows = (data ?? []) as (VoucherRow & { agent_id: string | null; customer_name: string | null; customer_phone: string | null })[];
  const ids = [...new Set(rows.map((r) => r.agent_id).filter((x): x is string => Boolean(x)))];
  const names = ids.length ? ((await supabase.from("user_profiles").select("id, full_name").in("id", ids)).data ?? []) as { id: string; full_name: string }[] : [];
  return rows.map(({ agent_id, ...r }) => ({ ...r, agent_name: names.find((n) => n.id === agent_id)?.full_name ?? null }));
}

export async function getMyVouchers(): Promise<{ campaigns: MyCampaign[]; vouchers: MyVoucher[] }> {
  const supabase = await client();
  const [campaigns, vouchers] = await Promise.all([supabase.rpc("voucher_my_campaigns"), supabase.rpc("voucher_my_list")]);
  if (campaigns.error) throw new Error(campaigns.error.message);
  if (vouchers.error) throw new Error(vouchers.error.message);
  return { campaigns: (campaigns.data ?? []) as MyCampaign[], vouchers: (vouchers.data ?? []) as MyVoucher[] };
}

/** Active cities and the signed-in user's own city (the default for a customer's city). */
export async function getCities(): Promise<{ cities: City[]; myCity: string | null }> {
  const supabase = await client();
  const [{ data: cities }, { data: auth }] = await Promise.all([
    supabase.from("cities").select("id, name").eq("is_active", true).order("name"),
    supabase.auth.getUser(),
  ]);
  const me = auth.user ? (await supabase.from("user_profiles").select("city_id").eq("id", auth.user.id).maybeSingle()).data : null;
  return { cities: (cities ?? []) as City[], myCity: (me as { city_id: string | null } | null)?.city_id ?? null };
}

/* ---------------------------------------------------------------------------------------------------------------
 * V5 — campaign dashboard (D-58, T-58). Counts only; the database checks vouchers.manage / vouchers.allocate and
 * counts a Team Leader's own team in the per-city, per-batch and per-agent figures.
 * ------------------------------------------------------------------------------------------------------------- */

export type CampaignDashboard = {
  campaign_id: string; printed: number; handed_out: number; sales_pending: number; sales_approved: number; sales_open: number; sales_missed: number;
};
export type CampaignCity = { city: string; handed_out: number; redeemed: number };
export type CampaignBatch = {
  batch_no: number; kind: "original" | "reprint"; status: "generated" | "sent" | "printed" | "cancelled"; card_count: number;
  printed_quantity: number | null; created_at: string; handed_out: number; redeemed: number;
};
export type AgentSales = { agent_id: string; sales: number; sales_approved: number };

/** One campaign's dashboard figures, or every campaign's when no id is given. */
export async function getCampaignDashboards(id?: string): Promise<CampaignDashboard[]> {
  const { data, error } = await (await client()).rpc("voucher_campaign_dashboard", id ? { p_campaign: id } : {});
  if (error) throw new Error(error.message);
  return (data ?? []) as CampaignDashboard[];
}

export async function getCampaignCities(id: string): Promise<CampaignCity[]> {
  const { data, error } = await (await client()).rpc("voucher_campaign_cities", { p_campaign: id });
  if (error) throw new Error(error.message);
  return (data ?? []) as CampaignCity[];
}

export async function getCampaignBatches(id: string): Promise<CampaignBatch[]> {
  const { data, error } = await (await client()).rpc("voucher_campaign_batches", { p_campaign: id });
  if (error) throw new Error(error.message);
  return (data ?? []) as CampaignBatch[];
}

export async function getCampaignAgentSales(id: string): Promise<AgentSales[]> {
  const { data, error } = await (await client()).rpc("voucher_campaign_agent_sales", { p_campaign: id });
  if (error) throw new Error(error.message);
  return (data ?? []) as AgentSales[];
}

/** Redeemed ÷ handed to customers, as a whole percent (null when none were handed out). Agreed for V5. */
export function redemptionRate(redeemed: number, handedOut: number): number | null {
  return handedOut > 0 ? Math.round((redeemed * 100) / handedOut) : null;
}
