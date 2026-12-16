import { t, type MessageKey } from "@/lib/i18n";
import { exportFileName, isReport, parseReportFilters, statusChoices, type ReportFilters, type ReportKey } from "@/lib/reports";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { exportAllowed, isRateLimitError, rateLimited } from "@/server/exports/rate";
import { getCatalogue, getReportOptions, loadReport, logExport, type ReportOptions } from "@/server/reports/data";
import { csvStream, xlsxBuffer, xlsxWorkbook } from "@/server/reports/files";
import { pdfBytes, PDF_MAX_ROWS } from "@/server/reports/pdf";

/**
 * Report export (Phase 15, FR-REP-04, D-26, D-45): GET /api/reports/<report>?format=csv|xlsx|pdf&<filters>.
 * Signed-in users only (the proxy sends others to sign in). The database decides: the report must be in the
 * caller's catalogue with export allowed, and public.log_export refuses anyone else — so nothing is sent
 * without a row in export_log. Answers carry no data on refusal.
 */
function describe(report: ReportKey, f: ReportFilters, o: ReportOptions): string {
  const name = (list: { id: string; name: string }[], id?: string) => list.find((x) => x.id === id)?.name ?? id;
  // A chosen voucher campaign shows all its cards whatever the period (V5), so the period is not listed then.
  const parts = f.campaign ? [] : [`${t("reports.filters.period")}: ${t(`reports.periods.${f.period}` as MessageKey)}${f.at ? ` ${f.at}` : ""}${f.from ? ` ${f.from} – ${f.to}` : ""}`];
  if (f.city_id) parts.push(`${t("reports.filters.city")}: ${name(o.cities, f.city_id)}`);
  if (f.branch_id) parts.push(`${t("reports.filters.branch")}: ${name(o.branches, f.branch_id)}`);
  if (f.product_id) parts.push(`${t("reports.filters.product")}: ${name(o.products, f.product_id)}`);
  if (f.plan_id) parts.push(`${t("reports.filters.plan")}: ${name(o.plans, f.plan_id)}`);
  if (f.agent_id) parts.push(`${t("reports.filters.agent")}: ${name(o.people, f.agent_id)}`);
  if (f.service) parts.push(`${t("reports.filters.service")}: ${f.service === "other" ? t("reports.leadReport.other") : name(o.products, f.service)}`);
  if (f.status) {
    const s = statusChoices(report);
    parts.push(`${t(s.label)}: ${t(`${s.labels}.${f.status}` as MessageKey)}`);
  }
  if (f.rule) parts.push(`${t("reports.filters.rule")}: ${f.rule}`);
  if (f.campaign) parts.push(`${t("reports.filters.campaign")}: ${name(o.campaigns, f.campaign)}`);
  if (f.survey) parts.push(`${t("reports.filters.survey")}: ${t(`surveys.projects.${f.survey}` as MessageKey)}`);
  return parts.join(" · ");
}

export async function GET(request: Request, ctx: { params: Promise<{ report: string }> }) {
  const { report } = await ctx.params;
  const url = new URL(request.url);
  const format = url.searchParams.get("format");
  if (!isReport(report) || (format !== "csv" && format !== "xlsx" && format !== "pdf")) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }
  const supabase = await createSupabaseServerClient();
  if (supabase && !(await exportAllowed(supabase))) return rateLimited();

  try {
    const catalogue = await getCatalogue();
    if (!catalogue.some((c) => c.report === report && c.can_export)) {
      return Response.json({ error: "forbidden" }, { status: 403 });
    }
    const filters = parseReportFilters(report, Object.fromEntries(url.searchParams));
    const [data, options] = await Promise.all([loadReport(report, filters), getReportOptions(report)]);
    await logExport(report, format, filters, format === "pdf" ? Math.min(data.main.rows.length, PDF_MAX_ROWS) : data.main.rows.length);

    const generatedAt = new Date();
    const header = { title: t(`reports.names.${report}` as MessageKey), generatedAt, filters: describe(report, filters, options) };
    const headers = {
      "Content-Disposition": `attachment; filename="${exportFileName(report, format, generatedAt)}"`,
      "Cache-Control": "no-store",
    };
    if (format === "pdf") {
      const pdfData = data.pdfColumns ? { ...data, main: { ...data.main, columns: data.pdfColumns } } : data;
      const { bytes } = await pdfBytes(pdfData, header, {
        summaryHeading: t(`reports.summaryTitle.${report}` as MessageKey),
        rowsHeading: t(report === "surveys" ? "reports.rowsTitleSurveys" : report === "vouchers" ? "reports.rowsTitleVouchers" : report === "leads" ? "reports.rowsTitleLeads" : report === "follow_up" ? "reports.rowsTitleFollowUp" : "reports.rowsTitle"),
        boldLastSummary: report === "sales" || report === "free_month" || report === "vouchers" || report === "leads" || (report === "surveys" && !filters.survey),
      });
      return new Response(new Uint8Array(bytes), { headers: { ...headers, "Content-Type": "application/pdf" } });
    }
    if (format === "csv") {
      return new Response(csvStream(data.main, header), { headers: { ...headers, "Content-Type": "text/csv; charset=utf-8" } });
    }
    const bytes = data.sheets ? await xlsxWorkbook(data.sheets, header) : await xlsxBuffer(data.main, header);
    return new Response(new Uint8Array(bytes), {
      headers: { ...headers, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
    });
  } catch (error) {
    const message = (error as Error).message ?? "";
    if (isRateLimitError(message)) return rateLimited();
    if (message.includes("not allowed")) return Response.json({ error: "forbidden" }, { status: 403 });
    if (message.includes("PERIOD_INVALID")) return Response.json({ error: "period" }, { status: 400 });
    console.error(`[reports] export failed for ${report}`);
    return Response.json({ error: "failed" }, { status: 500 });
  }
}
