import type { StatusKey } from "@/lib/brand";
import type { TemplateStatus } from "@/lib/whatsapp-templates";

/** Badge colour for each template status (always shown with its words, never colour alone). */
export const TEMPLATE_BADGE: Record<TemplateStatus, StatusKey> = {
  draft: "reversed",
  pending: "pending",
  approved: "approved",
  rejected: "rejected",
  paused: "expire",
  disabled: "expire",
};
