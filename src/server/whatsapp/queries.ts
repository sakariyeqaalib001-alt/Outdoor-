import "server-only";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { WhatsAppMode } from "@/lib/whatsapp";
import type { SenderState } from "@/lib/whatsapp-campaigns";
import { appLink } from "@/server/email/provider";
import { whatsappKeyStatus } from "./meta";

/** WhatsApp W1 reads (D-60). Row Level Security decides who sees what; these only shape the rows. */
async function client() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured");
  return supabase;
}

export type WhatsAppConfig = {
  mode: WhatsAppMode;
  test_numbers: string[];
  support_contact: string | null;
  last_check_at: string | null;
  last_check_ok: boolean | null;
  last_check: { display_phone_number?: string; verified_name?: string; name_status?: string; quality_rating?: string; messaging_limit?: string } | null;
  last_ok_at: string | null;
  last_failed_at: string | null;
  daily_limit: number;
  last_status_at: string | null;
};
export type SenderOverview = SenderState & { last_status_at: string | null; sending: number };
export type ApiLogRow = {
  id: string; occurred_at: string; operation: string; ok: boolean; http_status: number | null; error_category: string | null;
  error_code: string | null; meta_message_id: string | null; actor: string | null;
};

export async function getWhatsAppSettings(): Promise<{
  config: WhatsAppConfig | null; log: ApiLogRow[]; keys: ReturnType<typeof whatsappKeyStatus>; sender: SenderOverview | null; webhookUrl: string;
}> {
  const supabase = await client();
  const [config, log, sender] = await Promise.all([
    supabase.from("whatsapp_config")
      .select("mode, test_numbers, support_contact, last_check_at, last_check_ok, last_check, last_ok_at, last_failed_at, daily_limit, last_status_at").maybeSingle(),
    supabase.from("whatsapp_api_log")
      .select("id, occurred_at, operation, ok, http_status, error_category, error_code, meta_message_id, user_profiles(full_name)")
      .order("occurred_at", { ascending: false }).limit(20),
    supabase.rpc("whatsapp_sender_overview"),
  ]);
  return {
    config: (config.data ?? null) as WhatsAppConfig | null,
    log: ((log.data ?? []) as unknown as (Omit<ApiLogRow, "actor"> & { user_profiles: { full_name: string } | null })[]).map((r) => ({
      ...r, actor: r.user_profiles?.full_name ?? null,
    })),
    keys: whatsappKeyStatus(),
    sender: (sender.data ?? null) as SenderOverview | null,
    webhookUrl: appLink("/api/whatsapp/webhook"),
  };
}

export type OptOutRow = {
  id: string; phone: string; reason: string; note: string | null; added_by: string | null; added_at: string;
  removed_at: string | null; removed_by: string | null; removed_reason: string | null;
};

export async function getOptOuts(q: string, removed: boolean): Promise<OptOutRow[]> {
  const { data, error } = await (await client()).rpc("whatsapp_opt_outs_list", { p_q: q, p_removed: removed });
  if (error) throw new Error(error.message);
  return (data ?? []) as OptOutRow[];
}

/** The answers for many records of one kind (e.g. the My Vouchers list): id → agreed. */
export async function getConsents(source: "sale" | "lead" | "voucher" | "follow_up", ids: string[]): Promise<Map<string, boolean>> {
  if (ids.length === 0) return new Map();
  const { data } = await (await client()).rpc("whatsapp_consents_for", { p_source: source, p_ids: ids });
  return new Map(((data ?? []) as { source_id: string; agreed: boolean }[]).map((r) => [r.source_id, r.agreed]));
}

/** The WhatsApp answer kept on a sale, lead or handed-out voucher: true, false or null (not asked). */
export async function getConsent(source: "sale" | "lead" | "voucher", id: string): Promise<boolean | null> {
  const { data } = await (await client()).rpc("whatsapp_consent_get", { p_source: source, p_id: id });
  return typeof data === "boolean" ? data : null;
}
