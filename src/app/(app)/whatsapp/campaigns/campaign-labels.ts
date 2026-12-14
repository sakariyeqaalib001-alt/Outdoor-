import type { StatusKey } from "@/lib/brand";
import type { CampaignStatus } from "@/lib/whatsapp-campaigns";

/** Badge colour for each campaign status (always shown with its words, never colour alone). */
export const CAMPAIGN_BADGE: Record<CampaignStatus, StatusKey> = {
  draft: "reversed",
  pending: "pending",
  approved: "approved",
  rejected: "rejected",
  cancelled: "expire",
};
