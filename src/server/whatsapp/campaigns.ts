import "server-only";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { AudienceGroup } from "@/lib/whatsapp-audiences";
import type {
  CampaignBlock, CampaignExclusion, CampaignProgress, CampaignStatus, CampaignSummary, CampaignTemplate, PeopleTab, RecipientStatus, SenderState, SkipReason,
} from "@/lib/whatsapp-campaigns";
import type { TemplateStatus } from "@/lib/whatsapp-templates";

/**
 * WhatsApp campaigns (W4, D-60, T-66): reads through database functions that check whatsapp.campaigns /
 * whatsapp.campaigns_approve (names are joined there, so Marketing needs no wider access).
 */
async function client() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured");
  return supabase;
}

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await (await client()).rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export type CampaignListRow = {
  id: string; name: string; audience: AudienceGroup; audience_name: string; template_name: string; template_status: TemplateStatus;
  send_at: string | null; status: CampaignStatus; eligible_count: number | null; created_by: string; submitted_by: string | null;
  created_by_name: string | null; updated_at: string; sent_count: number;
};

export const listCampaigns = () => rpc<CampaignListRow[]>("whatsapp_campaign_list");

export type CampaignEvent = { id: string; action: string; details: Record<string, unknown>; occurred_at: string; actor: string | null };
export type CampaignDetail = {
  campaign: {
    id: string; name: string; audience_id: string; audience: AudienceGroup; template_id: string; send_at: string | null; status: CampaignStatus;
    eligible_count: number | null; excluded: Record<CampaignExclusion, number> | null; submitted_at: string | null; decided_at: string | null;
    reject_reason: string | null; cancelled_at: string | null; cancel_reason: string | null; copied_from: string | null; created_by: string;
    submitted_by: string | null; created_at: string; updated_at: string; audience_name: string; audience_active: boolean;
    created_by_name: string | null; submitted_by_name: string | null; decided_by_name: string | null; cancelled_by_name: string | null;
    started_at: string | null; completed_at: string | null; paused_at: string | null; pause_reason: "manual" | "template" | null; paused_by_name: string | null;
  };
  template: { id: string; name: string; status: TemplateStatus; is_active: boolean; category: "marketing" | "utility"; language: "en" | "ar";
    header: string | null; body: string; footer: string | null };
  events: CampaignEvent[];
  progress: CampaignProgress;
  block: CampaignBlock;
  sender: SenderState;
};

export const getCampaign = (id: string) => rpc<CampaignDetail | null>("whatsapp_campaign_get", { p_id: id });

export type CampaignOptions = { audiences: { id: string; name: string; audience: AudienceGroup }[]; templates: CampaignTemplate[] };
export const getCampaignOptions = () => rpc<CampaignOptions>("whatsapp_campaign_options");

export const previewCampaign = (audience: string, template: string) =>
  rpc<CampaignSummary>("whatsapp_campaign_preview", { p_audience: audience, p_template: template });

/** A campaign that is not approved yet, counted now. */
export const countCampaign = (id: string) => rpc<CampaignSummary>("whatsapp_campaign_count", { p_id: id });

export type Recipient = {
  id: string; full_name: string; phone: string | null; detail: string | null; excluded: CampaignExclusion | null; status: RecipientStatus;
  vars: Record<string, string>; status_at: string | null; error_category: string | null; skip_reason: SkipReason | null; attempts: number;
  next_try_at: string | null;
};

const TAB_STATUSES: Record<Exclude<PeopleTab, "all" | "left">, RecipientStatus[]> = {
  waiting: ["pending", "sending"],
  sent: ["accepted", "sent", "delivered", "read"],
  problems: ["failed", "skipped", "cancelled"],
};

/** The fixed list of an approved campaign, by tab: everyone to be messaged, waiting, sent, problems, or left out. */
export async function listRecipients(id: string, tab: PeopleTab, limit = 500): Promise<{ rows: Recipient[]; count: number }> {
  let q = (await client()).from("whatsapp_campaign_recipients")
    .select("id, full_name, phone, detail, excluded, status, vars, status_at, error_category, skip_reason, attempts, next_try_at", { count: "exact" })
    .eq("campaign_id", id).order("full_name").limit(limit);
  q = tab === "left" ? q.not("excluded", "is", null) : q.is("excluded", null);
  if (tab !== "all" && tab !== "left") q = q.in("status", TAB_STATUSES[tab]);
  const { data, error, count } = await q;
  if (error) throw new Error(error.message);
  return { rows: (data ?? []) as Recipient[], count: count ?? 0 };
}

/** The signed-in user's id (to hide Approve / Reject on one's own campaigns; the database refuses them anyway). */
export async function myUserId(): Promise<string | null> {
  const { data } = await (await client()).auth.getClaims();
  return (data?.claims as { sub?: string } | undefined)?.sub ?? null;
}
