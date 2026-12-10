import "server-only";
import { businessToday } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { SURVEY_PROJECT_KEYS, type SurveyProjectKey } from "@/lib/kobo";
import { listParams, parseListQuery } from "@/lib/kobo-list";
import { answerLabel, answerOf, choicesWhere, formatPhone, leadLists, SOGASHO, THINK, YES, type Role, type SurveyModel } from "@/lib/kobo-model";
import { reportPayload, type Column, type DataRow, type ReportFilters } from "@/lib/reports";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { can, getAccess } from "@/server/auth/access";
import { getAllVerifications, getCounts, getSurveyModel, listAllSubmissions, listSubmissions, roleCounts, type SubmissionRow } from "@/server/kobo/dashboard";
import { verifyCells } from "@/server/kobo/export";

/**
 * KoboToolbox Surveys report (owner request 10 Dec 2026, T-50). Top: one line per survey — submissions, have internet,
 * SOGASHO share, leads and the Follow-up Team's CRM checks; below: every submission with its main answers and the four
 * verification columns. The database decides who may open it (report_survey_period / report_survey_checks: reports.read
 * + surveys.read); the list needs surveys.submissions, like the survey pages. Figures follow the survey pages: test
 * entries and entries deleted in Kobo are left out, days are business days (EAT). Read-only.
 */

type Raw = Record<string, unknown>;
type Dataset = { columns: Column[]; rows: DataRow[] };

const col = (key: string, kind: Column["kind"] = "text", label?: string): Column => ({ key, kind, label: (label ?? `reports.col.${key}`) as MessageKey });
const pct = (part: number, whole: number) => (whole ? Math.round((part * 100) / whole) : null);
const sum = (m: Map<string, number>, values: string[]) => values.reduce((s, v) => s + (m.get(v) ?? 0), 0);
const all = (m: Map<string, number>) => [...m.values()].reduce((s, v) => s + v, 0);

export const SURVEY_SUMMARY_COLUMNS: Column[] = [
  col("label", "text", "reports.col.survey"), col("submissions", "int"), col("have_internet", "pct"), col("sogasho_share", "pct"), col("leads", "int"),
  col("verified_active", "int"), col("verified_expired", "int"), col("not_found", "int"), col("pending_check", "int"), col("with_index", "int"),
  col("with_branch", "int"),
];

export const SURVEY_ROW_COLUMNS: Column[] = [
  col("survey"), col("submitted_at", "datetime"), col("kobo_id"), col("respondent"), col("phone"), col("area"), col("provider"),
  col("service"), col("enumerator"), col("crm_status"), col("former_history"), col("follow_up_index"), col("assigned_branch"),
];

/** An answer as the survey pages show it (labels, phone with its 0); the first role the survey asks. */
function answer(model: SurveyModel, data: Record<string, unknown>, roles: Role[]): string | null {
  const role = roles.find((r) => model.roles[r]);
  if (!role) return null;
  const v = answerOf(model, data, role);
  const text = role === "phone" ? formatPhone(v) : answerLabel(model.roles[role], v);
  return text || null;
}

/** One submission as a report row. */
export function surveyRow(name: string, model: SurveyModel, s: SubmissionRow, verification: Parameters<typeof verifyCells>[2]): DataRow {
  const [crm, former, index, branch] = verifyCells(model, s.data, verification);
  const area = [answer(model, s.data, ["district", "zone"]), answer(model, s.data, ["area"])].filter(Boolean).join(" · ");
  return {
    survey: name, submitted_at: s.submitted_at, kobo_id: String(s.kobo_id),
    respondent: answer(model, s.data, ["name", "businessName"]), phone: answer(model, s.data, ["phone"]), area: area || null,
    provider: answer(model, s.data, ["provider"]), service: answer(model, s.data, ["service"]), enumerator: answer(model, s.data, ["enumerator"]),
    crm_status: crm, former_history: former, follow_up_index: index, assigned_branch: branch,
  };
}

type Line = { key: SurveyProjectKey; internetYes: number; internetAll: number; sogasho: number; providerAll: number; leads: number | null; rows: DataRow[] };

async function surveyLine(key: SurveyProjectKey, from: string, to: string, answers: boolean, cap: number): Promise<Line> {
  const model = await getSurveyModel(key);
  const r = model.roles;
  const counts = await getCounts(key, from, to, [r.internet, r.provider, r.offer].flatMap((i) => i?.paths ?? []));
  const internet = roleCounts(counts, r.internet?.paths);
  const provider = roleCounts(counts, r.provider?.paths);
  const offer = roleCounts(counts, r.offer?.paths);
  // Leads as on the Surveys Overview: bundle offer Yes + Thinking, or the SME survey's businesses not with SOGASHO.
  const q = parseListQuery(model, {});
  const today = businessToday();
  let leads: number | null = null;
  if (r.offer) leads = sum(offer, choicesWhere(r.offer, YES)) + sum(offer, choicesWhere(r.offer, THINK));
  else if (answers && leadLists(model)[0]) {
    const lq = parseListQuery(model, { list: leadLists(model)[0].key });
    leads = (await listSubmissions(key, { ...listParams(model, lq, today, { leads: true, limit: 1, offset: 0 }), from, to })).total;
  }
  let rows: DataRow[] = [];
  if (answers && cap > 0) {
    const list = await listAllSubmissions(key, { ...listParams(model, q, today, { limit: cap, offset: 0 }), from, to }, cap);
    const verifications = await getAllVerifications(key, list.map((s) => s.id));
    const name = t(`surveys.projects.${key}`);
    rows = list.map((s) => surveyRow(name, model, s, verifications.get(s.id)));
  }
  return {
    key, leads, rows,
    internetYes: r.internet ? sum(internet, choicesWhere(r.internet, YES)) : 0, internetAll: r.internet ? all(internet) : 0,
    sogasho: r.provider ? sum(provider, choicesWhere(r.provider, SOGASHO)) : 0, providerAll: r.provider ? all(provider) : 0,
  };
}

export async function loadSurveyReport(f: ReportFilters, limit: number): Promise<{ main: Dataset; summary: Dataset; truncated: boolean }> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured");
  const p = reportPayload(f);
  const [range, checks, access] = await Promise.all([
    supabase.rpc("report_survey_period", { p }),
    supabase.rpc("report_survey_checks", { p }),
    getAccess(supabase),
  ]);
  if (range.error) throw new Error(range.error.message);
  if (checks.error) throw new Error(checks.error.message);
  const { from_date: from, to_date: to } = ((range.data ?? []) as { from_date: string; to_date: string }[])[0];
  const answers = can(access, "surveys.submissions");
  const keys = SURVEY_PROJECT_KEYS.filter((k) => !f.survey || k === f.survey);
  const lines = await Promise.all(keys.map((k) => surveyLine(k, from, to, answers, limit + 1)));
  const byKey = new Map(((checks.data ?? []) as Raw[]).map((c) => [c.project_key as string, c]));
  const n = (c: Raw | undefined, k: string) => Number(c?.[k] ?? 0);

  const summary: DataRow[] = lines.map((l) => {
    const c = byKey.get(l.key);
    return {
      label: t(`surveys.projects.${l.key}`), submissions: n(c, "submissions"), have_internet: pct(l.internetYes, l.internetAll),
      sogasho_share: pct(l.sogasho, l.providerAll), leads: l.leads, verified_active: n(c, "verified_active"), verified_expired: n(c, "verified_expired"),
      not_found: n(c, "not_found"), pending_check: n(c, "pending"), with_index: n(c, "with_index"), with_branch: n(c, "with_branch"),
    };
  });
  if (lines.length > 1) {
    const total = (k: string) => summary.reduce((s, r) => s + Number(r[k] ?? 0), 0);
    const tally = (k: keyof Line) => lines.reduce((s, l) => s + Number(l[k] ?? 0), 0);
    summary.push({
      label: t("reports.total"), submissions: total("submissions"), have_internet: pct(tally("internetYes"), tally("internetAll")),
      sogasho_share: pct(tally("sogasho"), tally("providerAll")), leads: lines.some((l) => l.leads !== null) ? total("leads") : null,
      verified_active: total("verified_active"), verified_expired: total("verified_expired"), not_found: total("not_found"),
      pending_check: total("pending_check"), with_index: total("with_index"), with_branch: total("with_branch"),
    });
  }
  const rows = lines.flatMap((l) => l.rows).sort((a, b) => String(b.submitted_at ?? "").localeCompare(String(a.submitted_at ?? "")));
  return {
    summary: { columns: SURVEY_SUMMARY_COLUMNS, rows: summary },
    main: { columns: SURVEY_ROW_COLUMNS, rows: rows.slice(0, limit) },
    truncated: rows.length > limit,
  };
}
