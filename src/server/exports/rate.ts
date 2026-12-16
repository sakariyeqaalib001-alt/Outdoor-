import "server-only";
import type { createSupabaseServerClient } from "@/lib/supabase/server";

type Client = NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>;

/**
 * Download rate limit (P20-1, T-71): at most 30 downloads per person in 10 minutes. Asked before any work, only to
 * save that work: the database enforces the limit when the download is logged (EXPORT_RATE_LIMIT trigger), so if this
 * check itself fails (e.g. the code reached a site before its SQL), the download goes on and the trigger decides.
 */
export async function exportAllowed(supabase: Client): Promise<boolean> {
  const { data, error } = await supabase.rpc("export_rate_check");
  return error ? true : data === true;
}

export const rateLimited = () =>
  Response.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": "600", "Cache-Control": "no-store" } });

export const isRateLimitError = (message: string | undefined) => (message ?? "").includes("EXPORT_RATE_LIMIT");
