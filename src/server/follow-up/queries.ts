import "server-only";
import type { FollowUpCounts, FollowUpOutcome, FollowUpState } from "@/lib/follow-up";
import { filterPayload, type Filters } from "@/lib/dashboard";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Follow-up reads (Phase 13). The lists come from public.follow_up_list / follow_up_overdue, which check followup.read
 * and return the due-list fields only (FR-FUP-02); the Follow-up Team cannot read the table itself.
 */

async function client() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured");
  return supabase;
}

export type FollowUpRow = {
  id: string;
  due_month: string;
  sale_month: string;
  customer_name: string;
  index_number: string | null;
  phone: string | null;
  branch: string;
  city: string;
  customer_type: "new" | "retention";
  outcome: FollowUpOutcome | null;
  note: string | null;
  completed_by: string | null;
  completed_at: string | null;
  state: FollowUpState;
};

/** Create any due items not created yet (safe to repeat; FR-FUP-07). Failures are logged and the page still opens. */
export async function refreshFollowUps(): Promise<void> {
  const { error } = await (await client()).rpc("follow_ups_refresh");
  if (error) console.error(`[follow-up] refresh failed: ${error.message}`);
}

/** Items due in one month (first day of the month, e.g. 2026-12-01), or in every month when null (D-44). */
export async function listFollowUps(dueMonth: string | null): Promise<FollowUpRow[]> {
  const { data, error } = await (await client()).rpc("follow_up_list", { p_due_month: dueMonth });
  if (error) throw new Error(error.message);
  return (data ?? []) as FollowUpRow[];
}

/** Items still without an outcome after their due month (Not Reviewed, FR-FUP-06). */
export async function listOverdue(): Promise<FollowUpRow[]> {
  const { data, error } = await (await client()).rpc("follow_up_overdue");
  if (error) throw new Error(error.message);
  return (data ?? []) as FollowUpRow[];
}

export type FollowUpFigure = FollowUpCounts & { due_month: string; customer_type: "new" | "retention" };

/** Dashboard outcome counts in the caller's dashboard.read scope and filters (FR-FUP-04). */
export async function getFollowUpFigures(filters: Filters): Promise<FollowUpFigure[]> {
  const { data, error } = await (await client()).rpc("dashboard_follow_up", { p: filterPayload(filters) });
  if (error) throw new Error(error.message);
  return (data ?? []) as FollowUpFigure[];
}
