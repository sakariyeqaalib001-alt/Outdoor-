/**
 * KoboToolbox survey projects (Phase 18a, D-51, T-35): shared names, error codes and the field list read from a form's
 * design. No secrets here — the API token lives only in server environment settings (KOBO_API_TOKEN).
 */

export const SURVEY_PROJECT_KEYS = ["hargeisa", "hargeisa_sme", "burco", "borama", "berbera"] as const;
export type SurveyProjectKey = (typeof SURVEY_PROJECT_KEYS)[number];

export function isSurveyProject(value: unknown): value is SurveyProjectKey {
  return typeof value === "string" && (SURVEY_PROJECT_KEYS as readonly string[]).includes(value);
}

/** Minutes between automatic checks while the app runs (D-51). */
export const SYNC_EVERY_MINUTES = 5;

/** Why a sync failed. Stored in the database (never a message from Kobo, never the token). */
export const SYNC_ERRORS = [
  "KOBO_NOT_CONFIGURED", "KOBO_AUTH", "KOBO_NOT_FOUND", "KOBO_RATE_LIMIT", "KOBO_SERVER", "KOBO_TIMEOUT", "KOBO_NETWORK",
  "KOBO_BAD_RESPONSE", "DATABASE", "STOPPED", "UNKNOWN",
] as const;
export type SyncErrorCode = (typeof SYNC_ERRORS)[number];

export function syncErrorCode(value: unknown): SyncErrorCode {
  return (SYNC_ERRORS as readonly string[]).includes(String(value)) ? (value as SyncErrorCode) : "UNKNOWN";
}

/** Per-submission problems noted once in survey_sync_errors. */
export const RECORD_ERRORS = ["RECORD_NO_ID", "RECORD_NO_TIME"] as const;

// ---------------------------------------------------------------------------
// Field list ("field inventory") from a Kobo form design (asset content)
// ---------------------------------------------------------------------------

export type FieldTag = "location" | "enumerator" | "personal" | "number" | "date" | "choice" | "text" | "media" | "other";

export type SurveyChoice = { name: string; label: string };

export type SurveyField = {
  /** Path of the answer in a submission (e.g. group_x/District) — the key used in the submission data. */
  path: string;
  name: string;
  label: string;
  type: string;
  required: boolean;
  group: string | null;
  choices: SurveyChoice[];
  tags: FieldTag[];
};

type Row = Record<string, unknown>;

const STRUCTURE = new Set(["begin_group", "end_group", "begin_repeat", "end_repeat", "begin group", "end group", "begin repeat", "end repeat"]);
const META = new Set(["start", "end", "today", "deviceid", "username", "simserial", "subscriberid", "phonenumber", "audit"]);

const labelOf = (row: Row): string => {
  const l = row.label;
  if (Array.isArray(l)) return String(l.find((x) => typeof x === "string" && x.trim()) ?? "").trim();
  return typeof l === "string" ? l.trim() : "";
};

const text = (v: unknown): string => (typeof v === "string" ? v : "");

function tagsOf(type: string, name: string, label: string): FieldTag[] {
  const t = type.toLowerCase();
  const words = `${name} ${label}`.toLowerCase().replace(/[_/]+/g, " ");
  const tags: FieldTag[] = [];
  if (["geopoint", "geotrace", "geoshape"].includes(t)) tags.push("location");
  if (/\b(submitted by|enumerator|interviewer|surveyor|data collector)\b/.test(words)) tags.push("enumerator");
  if (/\b(full name|customer name|respondent name|contact number|phone( number)?|mobile( number)?|telephone)\b/.test(words)) tags.push("personal");
  if (["integer", "decimal", "range"].includes(t)) tags.push("number");
  if (["date", "datetime", "time", "start", "end", "today"].includes(t)) tags.push("date");
  if (t.startsWith("select_one") || t.startsWith("select_multiple") || t === "rank") tags.push("choice");
  if (t === "text") tags.push("text");
  if (["image", "audio", "video", "file", "background-audio"].includes(t)) tags.push("media");
  if (tags.length === 0) tags.push("other");
  return tags;
}

/**
 * The questions of a Kobo form design, in order, with their answer choices and tags. Groups and notes without an
 * answer are left out; device meta fields (start, end…) are kept as dates. Unknown shapes give an empty list.
 */
export function surveyFields(content: unknown): SurveyField[] {
  if (!content || typeof content !== "object") return [];
  const c = content as Row;
  const survey = Array.isArray(c.survey) ? (c.survey as Row[]) : [];
  const choices = Array.isArray(c.choices) ? (c.choices as Row[]) : [];
  const lists = new Map<string, SurveyChoice[]>();
  for (const ch of choices) {
    const list = text(ch.list_name);
    if (!list) continue;
    const entry = { name: text(ch.name) || text(ch.$autovalue), label: labelOf(ch) || text(ch.name) };
    lists.set(list, [...(lists.get(list) ?? []), entry]);
  }
  const groups: string[] = [];
  const fields: SurveyField[] = [];
  for (const row of survey) {
    const type = text(row.type).trim();
    if (!type) continue;
    if (STRUCTURE.has(type)) {
      if (type.startsWith("begin")) groups.push(labelOf(row) || text(row.name) || text(row.$autoname));
      else groups.pop();
      continue;
    }
    if (type === "note" || type === "calculate" || type === "hidden") continue;
    const name = text(row.name) || text(row.$autoname);
    const path = text(row.$xpath) || name;
    if (!path) continue;
    const [base, inlineList] = type.split(/\s+/);
    const list = text(row.select_from_list_name) || inlineList || "";
    const required = row.required === true || ["true", "yes", "1"].includes(String(row.required).toLowerCase());
    const label = labelOf(row) || (META.has(base) ? base : name);
    fields.push({
      path,
      name,
      label,
      type: base,
      required,
      group: groups.length ? groups[groups.length - 1] : null,
      choices: list ? lists.get(list) ?? [] : [],
      tags: tagsOf(base, name, label),
    });
  }
  return fields;
}
