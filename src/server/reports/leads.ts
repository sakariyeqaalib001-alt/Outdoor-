import "server-only";
import { formatDateOnly, formatMonthLabel } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { displayPhone } from "@/lib/leads";
import { reportPayload, type Column, type DataRow, type ReportFilters } from "@/lib/reports";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { ReportData } from "./data";

/**
 * Reports → Leads (L4, D-59, T-62). Totals by agent / team / branch / city / service / day / month, one row per lead,
 * and (downloads only) every follow-up of those leads. public.report_leads, report_lead_rows and report_lead_follow_ups
 * decide who sees which leads (Team Leader their team, Branch Manager their branch with phones masked, Marketing
 * Manager and Super Admin all) — nothing is counted here except Conversion % (converted ÷ registered, as on the
 * Lead Dashboard).
 */
const PAGE = 1000;
const EXPORT = 100_000; // the export limit (MAX_ROWS): the follow-ups sheet is read only for downloads

const col = (key: string, kind: Column["kind"] = "text", label?: string): Column => ({ key, kind, label: (label ?? `reports.leadCol.${key}`) as MessageKey });

/** The Totals columns: the first is named after the grouping; Agent has the team and Branch the city beside it. */
const DETAIL: Record<string, MessageKey | null> = { agent: "reports.col.team", branch: "reports.col.city" };
const summaryColumns = (group: string): Column[] => [
  col("label", "text", `reports.groups.${group}`),
  ...(DETAIL[group] ? [col("detail", "text", DETAIL[group]!)] : []),
  col("leads", "int"), col("hot", "int"), col("potential", "int"), col("cold", "int"), col("open", "int"), col("converted", "int"),
  col("lost", "int"), col("conversion", "pct"), col("due_today", "int"), col("overdue", "int"), col("stale", "int"),
];

const LEAD_COLUMNS: Column[] = [
  col("lead_no"), col("created_at", "datetime"), col("full_name"), col("business_name"), col("phone"), col("customer_kind"),
  col("existing_customer"), col("service"), col("status"), col("outcome"), col("lost_reason"), col("lost_at", "datetime"),
  col("converted_at", "datetime"), col("sold_by"), col("sold_product"), col("next_follow_up", "date"), col("overdue_flag"),
  col("last_activity_at", "datetime"), col("stale_flag"), col("follow_ups", "int"), col("agent"), col("team"), col("branch"),
  col("city"), col("district"), col("area"), col("notes"),
];
/** The PDF is A4 landscape: the columns that fit. */
const PDF_KEYS = ["lead_no", "created_at", "full_name", "phone", "service", "status", "outcome", "next_follow_up", "follow_ups", "agent", "branch"];

const FOLLOW_UP_COLUMNS: Column[] = [
  col("lead_no"), col("full_name"), col("recorded_at", "datetime"), col("method"), col("reached"), col("comment"), col("status_before"),
  col("status_after"), col("next_follow_up", "date"), col("lost_reason"), col("recorded_by"), col("agent"),
];

type Raw = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const yesNo = (v: unknown) => t(v ? "reports.yes" : "reports.no");
const label = (prefix: string, v: unknown) => (v ? t(`${prefix}.${v}` as MessageKey) : null);
/** Dates as on the lead pages (16/12/2026); phones as 063 412 3456 (a masked phone stays masked). */
const day = (v: unknown) => (v ? formatDateOnly(String(v)) : null);

function groupLabel(r: Raw, group: string): string {
  const v = r.label as string | null;
  if (group === "day" && v) return formatDateOnly(v);
  if (group === "month" && v) return formatMonthLabel(v);
  if (v) return v;
  return t(group === "service" ? "reports.leadReport.other" : group === "team" ? "reports.leadReport.noTeam" : "reports.leadReport.none");
}

function summaryRow(r: Raw, group: string, total = false): DataRow {
  return {
    label: total ? t("reports.total") : groupLabel(r, group), detail: total ? null : ((r.detail as string | null) ?? null),
    leads: n(r.leads), hot: n(r.hot), potential: n(r.potential), cold: n(r.cold), open: n(r.open), converted: n(r.converted), lost: n(r.lost),
    conversion: n(r.leads) > 0 ? Math.round((n(r.converted) * 100) / n(r.leads)) : null,
    due_today: n(r.due_today), overdue: n(r.overdue), stale: n(r.stale),
  };
}

export async function loadLeadReport(f: ReportFilters, limit: number): Promise<ReportData> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured");
  const p = reportPayload(f);
  const group = f.group ?? "agent";

  async function all(fn: string, cap: number): Promise<Raw[]> {
    const rows: Raw[] = [];
    for (let from = 0; from < cap; from += PAGE) {
      const { data, error } = await supabase!.rpc(fn, { p }).range(from, Math.min(from + PAGE, cap) - 1);
      if (error) throw new Error(error.message);
      const page = (data ?? []) as Raw[];
      rows.push(...page);
      if (page.length < PAGE) break;
    }
    return rows;
  }

  const forExport = limit >= EXPORT;
  const [sum, total, leads, followUps] = await Promise.all([
    supabase.rpc("report_leads", { p, p_group: group }),
    supabase.rpc("report_leads", { p, p_group: "total" }),
    all("report_lead_rows", Math.min(limit + 1, EXPORT)),
    forExport ? all("report_lead_follow_ups", EXPORT) : Promise.resolve([] as Raw[]),
  ]);
  if (sum.error) throw new Error(sum.error.message);
  if (total.error) throw new Error(total.error.message);

  const summaryRows = ((sum.data ?? []) as Raw[]).map((r) => summaryRow(r, group));
  const t0 = ((total.data ?? []) as Raw[])[0];
  summaryRows.push(summaryRow(t0 ?? {}, group, true));
  const summary = { columns: summaryColumns(group), rows: summaryRows };

  const main = {
    columns: LEAD_COLUMNS,
    rows: leads.slice(0, limit).map((r) => ({
      lead_no: r.lead_no as string, created_at: r.created_at as string, full_name: r.full_name as string,
      business_name: r.business_name as string | null, phone: displayPhone(String(r.phone ?? "")), customer_kind: label("leads.kinds", r.customer_kind),
      existing_customer: yesNo(r.existing_customer), service: (r.service as string | null) ?? t("reports.leadReport.other"),
      status: label("leads.statuses", r.status), outcome: label("leads.outcomes", r.outcome), lost_reason: r.lost_reason as string | null,
      lost_at: r.lost_at as string | null, converted_at: r.converted_at as string | null, sold_by: r.sold_by as string | null,
      sold_product: r.sold_product as string | null, next_follow_up: day(r.next_follow_up), overdue_flag: yesNo(r.overdue),
      last_activity_at: r.last_activity_at as string, stale_flag: yesNo(r.stale), follow_ups: n(r.follow_ups), agent: r.agent as string,
      team: r.team as string | null, branch: r.branch as string, city: r.city as string, district: r.district as string,
      area: r.area as string, notes: r.notes as string | null,
    })),
  };

  const followUpRows = followUps.map((r) => ({
    lead_no: r.lead_no as string, full_name: r.full_name as string, recorded_at: r.recorded_at as string,
    method: label("leads.methods", r.method), reached: yesNo(r.reached), comment: r.comment as string,
    status_before: label("leads.statuses", r.status_before), status_after: label("leads.statuses", r.status_after),
    next_follow_up: day(r.next_follow_up), lost_reason: r.lost_reason as string | null,
    recorded_by: r.recorded_by as string, agent: r.agent as string,
  }));

  return {
    summary,
    main,
    truncated: leads.length > limit,
    pdfColumns: LEAD_COLUMNS.filter((c) => PDF_KEYS.includes(c.key)),
    sheets: [
      { name: t("reports.leadReport.sheetTotals"), data: summary },
      { name: t("reports.leadReport.sheetLeads"), data: main },
      { name: t("reports.leadReport.sheetFollowUps"), data: { columns: FOLLOW_UP_COLUMNS, rows: followUpRows } },
    ],
  };
}
