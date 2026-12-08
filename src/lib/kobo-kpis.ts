import { ACTIVE, EXPIRE, SOGASHO, type RoleInfo, type SurveyModel } from "./kobo-model";

/**
 * Survey KPI cards (Phase 18b dashboard KPIs, D-53): ISP market share, SOGASHO customer status and SOGASHO service.
 * Built only from each survey's own questions and choice labels — a survey that does not ask something gives null
 * (shown "N/A"), never 0. Every question is single choice, so nobody is counted twice. Pure functions (unit-tested).
 *
 * - Market share: denominator = respondents who named a provider plus respondents with no provider answer who said
 *   "Mobile Data" ("If No – what do you use"); the five shares add up to 100 %. Unknown or blank answers are left out.
 * - Status: SOGASHO respondents only (the Status question is asked of every internet user); denominator = SOGASHO
 *   respondents who answered Active or Expire.
 * - Service: SOGASHO respondents only; denominator = SOGASHO respondents with a recognised service answer. Labels are
 *   used, not Kobo's hidden codes (in the city forms the code "fttb" is labelled FTTA). Hargeisa SME's
 *   "FTTA (Wireless)", "FTTB (Fiber Optic)" and "Home Router / 5G" count as FTTA, FTTB and Home Router.
 */

export const ISPS = ["sogasho", "telesom", "bluekom", "soltelco", "mobile"] as const;
export type Isp = (typeof ISPS)[number];
export const SERVICES = ["ftta", "fttb", "ftth", "router"] as const;
export type Service = (typeof SERVICES)[number];

const ISP_LABELS: Record<Exclude<Isp, "mobile">, RegExp> = { sogasho: SOGASHO, telesom: /telesom/i, bluekom: /bluekom/i, soltelco: /soltelco/i };
const MOBILE = /mobile\s*data/i;
const SERVICE_LABELS: Record<Service, RegExp> = { ftta: /^ftta\b/i, fttb: /^fttb\b/i, ftth: /^ftth\b/i, router: /home\s*router/i };

/** One card: n out of `of`; `surveys` = how many surveys ask it. Null = not asked (N/A). */
export type Kpi = { n: number; of: number; surveys: number } | null;

export type SurveyKpis = {
  /** Total counted submissions in the period (test and deleted left out). */
  submissions: number;
  isp: Record<Isp, Kpi>;
  status: { active: Kpi; expired: Kpi };
  service: Record<Service, Kpi>;
};

/** Answer pairs from the database: first answer → second answer → count ("" = not answered). */
export type Pairs = Map<string, Map<string, number>>;

export function pairsFrom(rows: { a: string; b: string; n: number }[]): Pairs {
  const out: Pairs = new Map();
  for (const r of rows) {
    const m = out.get(r.a) ?? new Map<string, number>();
    m.set(r.b, (m.get(r.b) ?? 0) + Number(r.n));
    out.set(r.a, m);
  }
  return out;
}

/** Choice name → key, by label (first matching key wins). */
function classify<K extends string>(info: RoleInfo | undefined, labels: Record<K, RegExp>): Map<string, K> {
  const out = new Map<string, K>();
  if (!info) return out;
  for (const [name, label] of info.choices) {
    const key = (Object.keys(labels) as K[]).find((k) => labels[k].test(label.trim()));
    if (key) out.set(name, key);
  }
  return out;
}

const kpi = (asked: boolean, n: number, of: number): Kpi => (asked ? { n, of, surveys: 1 } : null);

/** Which answer paths the three pair counts need (provider × alternative, provider × status, provider × service). */
export function kpiPaths(model: SurveyModel) {
  const r = model.roles;
  return { provider: r.provider?.paths ?? [], alternative: r.alternative?.paths ?? [], status: r.status?.paths ?? [], service: r.service?.paths ?? [] };
}

export function surveyKpis(
  model: SurveyModel,
  submissions: number,
  pairs: { alternative: Pairs; status: Pairs; service: Pairs },
): SurveyKpis {
  const r = model.roles;
  const isp = classify(r.provider, ISP_LABELS);
  const mobile = new Set(r.alternative ? [...r.alternative.choices].filter(([, l]) => MOBILE.test(l)).map(([name]) => name) : []);

  // Market share.
  const ispCount = Object.fromEntries(ISPS.map((k) => [k, 0])) as Record<Isp, number>;
  for (const [a, row] of pairs.alternative) {
    for (const [b, c] of row) {
      const key = isp.get(a);
      if (key) ispCount[key] += c;
      else if (a === "" && mobile.has(b)) ispCount.mobile += c;
    }
  }
  const base = ISPS.reduce((s, k) => s + ispCount[k], 0);
  const offered = new Set(isp.values());
  const ispKpis = Object.fromEntries(ISPS.map((k) => [k, kpi(k === "mobile" ? mobile.size > 0 : offered.has(k), ispCount[k], base)])) as Record<Isp, Kpi>;

  const sogashoNames = [...isp].filter(([, k]) => k === "sogasho").map(([name]) => name);
  const sogashoRows = (p: Pairs) => sogashoNames.flatMap((name) => [...(p.get(name) ?? [])]);

  // Status (SOGASHO only).
  const statusAsked = Boolean(r.status) && sogashoNames.length > 0;
  let active = 0, expired = 0;
  for (const [b, c] of sogashoRows(pairs.status)) {
    const label = r.status?.choices.get(b) ?? "";
    if (ACTIVE.test(label)) active += c;
    else if (EXPIRE.test(label)) expired += c;
  }
  const statusOf = active + expired;

  // Service (SOGASHO only).
  const service = classify(r.service, SERVICE_LABELS);
  const serviceCount = Object.fromEntries(SERVICES.map((k) => [k, 0])) as Record<Service, number>;
  for (const [b, c] of sogashoRows(pairs.service)) {
    const key = service.get(b);
    if (key) serviceCount[key] += c;
  }
  const serviceOf = SERVICES.reduce((s, k) => s + serviceCount[k], 0);
  const serviceOffered = new Set(service.values());

  return {
    submissions,
    isp: ispKpis,
    status: { active: kpi(statusAsked, active, statusOf), expired: kpi(statusAsked, expired, statusOf) },
    service: Object.fromEntries(SERVICES.map((k) => [k, kpi(sogashoNames.length > 0 && serviceOffered.has(k), serviceCount[k], serviceOf)])) as Record<Service, Kpi>,
  };
}

/** Add one card across surveys: only surveys that ask it count (numerator and denominator); all N/A → N/A. */
function addKpi(cards: Kpi[], ofs: number[]): Kpi {
  let out: Kpi = null;
  cards.forEach((c, i) => {
    if (!c) return;
    out = { n: (out?.n ?? 0) + c.n, of: (out?.of ?? 0) + ofs[i], surveys: (out?.surveys ?? 0) + 1 };
  });
  return out;
}

/**
 * All surveys together. Market share denominator: every survey's valid provider / mobile data answers. Status
 * denominator: SOGASHO status answers in surveys that ask Status. Service denominator: SOGASHO service answers in
 * surveys that offer that service (so FTTH is a share of the surveys that ask FTTH).
 */
export function combineKpis(list: SurveyKpis[]): SurveyKpis {
  const baseOf = (k: SurveyKpis) => Object.values(k.isp).find((c) => c)?.of ?? 0;
  const statusOf = (k: SurveyKpis) => k.status.active?.of ?? 0;
  const serviceOf = (k: SurveyKpis) => Object.values(k.service).find((c) => c)?.of ?? 0;
  return {
    submissions: list.reduce((s, k) => s + k.submissions, 0),
    isp: Object.fromEntries(ISPS.map((key) => [key, addKpi(list.map((k) => k.isp[key]), list.map(baseOf))])) as Record<Isp, Kpi>,
    status: {
      active: addKpi(list.map((k) => k.status.active), list.map(statusOf)),
      expired: addKpi(list.map((k) => k.status.expired), list.map(statusOf)),
    },
    service: Object.fromEntries(SERVICES.map((key) => [key, addKpi(list.map((k) => k.service[key]), list.map(serviceOf))])) as Record<Service, Kpi>,
  };
}
