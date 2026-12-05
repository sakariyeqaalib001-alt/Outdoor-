import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ArrowLeft, Download } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { AppHeader } from "@/components/layout/app-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { businessMonth, formatBusinessDateTime } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { isReport, parseReportFilters, reportQuery, type ReportKey } from "@/lib/reports";
import { recentMonths } from "@/lib/sales";
import { getCatalogue, getReportOptions, loadReport } from "@/server/reports/data";
import { ReportFilterBar } from "../report-filters";
import { ReportTable } from "../report-table";

export const metadata: Metadata = { title: t("nav.reports") };

type Props = { params: Promise<{ report: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

const PREVIEW = 200;

/** One report (FR-REP-01…05): filters, totals, the rows behind them (first 200 on screen) and CSV / Excel export. */
async function Report({ params, searchParams }: Props) {
  const [{ report }, query] = await Promise.all([params, searchParams]);
  if (!isReport(report)) return <AccessDenied />;
  const catalogue = await getCatalogue();
  const entry = catalogue.find((c) => c.report === report);
  if (!entry) return <AccessDenied />;
  const filters = parseReportFilters(report, query);
  const now = new Date();
  const months = recentMonths(businessMonth(now), 24);

  let loaded;
  try {
    const [data, options] = await Promise.all([loadReport(report, filters, PREVIEW), getReportOptions()]);
    loaded = { data, options };
  } catch (error) {
    const period = (error as Error).message.includes("PERIOD_INVALID");
    return <p className="rounded-lg border bg-white p-6 text-center text-sm text-muted-foreground">{t(period ? "reports.periodInvalid" : "reports.failed")}</p>;
  }
  const { data, options } = loaded;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Mogadishu" }).format(now);

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/reports" className="inline-flex items-center gap-1 text-sm text-brand-link hover:underline">
            <ArrowLeft className="size-4" aria-hidden="true" />{t("reports.back")}
          </Link>
          <h2 className="mt-2 text-lg text-foreground">{t(`reports.names.${report}` as MessageKey)}</h2>
          <p className="text-sm text-muted-foreground">{t(`reports.about.${report}` as MessageKey)}</p>
        </div>
        {entry.can_export ? (
          <div className="flex gap-2">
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
      <ReportFilterBar report={report as ReportKey} filters={filters} months={months} today={today} options={options} />
      <p className="text-xs text-muted-foreground">
        {t("reports.generatedLine", { at: formatBusinessDateTime(now) })} · {t(`reports.basis.${report}` as MessageKey)}
      </p>

      {data.summary ? (
        <section className="grid gap-2">
          <h2 className="text-base text-foreground">{t(`reports.summaryTitle.${report}` as MessageKey)}</h2>
          <ReportTable data={data.summary} empty={t("reports.empty")} totalLast={report === "sales" || report === "free_month"} />
        </section>
      ) : null}

      <section className="grid gap-2">
        {data.summary ? <h2 className="text-base text-foreground">{t("reports.rowsTitle")}</h2> : null}
        <ReportTable data={data.main} empty={t("reports.empty")} />
        {data.truncated ? <p className="text-xs text-muted-foreground">{t("reports.truncated", { n: PREVIEW })}</p> : null}
      </section>
    </div>
  );
}

export default function ReportPage(props: Props) {
  return (
    <>
      <AppHeader title={t("reports.title")} />
      <div className="p-4 md:p-6">
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <Report {...props} />
        </Suspense>
      </div>
    </>
  );
}
