import "server-only";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Agent performance and recognition (Phase 19, FR-PERF-01…04, SDD §14.4). Every figure comes from the
 * public.performance_* database functions, which check performance.read, keep to the caller's scope (D-56), rank Sales
 * Agents only (D-57) and freeze the ranking with payroll — nothing is ranked here.
 */

export type RecognitionTitle = "best_agent" | "hall_of_fame" | "champion";

export type LeaderRow = {
  agent_id: string; full_name: string; city: string | null; team: string | null; rank: number; eligible_units: number;
  eligible_revenue: number; band: string; is_best_agent: boolean; streak_months: number; title: RecognitionTitle | null; frozen: boolean;
};
export type TitleRow = {
  month: string; agent_id: string; full_name: string; city: string | null; eligible_units: number; streak_months: number; title: RecognitionTitle;
};
export type TopRow = { kind: "product" | "branch"; item_id: string; name: string; eligible_units: number; eligible_revenue: number };

async function client() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured");
  return supabase;
}

/** The month's leaderboard (frozen once its payroll is finalized, otherwise provisional), within the caller's scope. */
export async function getLeaderboard(month: string, cityId?: string): Promise<{ rows: LeaderRow[]; frozen: boolean }> {
  const { data, error } = await (await client()).rpc("performance_leaderboard", { p_month: month, p_city: cityId ?? null });
  if (error) throw new Error(error.message);
  const rows = ((data ?? []) as LeaderRow[]).map((r) => ({ ...r, eligible_revenue: Number(r.eligible_revenue) }));
  return { rows, frozen: rows[0]?.frozen ?? false };
}

/** Best Agent / Hall of Fame / Champion of each frozen month between two months (newest first). */
export async function getTitles(fromMonth: string, toMonth: string): Promise<TitleRow[]> {
  const { data, error } = await (await client()).rpc("performance_titles", { p_from: fromMonth, p_to: toMonth });
  if (error) throw new Error(error.message);
  return (data ?? []) as TitleRow[];
}

/** Top product and top branch by eligible units (tie: revenue) between two months. */
export async function getTops(fromMonth: string, toMonth: string, cityId?: string): Promise<{ product?: TopRow; branch?: TopRow }> {
  const { data, error } = await (await client()).rpc("performance_tops", { p_from: fromMonth, p_to: toMonth, p_city: cityId ?? null });
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as TopRow[];
  return { product: rows.find((r) => r.kind === "product"), branch: rows.find((r) => r.kind === "branch") };
}

/** Cities for the City filter. */
export async function getCities(): Promise<{ id: string; name: string }[]> {
  const { data } = await (await client()).from("cities").select("id, name").order("name");
  return (data ?? []) as { id: string; name: string }[];
}
