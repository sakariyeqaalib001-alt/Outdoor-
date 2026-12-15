import type { MessageKey } from "@/lib/i18n";

/**
 * WhatsApp Customer Engagement (D-60, T-63): shared names for the settings, the Meta call log and opt-outs.
 * Meta's official WhatsApp Cloud API; the keys stay in the server environment (never the database or the browser).
 */
export const WHATSAPP_MODES = ["off", "test", "live"] as const;
export type WhatsAppMode = (typeof WHATSAPP_MODES)[number];

export const OPT_OUT_REASONS = ["customer_asked", "wrong_number", "other"] as const; // stop_reply is added by the system (W5 webhook)
export type OptOutReason = (typeof OPT_OUT_REASONS)[number] | "stop_reply";

export const ERROR_CATEGORIES = [
  "auth", "rate_limit", "invalid_number", "template", "recipient_not_allowed", "policy", "network", "timeout", "not_configured", "provider", "unknown",
] as const;
export type ErrorCategory = (typeof ERROR_CATEGORIES)[number];

/**
 * Sort a failed Meta call into a category the Super Admin can act on (Graph API error codes). Unknown codes stay
 * "provider" (Meta answered with an error) or "unknown".
 */
export function classifyMetaError(httpStatus: number | null, code: number | null): ErrorCategory {
  if (code !== null) {
    if ([0, 10, 102, 190, 200, 3, 33].includes(code) || (code >= 200 && code <= 299)) return "auth";
    if ([4, 80007, 130429, 131048, 131056].includes(code)) return "rate_limit";
    if (code === 131030) return "recipient_not_allowed";
    if (code === 131026 || code === 131021) return "invalid_number";
    if (code >= 132000 && code <= 132999) return "template";
    if ([368, 130497, 131031, 131047, 131049].includes(code)) return "policy";
    return "provider";
  }
  if (httpStatus === 401 || httpStatus === 403) return "auth";
  if (httpStatus === 429) return "rate_limit";
  if (httpStatus !== null) return "provider";
  return "unknown";
}

/** "+252634000001" → "252634000001": Meta takes the number with its country code and no plus sign. */
export const metaNumber = (e164: string) => e164.replace(/^\+/, "");

/** Database error codes → messages. */
export const WHATSAPP_ERRORS: Record<string, MessageKey> = {
  WA_MODE: "whatsapp.errors.mode",
  WA_TEST_NUMBERS: "whatsapp.errors.testNumbers",
  WA_SUPPORT: "whatsapp.errors.support",
  WA_REASON: "whatsapp.errors.reason",
  WA_NOTE: "whatsapp.errors.note",
  WA_ALREADY_OPTED_OUT: "whatsapp.errors.alreadyOptedOut",
  WA_REMOVE_REASON: "whatsapp.errors.removeReason",
  WA_NOT_FOUND: "whatsapp.errors.notFound",
  WA_TEMPLATE_NAME: "whatsapp.templates.errors.name",
  WA_TEMPLATE_AUDIENCE: "whatsapp.templates.errors.audience",
  WA_TEMPLATE_CATEGORY: "whatsapp.templates.errors.category",
  WA_TEMPLATE_LANGUAGE: "whatsapp.templates.errors.language",
  WA_TEMPLATE_PLACE: "whatsapp.templates.errors.place",
  WA_TEMPLATE_BODY: "whatsapp.templates.errors.body",
  WA_TEMPLATE_HEADER: "whatsapp.templates.errors.header",
  WA_TEMPLATE_FOOTER: "whatsapp.templates.errors.footer",
  WA_TEMPLATE_STOP: "whatsapp.templates.errors.stop",
  WA_TEMPLATE_VARIABLE: "whatsapp.templates.errors.variable",
  WA_TEMPLATE_EDGE: "whatsapp.templates.errors.edge",
  WA_TEMPLATE_LOCKED: "whatsapp.templates.errors.locked",
  WA_TEMPLATE_NOT_APPROVED: "whatsapp.templates.errors.notApproved",
  WA_TEMPLATE_STATUS: "whatsapp.templates.errors.status",
  WA_AUDIENCE_FILTER: "whatsapp.audiences.errors.filter",
  WA_AUDIENCE_SURVEY: "whatsapp.audiences.errors.survey",
  WA_AUDIENCE_GROUP: "whatsapp.audiences.errors.group",
  WA_AUDIENCE_NAME: "whatsapp.audiences.errors.name",
  // Longer codes first: the first code found in the message wins.
  WA_CAMPAIGN_TEMPLATE_STATUS: "whatsapp.campaigns.errors.templateStatus",
  WA_CAMPAIGN_TEMPLATE_PLACE: "whatsapp.campaigns.errors.templatePlace",
  WA_CAMPAIGN_TEMPLATE_WAITING: "whatsapp.campaigns.errors.templateWaiting",
  WA_CAMPAIGN_TEMPLATE: "whatsapp.campaigns.errors.template",
  WA_CAMPAIGN_TIME_PASSED: "whatsapp.campaigns.errors.timePassed",
  WA_CAMPAIGN_TIME: "whatsapp.campaigns.errors.time",
  WA_CAMPAIGN_NAME: "whatsapp.campaigns.errors.name",
  WA_CAMPAIGN_INPUT: "whatsapp.campaigns.errors.input",
  WA_CAMPAIGN_AUDIENCE: "whatsapp.campaigns.errors.audience",
  WA_CAMPAIGN_LOCKED: "whatsapp.campaigns.errors.locked",
  WA_CAMPAIGN_STATE: "whatsapp.campaigns.errors.state",
  WA_CAMPAIGN_EMPTY: "whatsapp.campaigns.errors.empty",
  WA_CAMPAIGN_SELF: "whatsapp.campaigns.errors.self",
  WA_CAMPAIGN_REASON: "whatsapp.campaigns.errors.reason",
  WA_TEST_OFF: "whatsapp.campaigns.errors.testOff",
  WA_INBOX_TAKE_FIRST: "whatsapp.inbox.errors.takeFirst",
  WA_INBOX_TAKEN: "whatsapp.inbox.errors.taken",
  WA_INBOX_TAB: "whatsapp.inbox.errors.tab",
  WA_INBOX_STATUS: "whatsapp.inbox.errors.status",
  WA_INBOX_PERSON: "whatsapp.inbox.errors.person",
  WA_INBOX_NOTE: "whatsapp.inbox.errors.note",
  WA_INBOX_TEXT: "whatsapp.inbox.errors.text",
  WA_INBOX_NOT_YOURS: "whatsapp.inbox.errors.notYours",
  WA_INBOX_WINDOW: "whatsapp.inbox.errors.window",
  WA_INBOX_PHONE: "whatsapp.inbox.errors.phone",
  WA_DAILY_LIMIT: "whatsapp.errors.dailyLimit",
  INVALID_PHONE: "whatsapp.errors.phone",
  PHONE_PREFIX: "whatsapp.errors.phone",
  "not allowed": "whatsapp.errors.notAllowed",
};

export function whatsappErrorKey(message: string | undefined): MessageKey {
  const key = Object.keys(WHATSAPP_ERRORS).find((k) => message?.includes(k));
  return key ? WHATSAPP_ERRORS[key] : "users.errors.genericError";
}
