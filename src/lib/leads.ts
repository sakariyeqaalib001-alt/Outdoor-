import type { MessageKey } from "@/lib/i18n";

/**
 * Lead Management (D-59). Shapes and labels only — the database (public.lead_create / lead_update) checks every value,
 * the follow-up rules, the phone and who may do what.
 */
export const LEAD_STATUSES = ["hot", "potential", "cold"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export const LEAD_OUTCOMES = ["open", "converted", "lost"] as const;
export type LeadOutcome = (typeof LEAD_OUTCOMES)[number];
export const CUSTOMER_KINDS = ["individual", "business"] as const;
export const FOLLOW_UP_METHODS = ["call", "visit", "message"] as const;
export type FollowUpMethod = (typeof FOLLOW_UP_METHODS)[number];
export type CustomerKind = (typeof CUSTOMER_KINDS)[number];

/** Badge colours (brand status colours): Hot strong orange, Potential light orange, Cold blue. */
export const LEAD_STATUS_BADGE = { hot: "rejected", potential: "pending", cold: "onHold" } as const;
export const LEAD_OUTCOME_BADGE = { open: "active", converted: "approved", lost: "reversed" } as const;

/** Database error codes → the message shown on the form. */
export const LEAD_ERRORS: Record<string, MessageKey> = {
  LEAD_SUPER_ADMIN: "leads.errors.superAdmin",
  LEAD_NO_CITY: "leads.errors.noCity",
  LEAD_NAME: "leads.errors.name",
  LEAD_AREA: "leads.errors.area",
  LEAD_SERVICE: "leads.errors.service",
  LEAD_BRANCH: "leads.errors.branch",
  LEAD_DISTRICT: "leads.errors.district",
  LEAD_FOLLOW_UP_REQUIRED: "leads.errors.followUpRequired",
  LEAD_FOLLOW_UP_RANGE: "leads.errors.followUpRange",
  LEAD_CLOSED: "leads.errors.closed",
  LEAD_INVALID: "leads.errors.invalid",
  LEAD_REASON_NAME: "leads.errors.reasonName",
  LEAD_REASON_TAKEN: "leads.errors.reasonTaken",
  LEAD_COMMENT: "leads.errors.comment",
  LEAD_LOST_REASON: "leads.errors.lostReason",
  LEAD_REASON: "leads.errors.reason",
  LEAD_AGENT: "leads.errors.agent",
  LEAD_NOT_LOST: "leads.errors.notLost",
  LEAD_PHONE_OPEN: "leads.errors.phoneOpen",
  INVALID_PHONE: "leads.errors.phone",
  PHONE_PREFIX: "leads.errors.phonePrefix",
};

export function leadErrorKey(message: string | undefined): MessageKey {
  const code = Object.keys(LEAD_ERRORS).find((k) => message?.includes(k));
  return code ? LEAD_ERRORS[code] : message?.includes("not allowed") ? "leads.errors.notAllowed" : "users.errors.genericError";
}

/** The latest follow-up date allowed for a status (null = no limit), from today (YYYY-MM-DD, East Africa Time). */
export function followUpLimit(status: LeadStatus, today: string, days: { hot: number; potential: number }): string | null {
  if (status === "cold") return null;
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + (status === "hot" ? days.hot : days.potential));
  return d.toISOString().slice(0, 10);
}

/** "+252631234567" → "063 123 4567" for reading; other values unchanged. */
export function displayPhone(e164: string): string {
  if (!/^\+252\d{7,9}$/.test(e164)) return e164;
  const local = `0${e164.slice(4)}`;
  return `${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}`;
}
