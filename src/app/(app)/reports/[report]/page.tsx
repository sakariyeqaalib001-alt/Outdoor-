import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Download, TriangleAlert } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { formatCount } from "@/components/dashboard/parts";
import { PageShell } from "@/components/layout/page-shell";
import { Notice } from "@/components/notice";
import { ListSkeleton } from "@/components/page-skeleton";
import { CARD, PAD, Panel } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { businessMonth, formatBusinessDateTime } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { isReport, parseReportFilters, reportQuery, type ReportKey } from "@/lib/reports";
import { cn } from "@/lib/utils";
import { getCatalogue, getReportOptions, loadReport } from "@/server/reports/data";
import { ReportFilterBar } from "../report-filters";
import { ReportTable } from "../report-table";

export const metadata: Metadata = { title: t("nav.reports") };

type Props = { params: Promise<{ report: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

const PREVIEW = 200;

/**
 * One report (FR-REP-01…05): filters, totals, the rows behind them (first 200 on screen) and CSV / Excel export.
 * Redesign R8: a header card with the downloads, the filters as pills, and titled boxes. When the period is refused
 * the message shows inside the page, so the filters stay there to change it.
 */
async function Report({ params, searchParams }: Props) {
  const [{ report }, query] = await Promise.all([params, searchParams]);
  if (!isReport(report)) return <AccessDenied />;
  const catalogue = await getCatalogue();
  const entry = catalogue.find((c) => c.report === report);
  if (!entry) return <AccessDenied />;
  const filters = parseReportFilters(report, query);
  const now = new Date();

  const optionsLoad = getReportOptions(report).catch(() => null);
  let data: Awaited<ReturnType<typeof loadReport>> | null = null;
  let failed: MessageKey | null = null;
  try {
    data = await loadReport(report, filters, PREVIEW);
  } catch (error) {
    failed = (error as Error).message.includes("PERIOD_INVALID") ? "reports.periodInvalid" : "reports.failed";
  }
  const options = await optionsLoad;
  if (!options && failed) return <Notice icon={TriangleAlert} body={t(failed)} />;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Mogadishu" }).format(now);

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <Link href="/reports" className="inline-flex w-fit items-center gap-1.5 text-[13.5px] font-semibold text-brand-link underline-offset-4 hover:underline">
        <ArrowLeft className="size-4 stroke-2" aria-hidden="true" />
        {t("reports.back")}
      </Link>

      <section className={cn(CARD, PAD, "flex flex-col gap-4 shadow-[0_1px_2px_rgb(41_48_51/0.04)]")}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <h2 className="text-xl leading-tight break-words text-foreground normal-case">{t(`reports.names.${report}` as MessageKey)}</h2>
            <p className="max-w-3xl text-[13px] text-muted-foreground">{t(`reports.about.${report}` as MessageKey)}</p>
          </div>
          {entry.can_export && data ? (
            <div className="flex flex-wrap gap-2">
              {(["xlsx", "csv", "pdf"] as const).map((f) => (
                <Button key={f} asChild variant="outline" className="h-11 md:h-9">
                  <a href={`/api/reports/${report}${reportQuery(filters, { format: f })}`} download>
                    <Download aria-hidden="true" />{t(f === "csv" ? "reports.exportCsv" : f === "pdf" ? "reports.exportPdf" : "reports.exportXlsx")}
                  </a>
                </Button>
              ))}
            </div>
          ) : null}
        </div>
        <p className="border-t border-border/60 pt-3 text-xs text-muted-foreground">
          {t("reports.generatedLine", { at: formatBusinessDateTime(now) })} · {t(`reports.basis.${report}` as MessageKey)}
        </p>
      </section>

      {options ? <ReportFilterBar report={report as ReportKey} filters={filters} current={businessMonth(now)} today={today} options={options} /> : null}

      {failed || !data ? (
        <Notice icon={TriangleAlert} body={t(failed ?? "reports.failed")} />
      ) : (
        <>
          {data.summary ? (
            <Panel title={t(`reports.summaryBox.${report}` as MessageKey)}>
              <ReportTable data={data.summary} empty={t("reports.empty")} totalLast={report === "sales" || report === "free_month" || report === "vouchers" || report === "leads" || (report === "surveys" && !filters.survey)} wrapHeads={report === "surveys"} />
            </Panel>
          ) : null}
          <Panel
            title={t(!data.summary ? "reports.resultsTitle" : report === "surveys" ? "reports.rowsBoxSurveys" : report === "vouchers" ? "reports.rowsBoxVouchers" : report === "leads" ? "reports.rowsBoxLeads" : report === "follow_up" ? "reports.rowsBoxFollowUp" : "reports.rowsBox")}
            description={
              data.truncated
                ? t("reports.truncated", { n: PREVIEW })
                : t(data.main.rows.length === 1 ? "reports.rowsOne" : "reports.rowsCount", { n: formatCount(data.main.rows.length) })
            }
          >
            <ReportTable data={data.main} empty={t("reports.empty")} />
          </Panel>
        </>
      )}
    </div>
  );
}

export default function ReportPage(props: Props) {
  return (
    <PageShell title={t("reports.title")} fallback={<ListSkeleton pills={3} tiles={0} />}>
      <Report {...props} />
    </PageShell>
  );
}
