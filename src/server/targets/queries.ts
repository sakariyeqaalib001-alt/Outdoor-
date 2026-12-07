import "server-only";
import type { TargetKpi, TargetScope } from "@/lib/targets";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Targets and bands (Phase 14). Everything comes from database functions that apply the eligible-sale rule and the
 * caller's targets.read scope (own / team / all); nothing is counted here.
 */

async function client() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured");
  return supabase;
}

export type TargetRow = {
  id: string;
  scope: TargetScope;
  agent_id: string | null;
  agent_name: string | null;
  team_id: string | null;
  team_name: string | null;
  kpi: TargetKpi;
  period_start: string;
  period_end: string;
  target_value: number;
  achieved: number;
  note: string | null;
};

export type BandRow = {
  agent_id: string;
  full_name: string;
  team_name: string | null;
  is_active: boolean;
  units: number;
  revenue: number;
  new_units: number;
  retention_units: number;
  on_hold_units: number;
  band: "target_met" | "baseline" | "underperforming";
  units_target: number | null;
};

export type PerformanceSettings = { target_units: number; baseline_units: number; current_month: string };

/** Targets whose period includes the month, with achievement over the whole period. */
export async function listTargetProgress(month: string): Promise<TargetRow[]> {
  const { data, error } = await (await client()).rpc("target_progress", { p_month: month });
  if (error) throw new Error(error.message);
  return ((data ?? []) as TargetRow[]).map((r) => ({ ...r, target_value: Number(r.target_value), achieved: Number(r.achieved) }));
}

/** The month's eligible units, band and personal units target per agent / Team Leader in scope. */
export async function listBands(month: string): Promise<BandRow[]> {
  const { data, error } = await (await client()).rpc("agent_month_bands", { p_month: month });
  if (error) throw new Error(error.message);
  return ((data ?? []) as BandRow[]).map((r) => ({
    ...r,
    revenue: Number(r.revenue),
    units_target: r.units_target === null ? null : Number(r.units_target),
  }));
}

export async function getPerformanceSettings(): Promise<PerformanceSettings> {
  const { data, error } = await (await client()).rpc("performance_settings");
  if (error) throw new Error(error.message);
  return data as PerformanceSettings;
}

export type Owner = { id: string; name: string };

/** Super Admin form lists: active Sales Agents / Team Leaders and active teams. */
export async function getTargetOwners(): Promise<{ people: Owner[]; teams: Owner[] }> {
  const supabase = await client();
  const [roles, teams] = await Promise.all([
    supabase.from("user_roles").select("user_id, user_profiles!inner(full_name, is_active)").in("role_key", ["agent", "team_leader"]),
    supabase.from("teams").select("id, name").eq("is_active", true).order("name"),
  ]);
  const seen = new Map<string, string>();
  for (const r of (roles.data ?? []) as unknown as { user_id: string; user_profiles: { full_name: string; is_active: boolean } }[]) {
    if (r.user_profiles.is_active) seen.set(r.user_id, r.user_profiles.full_name);
  }
  return {
    people: [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    teams: ((teams.data ?? []) as { id: string; name: string }[]).map((t) => ({ id: t.id, name: t.name })),
  };
}

/** Personal one-month units targets of the people on the dashboard (D-42), as a map user → target. */
export async function getDashboardUnitTargets(month: string): Promise<Map<string, number>> {
  const { data, error } = await (await client()).rpc("dashboard_unit_targets", { p_month: month });
  if (error) throw new Error(error.message);
  return new Map(((data ?? []) as { user_id: string; units_target: number | string }[]).map((r) => [r.user_id, Number(r.units_target)]));
}

export type BandLimits = { target: number; baseline: number };

/** Each person's band values for a month (D-46: their pay rule; Settings when they have none). Empty map when not allowed. */
export async function getPersonBands(month: string): Promise<Map<string, BandLimits>> {
  const { data, error } = await (await client()).rpc("dashboard_person_bands", { p_month: month });
  if (error) return new Map();
  return new Map(((data ?? []) as { user_id: string; band_target: number; band_baseline: number }[]).map((r) => [r.user_id, { target: r.band_target, baseline: r.band_baseline }]));
}
