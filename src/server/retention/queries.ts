import "server-only";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Data retention (Phase 20 P20-2, D-28, T-72). The database holds the rules and does the work; nothing is counted or
 * removed here.
 */
export type RetentionRule = {
  key: string;
  keep: string | null; // "7 years", "90 days", "2 years", "1 year" or null (for ever / as KoboToolbox keeps it)
  basis: "created" | "after_leaving" | "kobo" | "forever";
  action: "review" | "delete" | "clear_text" | "keep" | "mirror";
  oldest: string | null;
  due: number;
};
export type RetentionRun = { ran_on: string; ran_at: string; counts: Record<string, number> };
export type RetentionStatus = { rules: RetentionRule[]; runs: RetentionRun[] };

/** Today's automatic clean-up, the first time anyone opens a page each day (owner Q2). Never fails a page. */
export async function runDailyRetention(): Promise<void> {
  try {
    const supabase = await createSupabaseServerClient();
    await supabase?.rpc("retention_daily");
  } catch {
    // The clean-up runs again on the next page; nothing depends on it.
  }
}

/** Settings → Data Retention (settings.manage). */
export async function getRetentionStatus(): Promise<RetentionStatus> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured");
  const { data, error } = await supabase.rpc("retention_status");
  if (error) throw new Error(error.message);
  return data as RetentionStatus;
}
