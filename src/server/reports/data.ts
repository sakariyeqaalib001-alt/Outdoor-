import "server-only";
import { t, type MessageKey } from "@/lib/i18n";
import { monthList, reportPayload, type Column, type DataRow, type ReportFilters, type ReportKey } from "@/lib/reports";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadLeadReport } from "./leads";
import { loadSurveyReport } from "./surveys";
import { loadVoucherReport } from "./vouchers";

/**
 * Report data (Phase 15). Every figure comes from the public.report_* database functions, which check the
 * caller's permission, apply the eligible-sale rule and scope, and mask phone / Index — nothing is counted here.
 * Long lists are read page by page (1,000 rows a page, the API limit) up to MAX_ROWS.
 */
export const MAX_ROWS = 100_000;
const PAGE = 1000;

async function client() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured");
  return supabase;
}

export type CatalogueEntry = { report: ReportKey; can_export: boolean };

export async function getCatalogue(): Promise<CatalogueEntry[]> {
  const { data, error } = await (await client()).rpc("report_catalogue");
  if (error) throw new Error(error.message);
  return (data ?? []) as CatalogueEntry[];
}

export type Option = { id: string; name: string; city_id?: string | null; product_id?: string };
export type ReportOptions = { cities: Option[]; branches: Option[]; products: Option[]; plans: Option[]; people: Option[]; rules: Option[]; campaigns: Option[] };

/** Filter choices. For Leads the agents are the lead agents the caller may see (lead_people), not the sales people. */
export async function getReportOptions(report?: ReportKey): Promise<ReportOptions> {
  const supabase = await client();
  const [cities, branches, products, plans, people, rules, campaigns, leadPeople] = await Promise.all([
    supabase.from("cities").select("id, name").order("name"),
    supabase.from("branches").select("id, name, city_id").order("name"),
    supabase.from("products").select("id, code").order("sort_order"),
    supabase.from("plans").select("id, name, product_id, products(code)").order("sort_order"),
    supabase.rpc("report_people"),
    supabase.from("audit_rules").select("code, name").order("sort_order"),
    supabase.from("voucher_campaigns").select("id, name").order("start_date", { ascending: false }),
    report === "leads" ? supabase.rpc("lead_people") : Promise.resolve({ data: null }),
  ]);
  return {
    cities: (cities.data ?? []) as Option[],
    branches: (branches.data ?? []) as Option[],
    products: ((products.data ?? []) as { id: string; code: string }[]).map((p) => ({ id: p.id, name: p.code })),
    plans: ((plans.data ?? []) as unknown as { id: string; name: string; product_id: string; products: { code: string } | null }[]).map((p) => ({
      id: p.id,
      name: `${p.products?.code ?? ""} · ${p.name}`,
      product_id: p.product_id,
    })),
    people:
      report === "leads"
        ? ((leadPeople.data ?? []) as { id: string; full_name: string }[]).map((p) => ({ id: p.id, name: p.full_name }))
        : ((people.data ?? []) as { user_id: string; full_name: string; city_id: string | null }[]).map((p) => ({ id: p.user_id, name: p.full_name, city_id: p.city_id })),
    rules: ((rules.data ?? []) as { code: string; name: string }[]).map((r) => ({ id: r.code, name: r.name })),
    campaigns: (campaigns.data ?? []) as Option[],
  };
}

/** Read every row of a report function, page by page. */
async function fetchAll<T>(fn: string, args: Record<string, unknown>, limit = MAX_ROWS): Promise<T[]> {
  const supabase = await client();
  const rows: T[] = [];
  for (let from = 0; from < limit; from += PAGE) {
    const { data, error } = await supabase.rpc(fn, args).range(from, Math.min(from + PAGE, limit) - 1);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as T[];
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  return rows;
}

export type Dataset = { columns: Column[]; rows: DataRow[] };
/**
 * main = the table that is exported; summary = an extra table shown on screen (optional). sheets: when given, the Excel
 * file has these sheets instead of main alone (Leads, L4). pdfColumns: a narrower set of main's columns for the PDF.
 */
export type ReportData = { main: Dataset; summary?: Dataset; truncated: boolean; sheets?: { name: string; data: Dataset }[]; pdfColumns?: Column[] };

const tr = (key: string) => t(key as MessageKey);
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const yesNo = (v: unknown) => tr(v ? "reports.yes" : "reports.no");
const pct = (part: number, whole: number) => (whole ? Math.round((part * 100) / whole) : null);

const col = (key: string, kind: Column["kind"] = "text", label?: string): Column => ({ key, kind, label: (label ?? `reports.col.${key}`) as MessageKey });

const SALE_COLUMNS: Column[] = [
  col("approved_at", "datetime"), col("counting_month", "month"), col("agent"), col("team"), col("city"), col("branch"), col("product"),
  col("plan"), col("unit_price", "money"), col("months_paid", "int"), col("customer_type"), col("customer_name"), col("phone"),
  col("index_number"), col("amount", "money"), col("free_month"), col("on_hold"),
];
const SUMMARY_COLUMNS: Column[] = [
  col("label"), col("detail"), col("units", "int"), col("revenue", "money"), col("new_units", "int"), col("retention_units", "int"),
  col("free_month_units", "int"), col("on_hold_units", "int"),
];

type Raw = Record<string, unknown>;

/** Follow-up report → Every Customer (D-61). */
const lifeCol = (key: string, kind: Column["kind"] = "text"): Column => col(key, kind, `reports.lifetime.col.${key}`);
const LIFETIME_COLUMNS: Column[] = [
  lifeCol("full_name"), lifeCol("index_number"), lifeCol("branch"), lifeCol("city"), lifeCol("agent"), lifeCol("first_sale", "month"),
  lifeCol("latest_sale", "month"), lifeCol("approved_sales", "int"), lifeCol("months_with_us", "int"), lifeCol("times_expired", "int"),
  lifeCol("months_expired", "int"), lifeCol("expired_months"), lifeCol("status_now"),
];
const LIFETIME_PDF = ["full_name", "index_number", "branch", "first_sale", "latest_sale", "months_with_us", "times_expired", "months_expired", "expired_months", "status_now"];

/** Load a report for screen or export. `limit` caps the detail rows (screen preview) — exports use MAX_ROWS. */
export async function loadReport(report: ReportKey, f: ReportFilters, limit = MAX_ROWS): Promise<ReportData> {
  const p = reportPayload(f);
  const supabase = await client();

  switch (report) {
    case "sales":
    case "free_month": {
      const free = report === "free_month";
      const [sum, rows] = await Promise.all([
        supabase.rpc("report_sales_summary", { p, p_group: f.group ?? "city", p_free_only: free }),
        fetchAll<Raw>("report_sales_rows", { p, p_free_only: free }, limit + 1),
      ]);
      if (sum.error) throw new Error(sum.error.message);
      const total = await supabase.rpc("report_sales_summary", { p, p_group: "total", p_free_only: free });
      if (total.error) throw new Error(total.error.message);
      const summaryRows = ((sum.data ?? []) as Raw[]).map((r) => ({
        label: f.group === "month" ? String(r.label ?? "").slice(0, 7) : (r.label as string), detail: r.detail as string | null,
        units: num(r.units), revenue: num(r.revenue), new_units: num(r.new_units), retention_units: num(r.retention_units),
        free_month_units: num(r.free_month_units), on_hold_units: num(r.on_hold_units),
      }));
      const t0 = ((total.data ?? []) as Raw[])[0];
      if (t0) summaryRows.push({
        label: tr("reports.total"), detail: null, units: num(t0.units), revenue: num(t0.revenue), new_units: num(t0.new_units),
        retention_units: num(t0.retention_units), free_month_units: num(t0.free_month_units), on_hold_units: num(t0.on_hold_units),
      });
      return {
        summary: { columns: SUMMARY_COLUMNS, rows: summaryRows },
        main: {
          columns: SALE_COLUMNS,
          rows: rows.slice(0, limit).map((r) => ({
            ...(r as DataRow), unit_price: num(r.unit_price), amount: num(r.amount), customer_type: tr(`sales.types.${r.customer_type}`),
            free_month: yesNo(r.free_month), on_hold: yesNo(r.on_hold), counting_month: r.counting_month as string,
          })),
        },
        truncated: rows.length > limit,
      };
    }
    case "classification": {
      const { data, error } = await supabase.rpc("report_classification", { p });
      if (error) throw new Error(error.message);
      const rows = ((data ?? []) as Raw[]).map((r) => {
        const due = Number(r.follow_up_due);
        const done = Number(r.active) + Number(r.expire) + Number(r.not_reached);
        return { ...(r as DataRow), customer_type: tr(`sales.types.${r.customer_type}`), revenue: num(r.revenue), completion: pct(done, due) };
      });
      return {
        main: {
          columns: [col("customer_type"), col("units", "int"), col("revenue", "money"), col("follow_up_due", "int"), col("active", "int"),
            col("expire", "int"), col("not_reached", "int"), col("not_reviewed", "int"), col("open", "int"), col("completion", "pct")],
          rows,
        },
        truncated: false,
      };
    }
    case "follow_up": {
      // Monthly totals, then Every Customer (D-61): months with us and the months each customer was expired.
      const [totals, customers] = await Promise.all([
        supabase.rpc("report_follow_up", { p }),
        fetchAll<Raw>("report_follow_up_customers", { p }, limit + 1),
      ]);
      if (totals.error) throw new Error(totals.error.message);
      const summary: Dataset = {
        columns: [col("due_month", "month"), col("customer_type"), col("due", "int"), col("completed", "int"), col("active", "int"),
          col("expire", "int"), col("not_reached", "int"), col("not_reviewed", "int"), col("open", "int"), col("completion", "pct")],
        rows: ((totals.data ?? []) as Raw[]).map((r) => ({
          ...(r as DataRow), customer_type: tr(`sales.types.${r.customer_type}`), completion: pct(Number(r.completed), Number(r.due)),
        })),
      };
      const main: Dataset = {
        columns: LIFETIME_COLUMNS,
        rows: customers.slice(0, limit).map((r) => ({
          full_name: r.full_name as string, index_number: r.index_number as string | null, branch: r.branch as string, city: r.city as string,
          agent: r.agent as string, first_sale: r.first_sale as string | null, latest_sale: r.latest_sale as string | null,
          approved_sales: num(r.approved_sales), months_with_us: num(r.months_with_us), times_expired: num(r.times_expired),
          months_expired: num(r.months_expired), expired_months: monthList(r.expired_months), status_now: tr(`reports.lifetime.status.${r.status_now}`),
        })),
      };
      return {
        summary,
        main,
        truncated: customers.length > limit,
        pdfColumns: LIFETIME_COLUMNS.filter((c) => LIFETIME_PDF.includes(c.key)),
        sheets: [
          { name: tr("reports.lifetime.sheetTotals"), data: summary },
          { name: tr("reports.lifetime.sheetCustomers"), data: main },
        ],
      };
    }
    case "agents": {
      const rows = await fetchAll<Raw>("report_agents", { p }, limit + 1);
      return {
        main: {
          columns: [col("rank", "int"), col("full_name"), col("team"), col("units", "int"), col("units_target", "int"), col("achievement", "pct"),
            col("band"), col("revenue", "money"), col("new_units", "int"), col("retention_units", "int"), col("ftta", "int"), col("ftth", "int"),
            col("fttb", "int"), col("lte", "int")],
          rows: rows.slice(0, limit).map((r) => ({
            ...(r as DataRow), revenue: num(r.revenue), units_target: num(r.units_target),
            achievement: r.units_target ? pct(Number(r.units), Number(r.units_target)) : null,
            band: r.band ? tr(`reports.bands.${r.band}`) : null,
            full_name: r.is_active ? (r.full_name as string) : `${r.full_name} (${tr("targets.inactive").replace(/[()]/g, "")})`,
          })),
        },
        truncated: rows.length > limit,
      };
    }
    case "audit": {
      const rows = await fetchAll<Raw>("report_audit", { p }, limit + 1);
      return {
        main: {
          columns: [col("occurred_at", "datetime"), col("rule_name"), col("severity"), col("actor"), col("attempted"), col("matched_type"),
            col("case_no", "int"), col("case_status"), col("investigator")],
          rows: rows.slice(0, limit).map((r) => ({
            occurred_at: r.occurred_at as string, rule_name: (r.rule_name as string) ?? (r.rule_code as string),
            severity: tr(`audit.severity.${r.severity}`), actor: r.actor as string,
            attempted: Object.entries((r.attempted as Record<string, unknown>) ?? {}).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join("; "),
            matched_type: r.matched_type as string, case_no: num(r.case_no),
            case_status: r.case_status ? tr(`audit.statuses.${r.case_status}`) : null, investigator: r.investigator as string,
          })),
        },
        truncated: rows.length > limit,
      };
    }
    case "refunds": {
      const rows = await fetchAll<Raw>("report_refunds", { p }, MAX_ROWS);
      const sumBy = (s: string) => {
        const list = rows.filter((r) => r.status === s);
        return { label: tr(`refunds.statuses.${s}`), count: list.length, amount: list.reduce((a, r) => a + Number(r.amount), 0) };
      };
      return {
        summary: { columns: [col("label"), col("count", "int"), col("amount", "money")], rows: ["pending", "approved", "rejected"].map(sumBy) },
        main: {
          columns: [col("requested_at", "datetime"), col("status"), col("amount", "money"), col("amount_collected", "money"), col("reason"),
            col("customer_name"), col("branch"), col("city"), col("product"), col("agent"), col("requester"), col("decider"),
            col("decided_at", "datetime"), col("decision_note"), col("note")],
          rows: rows.slice(0, limit).map((r) => ({
            ...(r as DataRow), amount: num(r.amount), amount_collected: num(r.amount_collected), status: tr(`refunds.statuses.${r.status}`),
            reason: tr(`refunds.reasons.${r.reason}`),
          })),
        },
        truncated: rows.length > limit,
      };
    }
    case "leave": {
      const rows = await fetchAll<Raw>("report_leave", { p }, MAX_ROWS);
      const byType = (type: string) => {
        const list = rows.filter((r) => r.leave_type === type && r.status === "approved");
        return { label: tr(`leave.types.${type}`), count: list.length, working_days: list.reduce((a, r) => a + Number(r.working_days), 0) };
      };
      return {
        summary: { columns: [col("label"), col("count", "int", "reports.col.approvedRequests"), col("working_days", "int")], rows: ["annual", "sick", "maternity"].map(byType) },
        main: {
          columns: [col("full_name", "text", "reports.col.person"), col("department"), col("leave_type"), col("start_date", "date"), col("end_date", "date"),
            col("working_days", "int"), col("annual_left", "int"), col("sick_left", "int"), col("status"), col("reason"), col("requested_at", "datetime"), col("decider"), col("decided_at", "datetime"),
            col("decision_note"), col("override_reason"), col("medical_proof"), col("document"), col("cancel_reason")],
          rows: rows.slice(0, limit).map((r) => ({
            full_name: r.full_name as string, department: r.department as string, leave_type: tr(`leave.types.${r.leave_type}`),
            start_date: r.start_date as string, end_date: r.end_date as string, working_days: num(r.working_days), annual_left: r.annual_left == null ? null : num(r.annual_left),
            sick_left: num(r.sick_left), status: tr(`leave.statuses.${r.status}`),
            reason: r.reason as string, requested_at: r.requested_at as string, decider: r.decider as string, decided_at: r.decided_at as string,
            decision_note: r.decision_note as string, override_reason: r.override_reason as string,
            medical_proof: r.leave_type === "sick" ? tr(r.has_proof ? "reports.attached" : "reports.none") : null,
            document: r.status === "approved" ? tr(r.has_document ? "reports.attached" : "reports.missing") : null, cancel_reason: r.cancel_reason as string,
          })),
        },
        truncated: rows.length > limit,
      };
    }
    case "stock": {
      const { data, error } = await supabase.rpc("report_stock", { p });
      if (error) throw new Error(error.message);
      return {
        main: {
          columns: [col("location"), col("item"), col("opening", "int"), col("received", "int"), col("transferred_in", "int"),
            col("transferred_out", "int"), col("issued", "int"), col("returned_in", "int"), col("returned_out", "int"), col("adjusted", "int"),
            col("closing", "int"), col("in_transit", "int")],
          rows: (data ?? []) as DataRow[],
        },
        truncated: false,
      };
    }
    case "surveys":
      return loadSurveyReport(f, limit);
    case "vouchers":
      return loadVoucherReport(f, limit);
    case "leads":
      return loadLeadReport(f, limit);
    case "export_log": {
      const rows = await fetchAll<Raw>("report_export_log", { p }, limit + 1);
      return {
        main: {
          columns: [col("created_at", "datetime"), col("user_name"), col("report"), col("format"), col("filters"), col("row_count", "int")],
          rows: rows.slice(0, limit).map((r) => ({
            created_at: r.created_at as string, user_name: r.user_name as string, report: tr(`reports.names.${r.report}`),
            format: String(r.format).toUpperCase(),
            filters: Object.entries((r.filters as Record<string, unknown>) ?? {}).map(([k, v]) => `${k}=${v}`).join(", "),
            row_count: num(r.row_count),
          })),
        },
        truncated: rows.length > limit,
      };
    }
  }
}

/** Record an export (FR-REP-04). The database refuses anyone not allowed to export this report. */
export async function logExport(report: ReportKey, format: "csv" | "xlsx" | "pdf", f: ReportFilters, rows: number): Promise<void> {
  const { error } = await (await client()).rpc("log_export", { p_report: report, p_format: format, p_filters: reportPayload(f), p_rows: rows });
  if (error) throw new Error(error.message);
}
