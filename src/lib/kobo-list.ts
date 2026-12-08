import { leadLists, listFilter, type Condition, type LeadList, type Role, type SurveyModel } from "./kobo-model";
import { periodRange, surveyPeriod, type SurveyPeriod } from "./kobo-period";

/**
 * Filters of the survey submissions list, leads list and their exports (Phase 18b) — read from the page address, so a
 * filtered list can be bookmarked and exported exactly as shown. Values are checked against the survey's own choices.
 */
export const FILTER_ROLES: Role[] = ["district", "zone", "branch", "customerType", "businessType", "internet", "status", "provider", "service", "offer", "enumerator"];
export const QUALITY = ["bad_phone", "dup_phone", "no_gps", "old_version"] as const;
export type QualityKey = (typeof QUALITY)[number];

export type ListQuery = {
  period: SurveyPeriod;
  search: string;
  roles: Partial<Record<Role, string>>;
  includeTest: boolean;
  includeDeleted: boolean;
  quality: QualityKey | null;
  page: number;
  lead: LeadList["key"] | null;
};

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export function parseListQuery(model: SurveyModel, sp: Params): ListQuery {
  const roles: Partial<Record<Role, string>> = {};
  for (const role of FILTER_ROLES) {
    const v = one(sp[`f_${role}`]);
    const info = model.roles[role];
    if (v && info && (info.choices.size === 0 ? v.length <= 200 : info.choices.has(v))) roles[role] = v;
  }
  const quality = one(sp.quality);
  const lead = one(sp.list);
  const lists = leadLists(model).map((l) => l.key);
  return {
    period: surveyPeriod(one(sp.period)),
    search: one(sp.q).trim().slice(0, 100),
    roles,
    includeTest: one(sp.test) === "1",
    includeDeleted: one(sp.deleted) === "1",
    quality: (QUALITY as readonly string[]).includes(quality) ? (quality as QualityKey) : null,
    page: Math.max(1, Math.min(10_000, Number.parseInt(one(sp.page), 10) || 1)),
    lead: (lists as string[]).includes(lead) ? (lead as LeadList["key"]) : (lists[0] ?? null),
  };
}

/** The address query for a list (to keep filters across pages and exports). */
export function queryString(q: ListQuery, extra: Record<string, string> = {}, opts: { lead?: boolean } = {}): string {
  const s = new URLSearchParams();
  if (q.period !== "all") s.set("period", q.period);
  if (q.search) s.set("q", q.search);
  for (const [role, v] of Object.entries(q.roles)) if (v) s.set(`f_${role}`, v);
  if (q.includeTest) s.set("test", "1");
  if (q.includeDeleted) s.set("deleted", "1");
  if (q.quality) s.set("quality", q.quality);
  if (opts.lead && q.lead) s.set("list", q.lead);
  for (const [k, v] of Object.entries(extra)) s.set(k, v);
  const out = s.toString();
  return out ? `?${out}` : "";
}

/** Parameters for public.survey_list. */
export function listParams(model: SurveyModel, q: ListQuery, today: string, opts: { leads?: boolean; limit: number; offset: number }): Record<string, unknown> {
  const { from, to } = periodRange(q.period, today);
  const filters: Condition[] = [];
  let either: Condition[] = [];
  for (const [role, v] of Object.entries(q.roles) as [Role, string][]) {
    const info = model.roles[role];
    if (!info || !v) continue;
    if (info.paths.length === 1) filters.push({ path: info.paths[0], values: [v] });
    else either = [...either, ...info.paths.map((path) => ({ path, values: [v] }))];
  }
  if (opts.leads) {
    const list = leadLists(model).find((l) => l.key === q.lead);
    if (!list) return { ...base(), filters: [{ path: "_id", values: ["__none__"] }] };
    const lf = listFilter(list);
    filters.push(...lf.filters);
    either = [...either, ...lf.either];
  }
  return { ...base(), filters, either };

  function base() {
    return {
      from, to, search: q.search || null, include_test: q.includeTest, include_deleted: q.includeDeleted, quality: q.quality,
      phone_path: model.roles.phone?.paths[0] ?? null, latest_version: model.latestVersion, limit: opts.limit, offset: opts.offset,
    };
  }
}

/** Filters in words, for the export file header and the export log (no personal data). */
export function describeQuery(q: ListQuery): Record<string, string> {
  const out: Record<string, string> = { period: q.period };
  if (q.search) out.search = "yes";
  for (const [role, v] of Object.entries(q.roles)) if (v) out[role] = v;
  if (q.includeTest) out.test = "included";
  if (q.includeDeleted) out.deleted = "included";
  if (q.quality) out.quality = q.quality;
  if (q.lead) out.list = q.lead;
  return out;
}
