import type { Metadata } from "next";
import { Info } from "lucide-react";
import { DashboardDenied, DashboardError, DashboardFrame, DashboardShell, loadDashboard, type Search } from "@/components/dashboard/frame";
import { Panel } from "@/components/dashboard/overview";
import { Empty, formatCount } from "@/components/dashboard/parts";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { percent, PRODUCT_ORDER, type Totals } from "@/lib/dashboard";
import { t, type MessageKey } from "@/lib/i18n";
import { formatUSD } from "@/lib/money";
import { getFigures } from "@/server/dashboard/queries";

export const metadata: Metadata = { title: t("nav.dashboardReports") };

type Row = Totals & { key: string; label: string };

/**
 * Performance Reports: on-screen summaries for the selected period by city, branch, product and agent.
 * Excel / PDF export arrives with Reports in Phase 15.
 */
async function Reports({ searchParams }: { searchParams: Search }) {
  const loaded = await loadDashboard(searchParams);
  if (!loaded) return <DashboardDenied />;
  const { filters } = loaded;
  let figures;
  try {
    figures = await getFigures(filters);
  } catch {
    return <DashboardError />;
  }
  const total = figures.get("period");
  const byUnits = (a: Row, b: Row) => b.units - a.units || b.revenue - a.revenue || a.label.localeCompare(b.label);
  const productOrder = (a: Row, b: Row) => (PRODUCT_ORDER as readonly string[]).indexOf(a.label) - (PRODUCT_ORDER as readonly string[]).indexOf(b.label);

  return (
    <DashboardFrame view="/dashboard/reports" loaded={loaded} description={t("dashboard.reports.description")} eligibleChip>
      <p className="flex items-center gap-2.5 rounded-[12px] border border-border bg-card px-4 py-3 text-[13.5px] text-muted-foreground">
        <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Info className="size-4 stroke-[1.9]" />
        </span>
        {t("dashboard.reports.exportLater")}
      </p>
      <div className="grid gap-3 md:gap-3.5 xl:grid-cols-2 xl:gap-4">
        <Summary title="dashboard.reports.byCity" first="dashboard.table.city" rows={figures.list("period", "city").sort(byUnits)} total={total} />
        <Summary title="dashboard.reports.byProduct" first="dashboard.table.product" rows={figures.list("period", "product").sort(productOrder)} total={total} />
        <Summary title="dashboard.reports.byBranch" first="dashboard.table.branch" rows={figures.list("period", "branch").sort(byUnits)} total={total} />
        <Summary title="dashboard.reports.byAgent" first="dashboard.table.agent" rows={figures.list("period", "agent").sort(byUnits)} total={total} />
      </div>
    </DashboardFrame>
  );
}

function Summary({ title, first, rows, total }: { title: MessageKey; first: MessageKey; rows: Row[]; total: Totals }) {
  return (
    <Panel title={t(title)} description={t("dashboard.reports.periodBody")}>
      {rows.length === 0 ? (
        <Empty text={t("dashboard.noSalesYet")} />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t(first)}</TableHead>
              <TableHead className="text-right">{t("dashboard.kpi.sales")}</TableHead>
              <TableHead className="text-right">{t("dashboard.table.share")}</TableHead>
              <TableHead className="text-right">{t("dashboard.kpi.revenue")}</TableHead>
              <TableHead className="text-right">{t("dashboard.kpi.new")}</TableHead>
              <TableHead className="text-right">{t("dashboard.kpi.retention")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.key}>
                <TableCell className="font-semibold">{r.label}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{formatCount(r.units)}</TableCell>
                <TableCell className="text-right tabular-nums">{percent(r.units, total.units) ?? 0}%</TableCell>
                <TableCell className="text-right tabular-nums">{formatUSD(r.revenue)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCount(r.newUnits)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCount(r.retentionUnits)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell className="font-semibold">{t("dashboard.table.total")}</TableCell>
              <TableCell className="text-right font-semibold tabular-nums">{formatCount(total.units)}</TableCell>
              <TableCell className="text-right tabular-nums">{total.units ? "100%" : "—"}</TableCell>
              <TableCell className="text-right font-semibold tabular-nums">{formatUSD(total.revenue)}</TableCell>
              <TableCell className="text-right tabular-nums">{formatCount(total.newUnits)}</TableCell>
              <TableCell className="text-right tabular-nums">{formatCount(total.retentionUnits)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      )}
    </Panel>
  );
}

export default function ReportsPage({ searchParams }: { searchParams: Search }) {
  return (
    <DashboardShell title={t("dashboard.reports.title")}>
      <Reports searchParams={searchParams} />
    </DashboardShell>
  );
}
