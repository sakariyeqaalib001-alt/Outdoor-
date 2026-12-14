import type { AudienceGroup } from "@/lib/whatsapp-audiences";
import type { TemplateStatus } from "@/lib/whatsapp-templates";

/**
 * WhatsApp campaigns (W4, D-60, T-66): statuses, who is left out and why, and the sending-time rules. The database
 * (public.whatsapp_campaign_*) checks every rule again.
 */
export const CAMPAIGN_STATUSES = ["draft", "pending", "approved", "sending", "paused", "completed", "rejected", "cancelled"] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

/** Reasons a person is left out of a campaign, in the order the database checks them. */
export const CAMPAIGN_EXCLUSIONS = ["not_agreed", "opted_out", "no_number", "recent", "missing", "duplicate"] as const;
export type CampaignExclusion = (typeof CAMPAIGN_EXCLUSIONS)[number];

/** Each person's sending status (W5) and why someone was skipped just before their message. */
export const RECIPIENT_STATUSES = ["pending", "sending", "accepted", "sent", "delivered", "read", "failed", "skipped", "cancelled"] as const;
export type RecipientStatus = (typeof RECIPIENT_STATUSES)[number] | "left_out";
export const SKIP_REASONS = ["opted_out", "not_agreed", "recent", "renewed", "voucher_closed", "lead_closed", "record_gone"] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

/** The people list tabs on a campaign page. */
export const PEOPLE_TABS = ["all", "waiting", "sent", "problems", "left"] as const;
export type PeopleTab = (typeof PEOPLE_TABS)[number];

export type CampaignProgress = {
  waiting: number; accepted: number; sent: number; delivered: number; read: number; failed: number; skipped: number; cancelled: number;
  out: number; retrying: number;
};
export type SenderState = { state: "off" | "hours" | "limit" | "ok"; mode: string; daily_limit: number; used: number; left: number; next_free_at: string | null };
export type CampaignBlock = "scheduled" | "template_waiting" | "template_problem" | null;

/** Business-started conversations Meta allows per 24 hours before business verification (D-60). */
export const DAILY_LIMIT = 250;

/** Sending hours, East Africa Time (answer 4): from 08:00, before 20:00. */
export const SEND_FROM = "08:00";
export const SEND_UNTIL = "20:00";

export type CampaignSummary = {
  total: number;
  eligible: number;
  excluded: Record<CampaignExclusion, number>;
  sample: { name: string; phone: string; detail: string; vars: Record<string, string> }[];
};

export type CampaignTemplate = {
  id: string; name: string; audience: AudienceGroup | "all"; status: TemplateStatus; version: number; city_id: string | null;
  survey_project: string | null; header: string | null; body: string; footer: string | null;
};

/** Days needed at the daily limit (at least 1 when there is anyone). */
export const daysToSend = (n: number) => (n > 0 ? Math.ceil(n / DAILY_LIMIT) : 0);

/** "2026-12-20T09:00" typed in the form (East Africa Time) → an ISO time with +03:00. Empty → null. */
export function eatInputToIso(value: string): string | null {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ? `${value}:00+03:00` : null;
}

/** An ISO time → the form's "YYYY-MM-DDTHH:MM" in East Africa Time. */
export function isoToEatInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(new Date(iso).getTime() + 3 * 3_600_000);
  return d.toISOString().slice(0, 16);
}

/** Whether a typed time (East Africa Time) is inside the sending hours. */
export function insideSendingHours(value: string): boolean {
  const hhmm = value.slice(11, 16);
  return hhmm >= SEND_FROM && hhmm < SEND_UNTIL;
}
