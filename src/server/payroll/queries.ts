import "server-only";
import type { IncentiveMode, PayRule, RunStatus } from "@/lib/payroll";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Payroll reads (Phase 16). RLS decides: Finance / Auditor / Super Admin all lines; agents their own finalized lines. */
async function client() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured");
  return supabase;
}

export type Run = {
  id: string; month: string; status: RunStatus; calculated_at: string | null; reviewed_at: string | null; finalized_at: string | null;
  settings: { cutoff_day?: number };
};

export type Line = {
  id: string; user_id: string; line_no: number; full_name: string; group_name: string | null; pay_rule: PayRule | null;
  incentive_mode: IncentiveMode | null; threshold: number | null; rate: number | null; pays_salary: boolean; base_full: number | null;
  days_worked: number | null; base_salary: number | null; ftta: number; fttb: number; ftth: number; lte: number; grand_total: number;
  new_units: number; retention_units: number; revenue: number; incentive: number; adjustments: number; gross: number;
  zaad_number: string | null; on_hold: boolean; mismatch: boolean; missing_profile: boolean; zaad_invalid: boolean;
};

export type Adjustment = { id: string; user_id: string; original_month: string; units_delta: number; revenue_delta: number; amount: number; reason: string };

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export async function getRun(month: string): Promise<Run | null> {
  const { data } = await (await client()).from("payroll_runs").select("id, month, status, calculated_at, reviewed_at, finalized_at, settings").eq("month", month).maybeSingle();
  return (data as Run | null) ?? null;
}

export async function getLines(runId: string): Promise<Line[]> {
  const { data, error } = await (await client()).from("payroll_lines").select("*").eq("run_id", runId).order("line_no");
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    ...(r as Line), rate: num(r.rate), base_full: num(r.base_full), base_salary: num(r.base_salary), revenue: Number(r.revenue),
    incentive: Number(r.incentive), adjustments: Number(r.adjustments), gross: Number(r.gross),
  }));
}

export async function getAdjustments(runId: string): Promise<Adjustment[]> {
  const { data } = await (await client()).from("payroll_adjustments").select("id, user_id, original_month, units_delta, revenue_delta, amount, reason").eq("run_id", runId);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({ ...(r as Adjustment), revenue_delta: Number(r.revenue_delta), amount: Number(r.amount) }));
}

/** An agent's own finalized lines (payslips), newest first. */
export async function getMyLines(userId: string): Promise<(Line & { month: string })[]> {
  const { data } = await (await client()).from("payroll_lines").select("*, payroll_runs!inner(month, status)").eq("user_id", userId).eq("payroll_runs.status", "finalized");
  return ((data ?? []) as Record<string, unknown>[])
    .map((r) => ({ ...(r as Line), month: (r.payroll_runs as { month: string }).month, base_salary: num(r.base_salary), revenue: Number(r.revenue), incentive: Number(r.incentive), adjustments: Number(r.adjustments), gross: Number(r.gross) }))
    .sort((a, b) => b.month.localeCompare(a.month));
}

export type RuleVersion = {
  id: string; code: PayRule; effective_month: string; pays_salary: boolean; base_salary: number; incentive_mode: IncentiveMode; threshold: number;
  rate: number; band_target: number; band_baseline: number;
};

export async function getRules(): Promise<RuleVersion[]> {
  const { data } = await (await client()).from("pay_rules").select("*").order("code").order("effective_month", { ascending: false });
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({ ...(r as RuleVersion), base_salary: Number(r.base_salary), rate: Number(r.rate) }));
}

export type Group = { id: string; name: string; sort_order: number; is_active: boolean };

export async function getGroups(): Promise<Group[]> {
  const { data } = await (await client()).from("payroll_groups").select("id, name, sort_order, is_active").order("sort_order");
  return (data ?? []) as Group[];
}

export type PayrollPerson = {
  user_id: string; full_name: string; employment_type: string; is_active: boolean; start_date: string; end_date: string | null; roles: string[];
  profile_id: string | null; effective_month: string | null; pay_rule: PayRule | null; group_id: string | null; group_name: string | null;
  base_salary: number | null; zaad_number: string | null; sort_position: number | null; note: string | null;
};

export async function getPayrollPeople(month: string): Promise<PayrollPerson[]> {
  const { data, error } = await (await client()).rpc("payroll_people", { p_month: month });
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({ ...(r as PayrollPerson), base_salary: num(r.base_salary) }));
}
