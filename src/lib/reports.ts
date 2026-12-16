import type { MessageKey } from "@/lib/i18n";
import { isSurveyProject } from "@/lib/kobo";

/** Reports and exports (Phase 15, BRD §6.14, §9.2). The database decides who may see and export each report. */
export const REPORTS = ["sales", "classification", "agents", "free_month", "refunds", "follow_up", "stock", "audit", "leave", "surveys", "vouchers", "leads", "export_log"] as const;
export type ReportKey = (typeof REPORTS)[number];

export function isReport(value: string): value is ReportKey {
  return (REPORTS as readonly string[]).includes(value);
}

export const REPORT_PERIODS = ["week", "month", "quarter", "half", "year", "custom"] as const;
export type ReportPeriod = (typeof REPORT_PERIODS)[number];

export const SALES_GROUPS = ["city", "branch", "product", "plan", "agent", "month"] as const;
export type SalesGroup = (typeof SALES_GROUPS)[number];
/** Vouchers report totals (V5, T-58). */
export const VOUCHER_GROUPS = ["campaign", "agent", "city", "branch", "batch"] as const;
export type VoucherGroup = (typeof VOUCHER_GROUPS)[number];
/** Leads report totals (L4, T-62). */
export const LEAD_GROUPS = ["agent", "team", "branch", "city", "service", "day", "month"] as const;
export type LeadGroup = (typeof LEAD_GROUPS)[number];

/** The "Group by" choices of a report, and its default. */
export function groupChoices(report: ReportKey): { values: readonly string[]; fallback: string } {
  if (report === "vouchers") return { values: VOUCHER_GROUPS, fallback: "campaign" };
  if (report === "leads") return { values: LEAD_GROUPS, fallback: "agent" };
  return { values: SALES_GROUPS, fallback: report === "free_month" ? "agent" : "city" };
}

export const REFUND_STATUS_FILTER = ["pending", "approved", "rejected"] as const;
export const LEAVE_STATUS_FILTER = ["pending", "approved", "rejected", "cancelled"] as const;
/** Leads: the outcome (L4). */
export const LEAD_OUTCOME_FILTER = ["open", "converted", "lost"] as const;

/** The status choices of a report with a status filter, where their labels are, and the filter name. */
export function statusChoices(report: ReportKey): { values: readonly string[]; labels: string; label: MessageKey } {
  if (report === "leads") return { values: LEAD_OUTCOME_FILTER, labels: "leads.outcomes", label: "reports.filters.outcome" };
  return report === "leave"
    ? { values: LEAVE_STATUS_FILTER, labels: "leave.statuses", label: "reports.filters.status" }
    : { values: REFUND_STATUS_FILTER, labels: "refunds.statuses", label: "reports.filters.status" };
}

/**
 * Which filters each report uses (FR-REP-01). survey: the KoboToolbox survey (all five or one, T-50). campaign: a voucher
 * campaign (V5); for Vouchers, city = the customer's city and branch = where the card was redeemed. service: a lead's
 * service — a product or Other (L4); for Leads, status = the outcome.
 */
export const REPORT_FILTERS: Record<ReportKey, { dims: ("city_id" | "branch_id" | "product_id" | "plan_id" | "agent_id")[]; group?: boolean; status?: boolean; rule?: boolean; survey?: boolean; campaign?: boolean; service?: boolean }> = {
  sales: { dims: ["city_id", "branch_id", "product_id", "plan_id", "agent_id"], group: true },
  classification: { dims: ["city_id", "branch_id", "product_id", "plan_id", "agent_id"] },
  agents: { dims: ["city_id", "branch_id", "product_id", "plan_id", "agent_id"] },
  free_month: { dims: ["city_id", "branch_id", "product_id", "plan_id", "agent_id"], group: true },
  refunds: { dims: ["city_id", "branch_id", "product_id", "agent_id"], status: true },
  follow_up: { dims: ["city_id", "branch_id", "product_id", "plan_id", "agent_id"] },
  stock: { dims: [] },
  audit: { dims: ["agent_id"], rule: true },
  leave: { dims: [], status: true },
  surveys: { dims: [], survey: true },
  vouchers: { dims: ["city_id", "branch_id", "agent_id"], group: true, campaign: true },
  leads: { dims: ["city_id", "branch_id", "agent_id"], group: true, status: true, service: true },
  export_log: { dims: [] },
};

export type ReportFilters = {
  period: ReportPeriod;
  at?: string; // anchor month 'YYYY-MM'
  from?: string;
  to?: string;
  city_id?: string;
  branch_id?: string;
  product_id?: string;
  plan_id?: string;
  agent_id?: string;
  group?: SalesGroup | VoucherGroup | LeadGroup;
  status?: string;
  rule?: string;
  survey?: string;
  campaign?: string;
  service?: string; // a product id or "other" (Leads)
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONTH = /^\d{4}-\d{2}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Read the filters from the URL, keeping only valid values for this report. */
export function parseReportFilters(report: ReportKey, params: Record<string, string | string[] | undefined>): ReportFilters {
  const get = (k: string) => (typeof params[k] === "string" ? (params[k] as string) : undefined);
  const period = (REPORT_PERIODS as readonly string[]).includes(get("period") ?? "") ? (get("period") as ReportPeriod) : "month";
  const f: ReportFilters = { period };
  const at = get("at");
  if (at && MONTH.test(at)) f.at = at;
  if (period === "custom") {
    const from = get("from");
    const to = get("to");
    if (from && DATE.test(from)) f.from = from;
    if (to && DATE.test(to)) f.to = to;
  }
  for (const k of REPORT_FILTERS[report].dims) {
    const v = get(k);
    if (v && UUID.test(v)) f[k] = v;
  }
  if (REPORT_FILTERS[report].group) {
    const g = get("group");
    const choices = groupChoices(report);
    f.group = (choices.values.includes(g ?? "") ? g : choices.fallback) as ReportFilters["group"];
  }
  if (REPORT_FILTERS[report].campaign) {
    const c = get("campaign");
    if (c && UUID.test(c)) f.campaign = c;
  }
  if (REPORT_FILTERS[report].service) {
    const s = get("service");
    if (s && (s === "other" || UUID.test(s))) f.service = s;
  }
  if (REPORT_FILTERS[report].status) {
    const s = get("status");
    if (s && statusChoices(report).values.includes(s)) f.status = s;
  }
  if (REPORT_FILTERS[report].rule) {
    const r = get("rule");
    if (r && /^[A-Z][A-Z0-9_]{2,62}$/.test(r)) f.rule = r;
  }
  if (REPORT_FILTERS[report].survey) {
    const s = get("survey");
    if (isSurveyProject(s)) f.survey = s;
  }
  return f;
}

/** The JSON the database report functions take. */
export function reportPayload(f: ReportFilters): Record<string, string> {
  const p: Record<string, string> = { period: f.period };
  if (f.at) p.at = `${f.at}-01`;
  if (f.period === "custom" && f.from && f.to) {
    p.from = f.from;
    p.to = f.to;
  }
  for (const k of ["city_id", "branch_id", "product_id", "plan_id", "agent_id", "status", "rule", "survey", "campaign", "service"] as const) if (f[k]) p[k] = f[k]!;
  return p;
}

/** The same filters as a query string (for links and the export buttons). */
export function reportQuery(f: ReportFilters, extra: Record<string, string> = {}): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...f, ...extra })) if (v) q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : "";
}

export type ColumnKind = "text" | "int" | "money" | "datetime" | "date" | "month" | "pct";
export type Column = { key: string; label: MessageKey; kind: ColumnKind };
export type Cell = string | number | boolean | null | undefined;
export type DataRow = Record<string, Cell>;

/** CSV field (RFC 4180): quoted when needed; formulas neutralised so a cell can never run in a spreadsheet. */
export function csvField(value: Cell): string {
  if (value === null || value === undefined) return "";
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csvLine(values: Cell[]): string {
  return `${values.map(csvField).join(",")}\r\n`;
}

/** File name for an export, e.g. sogasho-sales-20261206-1430.csv (EAT time). */
export function exportFileName(report: ReportKey, format: "csv" | "xlsx" | "pdf", at: Date): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Mogadishu", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })
      .formatToParts(at)
      .map((x) => [x.type, x.value])
  );
  return `sogasho-${report.replace(/_/g, "-")}-${p.year}${p.month}${p.day}-${p.hour}${p.minute}.${format}`;
}

/** Follow-up report, Every Customer (D-61): the expired months as short names. */
const SHORT_MONTH = new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
/** ["2027-03-01", "2027-04-01"] → "Mar 2027, Apr 2027". */
export function monthList(v: unknown): string | null {
  const list = Array.isArray(v) ? (v as string[]) : [];
  if (!list.length) return null;
  return list.map((m) => {
    const [y, mo] = String(m).split("-").map(Number);
    return SHORT_MONTH.format(new Date(Date.UTC(y, mo - 1, 1)));
  }).join(", ");
}
