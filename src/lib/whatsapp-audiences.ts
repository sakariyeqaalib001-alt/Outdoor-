/**
 * WhatsApp audiences (W3, D-60, T-65): the four groups and the filters each one takes ("all of these" only). The
 * database (app.whatsapp_audience_candidates) checks every value again.
 */
export const AUDIENCE_GROUPS = ["expired", "survey", "lead", "voucher"] as const;
export type AudienceGroup = (typeof AUDIENCE_GROUPS)[number];

/** Survey questions offered as filters (when the survey asks them). */
export const SURVEY_FILTER_ROLES = ["internet", "oldCustomer", "provider"] as const;
export type SurveyFilterRole = (typeof SURVEY_FILTER_ROLES)[number];

export type AudienceFilters = {
  // expired
  city_id?: string; branch_id?: string; product_id?: string; customer_type?: string; reason?: string; days_min?: string; days_max?: string;
  // survey
  project?: string; crm?: string; roles?: Partial<Record<SurveyFilterRole, string>>;
  // lead
  agent_id?: string; district_id?: string; service?: string; status?: string; include_lost?: boolean; overdue_only?: boolean;
  // voucher
  campaign_id?: string; expires_within?: string;
  // shared
  from?: string; to?: string;
};

/** The keys each group may use (anything else is dropped before saving). */
export const GROUP_KEYS: Record<AudienceGroup, (keyof AudienceFilters)[]> = {
  expired: ["city_id", "branch_id", "product_id", "customer_type", "reason", "days_min", "days_max"],
  survey: ["project", "from", "to", "crm", "roles"],
  lead: ["agent_id", "city_id", "branch_id", "district_id", "service", "status", "include_lost", "from", "to", "overdue_only"],
  voucher: ["campaign_id", "agent_id", "city_id", "expires_within"],
};

/** Keep only this group's keys and drop empty values. */
export function cleanFilters(group: AudienceGroup, f: AudienceFilters): AudienceFilters {
  const out: AudienceFilters = {};
  for (const key of GROUP_KEYS[group]) {
    const v = f[key];
    if (v === undefined || v === null || v === "" || v === false) continue;
    if (key === "roles") {
      const roles = Object.fromEntries(Object.entries(v as Record<string, string>).filter(([r, val]) => (SURVEY_FILTER_ROLES as readonly string[]).includes(r) && val));
      if (Object.keys(roles).length) out.roles = roles;
      continue;
    }
    (out as Record<string, unknown>)[key] = v;
  }
  return out;
}

export type AudiencePreview = {
  total: number;
  eligible: number;
  excluded: { no_number: number; opted_out: number; not_agreed: number; duplicate: number };
  sample: { name: string; phone: string; detail: string }[];
};

export const EXCLUSION_REASONS = ["not_agreed", "opted_out", "no_number", "duplicate"] as const;
