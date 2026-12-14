/**
 * WhatsApp message templates (W2, D-60, T-64): the same rules as app.whatsapp_template_problem in the database, so the
 * form can show problems while typing. The database checks again on every save.
 */
export const AUDIENCES = ["expired", "survey", "lead", "voucher", "all"] as const;
export type Audience = (typeof AUDIENCES)[number];
export const TEMPLATE_LANGUAGES = ["en", "ar"] as const;
export const TEMPLATE_CATEGORIES = ["marketing", "utility"] as const;
export const TEMPLATE_STATUSES = ["draft", "pending", "approved", "rejected", "paused", "disabled"] as const;
export type TemplateStatus = (typeof TEMPLATE_STATUSES)[number];

/** The variables each group really has (the order they are offered in). */
export const TEMPLATE_VARIABLES: Record<Audience, string[]> = {
  expired: ["customer_name", "city", "branch_name", "product_name", "expiry_date", "support_contact"],
  survey: ["customer_name", "city", "survey_project", "support_contact"],
  lead: ["customer_name", "agent_name", "city", "branch_name", "product_name", "support_contact"],
  voucher: ["customer_name", "voucher_code", "campaign_name", "offer_description", "voucher_expiry_date", "city", "branch_name", "support_contact"],
  all: ["customer_name", "city", "support_contact"],
};

/** Sample values for the preview and for Meta's review (Meta needs an example for every variable). */
export const SAMPLE_VALUES: Record<string, string> = {
  customer_name: "Asha", city: "Hargeisa", branch_name: "HQ", product_name: "FTTH", expiry_date: "15/12/2026", agent_name: "Ahmed",
  survey_project: "Hargeisa Survey", voucher_code: "SG-7KQ4M-X2PHD", campaign_name: "December Offer", offer_description: "Pay 2 months, get 1 free",
  voucher_expiry_date: "31/12/2026", support_contact: "Call 063 400 0000",
};

export const STOP_FOOTER = "Reply STOP to stop these messages";

const VAR = /\{\{([a-z_]+)\}\}/g;

/** The variables used in a text, in order of first use. */
export function variablesIn(text: string): string[] {
  return [...new Set([...text.matchAll(VAR)].map((m) => m[1]))];
}

/** Fill the variables with sample (or real) values. */
export function fillVariables(text: string, values: Record<string, string>): string {
  return text.replace(VAR, (match, name: string) => values[name] ?? match);
}

export type TemplateDraft = { audience: Audience; category: string; header: string; body: string; footer: string };

/** The first problem with a template (a database error code) or null — mirrors app.whatsapp_template_problem. */
export function templateProblem(t: TemplateDraft): string | null {
  const body = t.body.trim();
  const header = t.header.trim();
  const footer = t.footer.trim();
  if (body.length === 0 || body.length > 1024) return "WA_TEMPLATE_BODY";
  if (header && (header.length > 60 || header.includes("{"))) return "WA_TEMPLATE_HEADER";
  if (footer && (footer.length > 60 || footer.includes("{"))) return "WA_TEMPLATE_FOOTER";
  if (t.category === "marketing" && !/stop/i.test(footer)) return "WA_TEMPLATE_STOP";
  const used = [...body.matchAll(VAR)].map((m) => m[1]);
  if (used.some((v) => !TEMPLATE_VARIABLES[t.audience].includes(v))) return "WA_TEMPLATE_VARIABLE";
  const opens = body.split("{{").length - 1;
  const closes = body.split("}}").length - 1;
  if (opens !== used.length || closes !== used.length) return "WA_TEMPLATE_VARIABLE";
  if (/^\{\{/.test(body) || /\}\}$/.test(body)) return "WA_TEMPLATE_EDGE";
  return null;
}

/** Meta's template name: lowercase letters, digits and underscores, unique (a version and a short random tail). */
export function metaTemplateName(name: string, version: number, random: string): string {
  const slug = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "template";
  return `${slug}_v${version}_${random.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 6)}`;
}

/** Meta's template status → ours. */
export function fromMetaStatus(status: string | undefined | null): TemplateStatus {
  switch ((status ?? "").toUpperCase()) {
    case "APPROVED":
      return "approved";
    case "REJECTED":
      return "rejected";
    case "PAUSED":
      return "paused";
    case "PENDING":
    case "IN_APPEAL":
      return "pending";
    default:
      return "disabled";
  }
}
