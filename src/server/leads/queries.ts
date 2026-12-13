import "server-only";
import { businessToday } from "@/lib/dates";
import type { CustomerKind, LeadOutcome, LeadStatus } from "@/lib/leads";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSessionId } from "@/server/auth/session";

/**
 * Lead Management L1 (D-59, T-59): reads run AS the signed-in user through database functions that apply the lead scope
 * (agent own · Team Leader team · Super Admin all).
 */
async function client() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured");
  return supabase;
}

export type Option = { id: string; name: string };
export type LeadFormData = {
  userId: string;
  today: string;
  city: Option | null;
  products: { id: string; code: string }[];
  branches: (Option & { city_id: string })[];
  districts: (Option & { city_id: string })[];
  days: { hot: number; potential: number };
};

/** Lists for the lead form: active products, branches (all cities), the districts of the lead's city, the day limits. */
export async function getLeadFormData(cityId?: string): Promise<LeadFormData> {
  const supabase = await client();
  const ids = await getSessionId(supabase);
  const me = await supabase.from("user_profiles").select("city_id").eq("id", ids?.userId ?? "").maybeSingle();
  const city = cityId ?? (me.data as { city_id: string | null } | null)?.city_id ?? null;
  const [products, branches, districts, cityRow, settings] = await Promise.all([
    supabase.from("products").select("id, code").eq("is_active", true).order("sort_order"),
    supabase.from("branches").select("id, name, city_id").eq("is_active", true).order("name"),
    supabase.from("districts").select("id, name, city_id").eq("is_active", true).eq("city_id", city ?? "").order("name"),
    supabase.from("cities").select("id, name").eq("id", city ?? "").maybeSingle(),
    supabase.from("app_settings").select("key, value").in("key", ["lead_hot_days", "lead_potential_days"]),
  ]);
  const setting = (key: string, fallback: number) =>
    Number(((settings.data ?? []) as { key: string; value: unknown }[]).find((s) => s.key === key)?.value ?? fallback);
  return {
    userId: ids?.userId ?? "",
    today: businessToday(),
    city: (cityRow.data as Option | null) ?? null,
    products: (products.data ?? []) as { id: string; code: string }[],
    branches: (branches.data ?? []) as (Option & { city_id: string })[],
    districts: (districts.data ?? []) as (Option & { city_id: string })[],
    days: { hot: setting("lead_hot_days", 3), potential: setting("lead_potential_days", 14) },
  };
}

export type LeadRow = {
  id: string; lead_no: string; full_name: string; business_name: string | null; customer_kind: CustomerKind; phone: string;
  service: string; is_other: boolean; status: LeadStatus; outcome: LeadOutcome; next_follow_up: string | null; branch: string;
  city: string; agent: string; existing_customer: boolean; created_at: string; stale: boolean;
};
export type LeadOverview = {
  counts: { total: number; hot: number; potential: number; cold: number; due_today: number; overdue: number; stale: number; converted: number };
  shown_total: number;
  rows: LeadRow[];
};
export type LeadFilters = {
  status?: string; service?: string; branch_id?: string; agent_id?: string; city_id?: string; q?: string; outcome?: string; stale?: string;
};

export async function getLeadOverview(filters: LeadFilters): Promise<LeadOverview> {
  const { data, error } = await (await client()).rpc("leads_overview", { p: filters });
  if (error) throw new Error(error.message);
  return data as LeadOverview;
}

export type LeadEvent = {
  action: "created" | "updated" | "status_changed" | "follow_up" | "reassigned" | "lost" | "converted" | "reopened";
  details: Record<string, unknown>; actor: string | null; occurred_at: string;
  follow_up: { method: "call" | "visit" | "message"; reached: boolean; comment: string; next_follow_up: string | null; status_after: string } | null;
};
export type LeadDetail = {
  id: string; lead_no: string; customer_kind: CustomerKind; full_name: string; business_name: string | null; phone: string;
  product_id: string | null; service: string; service_other: string | null; city_id: string; city: string; branch_id: string; branch: string;
  district_id: string; district: string; area: string; status: LeadStatus; outcome: LeadOutcome; next_follow_up: string | null;
  notes: string | null; existing_customer: boolean; agent_id: string; agent: string; created_at: string; last_activity_at: string;
  can_edit: boolean; events: LeadEvent[];
  stale: boolean; lost_reason: string | null; lost_at: string | null; converted_sale_id: string | null; converted_at: string | null;
  can_follow_up: boolean; can_reassign: boolean; can_reopen: boolean;
};

/** One lead with its history, or null when it does not exist or is outside the caller's scope. */
export async function getLead(id: string): Promise<LeadDetail | null> {
  const { data, error } = await (await client()).rpc("lead_get", { p_lead: id });
  if (error) throw new Error(error.message);
  return (data ?? null) as LeadDetail | null;
}

/** The agents in the caller's lead scope (Agent filter). */
export async function getLeadPeople(): Promise<Option[]> {
  const { data } = await (await client()).rpc("lead_people");
  return ((data ?? []) as { id: string; full_name: string }[]).map((p) => ({ id: p.id, name: p.full_name }));
}

export async function getLeadFilterOptions(): Promise<{ branches: Option[]; cities: Option[]; products: { id: string; code: string }[] }> {
  const supabase = await client();
  const [branches, cities, products] = await Promise.all([
    supabase.from("branches").select("id, name").eq("is_active", true).order("name"),
    supabase.from("cities").select("id, name").eq("is_active", true).order("name"),
    supabase.from("products").select("id, code").order("sort_order"),
  ]);
  return {
    branches: (branches.data ?? []) as Option[],
    cities: (cities.data ?? []) as Option[],
    products: (products.data ?? []) as { id: string; code: string }[],
  };
}

export type LostReason = { id: string; name: string; is_active: boolean };

export async function getLostReasons(): Promise<LostReason[]> {
  const { data } = await (await client()).from("lead_lost_reasons").select("id, name, is_active").order("sort_order");
  return (data ?? []) as LostReason[];
}

/* ---------------------------------------------------------------------------------------------------------------
 * L2 — follow-ups and outcomes (D-59, T-60)
 * ------------------------------------------------------------------------------------------------------------- */

/** Make today's "follow-up due" messages for the signed-in agent (once per lead per day). Never fails a page. */
export async function makeLeadReminders(): Promise<void> {
  try {
    await (await client()).rpc("lead_reminders_for_me");
  } catch {
    // Reminders are a convenience; the Leads page still shows what is due.
  }
}

/** The people an open lead may be moved to (Team Leader: their team · Super Admin: the lead's city). */
export async function getAssignableAgents(leadId: string): Promise<Option[]> {
  const { data, error } = await (await client()).rpc("lead_assignable_agents", { p_lead: leadId });
  if (error) return [];
  return ((data ?? []) as { id: string; full_name: string }[]).map((p) => ({ id: p.id, name: p.full_name }));
}

/* ---------------------------------------------------------------------------------------------------------------
 * L3 — the Lead Dashboard (D-59, T-61)
 * ------------------------------------------------------------------------------------------------------------- */

export type LeadPerf = { name: string; team?: string | null; city?: string; leads: number; hot: number; converted: number; overdue: number };
export type LeadDashboard = {
  from: string; to: string; year: boolean;
  tiles: { total: number; hot: number; potential: number; cold: number; converted: number; lost: number; open: number; due_today: number; overdue: number; stale: number };
  services: { label: string; n: number; other: boolean }[];
  trend: { key: string; n: number }[];
  agents: LeadPerf[];
  branches: LeadPerf[];
  cities: LeadPerf[];
  lost_reasons: { reason: string; n: number }[];
};

/** Leads registered in the period ('YYYY-MM' or 'YYYY') that the caller may see, with the breakdowns. */
export async function getLeadDashboard(p: Record<string, string>): Promise<LeadDashboard> {
  const { data, error } = await (await client()).rpc("lead_dashboard", { p });
  if (error) throw new Error(error.message);
  return data as LeadDashboard;
}
