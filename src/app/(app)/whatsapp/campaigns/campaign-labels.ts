import type { StatusKey } from "@/lib/brand";
import type { CampaignStatus, RecipientStatus } from "@/lib/whatsapp-campaigns";

/** Badge colour for each campaign status (always shown with its words, never colour alone). */
export const CAMPAIGN_BADGE: Record<CampaignStatus, StatusKey> = {
  draft: "reversed",
  pending: "pending",
  approved: "approved",
  sending: "active",
  paused: "onHold",
  completed: "approved",
  rejected: "rejected",
  cancelled: "expire",
};

/** Badge colour for each person's sending status. */
export const RECIPIENT_BADGE: Record<RecipientStatus, StatusKey> = {
  pending: "pending",
  sending: "pending",
  accepted: "active",
  sent: "active",
  delivered: "approved",
  read: "approved",
  failed: "rejected",
  skipped: "expire",
  cancelled: "reversed",
  left_out: "reversed",
};
