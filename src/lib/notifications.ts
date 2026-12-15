import { t, type MessageKey } from "@/lib/i18n";

/** In-app notifications (SDD §18): text and link for each kind. */
export const NOTIFICATION_KINDS = [
  "sale_pending",
  "sale_approved",
  "sale_rejected",
  "switch_pending",
  "switch_approved",
  "switch_rejected",
  "stock_to_accept",
  "audit_alert",
  "audit_case_assigned",
  "refund_pending",
  "refund_approved",
  "refund_rejected",
  "refund_return",
  "leave_pending",
  "leave_approved",
  "leave_rejected",
  "leave_cancelled",
  "voucher_redeemed",
  "lead_follow_up_due",
  "lead_converted",
  "lead_assigned",
  "wa_campaign_pending",
  "wa_campaign_approved",
  "wa_campaign_rejected",
  "wa_campaign_completed",
  "wa_campaign_paused",
  "wa_inbox_message",
  "wa_inbox_assigned",
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export function notificationText(kind: string, data: Record<string, string>): string {
  if (!(NOTIFICATION_KINDS as readonly string[]).includes(kind)) return kind;
  return t(`notifications.kinds.${kind}` as MessageKey, {
    agent: data.agent ?? "—",
    customer: data.customer ?? "—",
    reason: data.reason ?? "",
    rule: data.rule_name ?? data.rule ?? "—",
    caseNo: data.case_no ?? "?",
    code: data.code ?? "—",
    branch: data.branch ?? "—",
    deadline: data.deadline ?? "—",
    days: data.days ?? "?",
    leadNo: data.lead_no ?? "—",
    campaign: data.campaign ?? "—",
    leaveType: data.type && ["annual", "sick", "maternity"].includes(data.type) ? t(`leave.types.${data.type}` as MessageKey) : "—",
  });
}

export function notificationLink(kind: string, entityId: string): string {
  if (kind === "sale_pending" || kind === "switch_pending") return "/approvals";
  if (kind === "sale_approved" || kind === "sale_rejected") return `/sales/${entityId}`;
  if (kind === "switch_approved" || kind === "switch_rejected") return "/switches";
  if (kind === "stock_to_accept") return "/stock";
  if (kind === "audit_alert" || kind === "audit_case_assigned") return `/audit/cases/${entityId}`;
  if (kind === "refund_return") return "/stock/returns";
  if (kind.startsWith("refund_")) return "/refunds";
  if (kind.startsWith("leave_")) return "/leave";
  if (kind === "voucher_redeemed") return "/vouchers/mine";
  if (kind.startsWith("lead_")) return `/leads/${entityId}`;
  if (kind.startsWith("wa_campaign_")) return `/whatsapp/campaigns/${entityId}`;
  if (kind.startsWith("wa_inbox_")) return `/whatsapp/inbox?tab=mine&c=${entityId}`;
  return "/";
}
