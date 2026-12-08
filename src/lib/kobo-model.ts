import { surveyFields, type SurveyField } from "./kobo";

/**
 * What each survey's questions mean for the dashboards (Phase 18b, D-52, T-36). Roles ("District", "Provider"…) are
 * recognised from the question's field name in Kobo, across every kept form version, so the five different forms each
 * get the charts their own questions allow — nothing is assumed to exist. Answers are stored as Kobo choice names and
 * shown with the choice labels.
 */

export const ROLES = [
  "district", "zone", "branch", "area", "name", "businessName", "phone", "customerType", "businessType", "internet", "status",
  "provider", "oldCustomer", "service", "spend", "alternative", "sim", "bundle", "offer", "satisfaction", "complaint", "enumerator", "gps",
] as const;
export type Role = (typeof ROLES)[number];

/** Field-name patterns (last part of the path, lower case). First match wins; a field takes one role. */
const RULES: [Role, RegExp][] = [
  ["gps", /^gps(_location)?$/],
  ["district", /^district$/],
  ["zone", /^zone(_address)?$/],
  ["branch", /^which_branch$/],
  ["area", /^area(_xaafada)?$/],
  ["name", /^(full_name|customer_name|respondent_name)$/],
  ["businessName", /^business_name$/],
  ["phone", /^(contact_number|phone_number|phone|mobile_number)$/],
  ["customerType", /^customer_+type$/],
  ["businessType", /^business_type$/],
  ["internet", /^(you_have_an_internet|do_you_have_an_internet)/],
  ["status", /^status$/],
  ["provider", /which_provider$/],
  ["oldCustomer", /old_sogasho_customer$/],
  ["service", /^which_service/],
  ["spend", /^(how_to_do_you_spend_monthly|how_much_do_you_spend_monthly|price)$/],
  ["alternative", /^if_no_+what_do_you_use$/],
  ["sim", /sim_card/],
  ["bundle", /^mobile_data_bundle$/],
  ["offer", /bundle_offer$/],
  ["satisfaction", /^satisfaction/],
  ["complaint", /^repetitive_complain/],
  ["enumerator", /^submitted_by$/],
];

export type RoleInfo = { role: Role; paths: string[]; label: string; type: string; choices: Map<string, string> };

export type SurveyModel = {
  latestVersion: string | null;
  /** Questions of the latest version (in order). */
  fields: SurveyField[];
  /** Questions of every kept version, by version id. */
  versions: Map<string, SurveyField[]>;
  roles: Partial<Record<Role, RoleInfo>>;
};

export function roleOf(field: SurveyField): Role | null {
  if (field.type === "geopoint") return "gps";
  const last = (field.path.split("/").pop() ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  for (const [role, re] of RULES) if (re.test(last)) return role;
  return null;
}

/** Build the model from the kept form versions, newest first. */
export function buildModel(versions: { version_uid: string; content: unknown }[]): SurveyModel {
  const model: SurveyModel = { latestVersion: versions[0]?.version_uid ?? null, fields: [], versions: new Map(), roles: {} };
  versions.forEach((v, i) => {
    const fields = surveyFields(v.content);
    model.versions.set(v.version_uid, fields);
    if (i === 0) model.fields = fields;
    const taken = new Set<Role>();
    for (const f of fields) {
      const role = roleOf(f);
      if (!role || taken.has(role)) continue;
      taken.add(role);
      const info = model.roles[role] ?? { role, paths: [], label: f.label, type: f.type, choices: new Map<string, string>() };
      if (!info.paths.includes(f.path)) info.paths.push(f.path);
      for (const c of f.choices) if (!info.choices.has(c.name)) info.choices.set(c.name, c.label.trim());
      model.roles[role] = info;
    }
  });
  return model;
}

/** The label of an answer (choice name → label; free text and numbers as they are). */
export function answerLabel(info: RoleInfo | undefined, value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  const v = String(value);
  if (!info || info.choices.size === 0) return v;
  return v.split(" ").map((part) => info.choices.get(part) ?? part).join(", ");
}

/** The answer of a role in one submission (first path that has it). */
export function answerOf(model: SurveyModel, data: Record<string, unknown>, role: Role): unknown {
  const info = model.roles[role];
  if (!info) return undefined;
  for (const p of info.paths) if (data[p] !== undefined && data[p] !== null && data[p] !== "") return data[p];
  return undefined;
}

/** Phone as 0XXXXXXXXX when it looks like a Somaliland mobile number (the leading 0 is lost in Kobo number fields). */
export function formatPhone(value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  const d = String(value).replace(/\D/g, "");
  if (/^6\d{8}$/.test(d)) return `0${d}`;
  if (/^06\d{8}$/.test(d)) return d;
  if (/^2526\d{8}$/.test(d)) return `0${d.slice(3)}`;
  return String(value);
}

export function validPhone(value: unknown): boolean {
  return /^06\d{8}$/.test(formatPhone(value));
}

/** Choice names of a role whose label matches. */
export function choicesWhere(info: RoleInfo | undefined, test: RegExp): string[] {
  if (!info) return [];
  return [...info.choices].filter(([, label]) => test.test(label.trim())).map(([name]) => name);
}

export const YES = /^yes\b/i;
export const NO = /^no\b/i;
export const THINK = /think/i;
export const SOGASHO = /sogasho/i;
export const LOW = /^low\b/i;
export const ACTIVE = /^active\b/i;
export const EXPIRE = /^expire/i;

export type Condition = { path: string; values: string[]; not?: boolean };

/** A condition on a role (one per path the role has had). Null when the survey does not ask it. */
function conditions(info: RoleInfo | undefined, values: string[], not = false): Condition[] | null {
  if (!info || values.length === 0) return null;
  return info.paths.map((path) => ({ path, values, not }));
}

export type LeadList = {
  key: "offer" | "prospects" | "unhappy";
  /** All must hold (each entry: any of its conditions). */
  filters: Condition[][];
  /** At least one must hold. */
  either: Condition[];
};

/**
 * Leads (D-52): people who said Yes or "I will think about it" to the bundle offer; for a survey without the offer
 * question (Hargeisa SME), businesses not using SOGASHO and SOGASHO businesses with low satisfaction.
 */
export function leadLists(model: SurveyModel): LeadList[] {
  const r = model.roles;
  const lists: LeadList[] = [];
  const offer = conditions(r.offer, [...choicesWhere(r.offer, YES), ...choicesWhere(r.offer, THINK)]);
  if (offer) lists.push({ key: "offer", filters: [offer], either: [] });
  if (!r.offer) {
    const notSogasho = conditions(r.provider, choicesWhere(r.provider, SOGASHO), true);
    const noInternet = conditions(r.internet, choicesWhere(r.internet, NO));
    if (notSogasho || noInternet) lists.push({ key: "prospects", filters: [], either: [...(notSogasho ?? []), ...(noInternet ?? [])] });
    const sogasho = conditions(r.provider, choicesWhere(r.provider, SOGASHO));
    const low = conditions(r.satisfaction, choicesWhere(r.satisfaction, LOW));
    if (sogasho && low) lists.push({ key: "unhappy", filters: [sogasho, low], either: [] });
  }
  return lists;
}

/** Where several paths hold the same role, a submission matches if any of them does; with one path that is exact. */
export function listFilter(list: LeadList): { filters: Condition[]; either: Condition[] } {
  const filters: Condition[] = [];
  const either: Condition[] = [...list.either];
  for (const group of list.filters) {
    if (group.length === 1) filters.push(group[0]);
    else either.push(...group); // rare (a question moved between versions): looser, still correct for the newest path
  }
  return { filters, either };
}

/** Lead tag of one submission ("yes" / "thinking" for the offer list). */
export function offerTag(model: SurveyModel, data: Record<string, unknown>): "yes" | "thinking" | null {
  const value = answerOf(model, data, "offer");
  const label = answerLabel(model.roles.offer, value);
  if (YES.test(label)) return "yes";
  if (THINK.test(label)) return "thinking";
  return null;
}

/** Charts shown on a survey dashboard, in this order, when the survey has the question. */
export const CHART_ROLES: Role[] = [
  "district", "zone", "branch", "customerType", "businessType", "internet", "status", "provider", "oldCustomer", "service", "spend",
  "alternative", "sim", "bundle", "offer", "satisfaction", "complaint",
];

/** Two or three possible answers → a donut; more → bars. */
export function chartKind(info: RoleInfo): "donut" | "bars" {
  return info.choices.size > 0 && info.choices.size <= 3 ? "donut" : "bars";
}

export const googleMapsLink = (lat: number, lng: number) => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;

/** GPS of a submission from Kobo's _geolocation [lat, lng]. */
export function pointOf(data: Record<string, unknown>): { lat: number; lng: number } | null {
  const g = data._geolocation;
  if (!Array.isArray(g) || g.length < 2) return null;
  const lat = Number(g[0]), lng = Number(g[1]);
  return g[0] !== null && g[1] !== null && Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}
