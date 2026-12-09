import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ArrowRight, BarChart3, CirclePause, DollarSign, Hourglass, Repeat, Router, Send, ShoppingBag, Store, UserPlus, Wallet } from "lucide-react";
import { AppHeader } from "@/components/layout/app-header";
import { DashboardDenied, DashboardError, DashboardFrame, loadDashboard, type Search } from "@/components/dashboard/frame";
import { Composition, InsightRow, Legend, MonthBars, OverviewKpi, Panel, SplitStats, StatusCard, TargetProgress } from "@/components/dashboard/overview";
import { formatCount } from "@/components/dashboard/parts";
import { DashboardSkeleton } from "@/components/dashboard/skeleton";
import { bandColors, palette, segmentColors } from "@/lib/brand";
import { formatMonthLabel } from "@/lib/dates";
import { achievement, bandOfPercent, filterQuery, lastMonths, monthKey, percent, type Bucket, type Totals } from "@/lib/dashboard";
import { t } from "@/lib/i18n";
import { formatUSD } from "@/lib/money";
import { can, getAccess } from "@/server/auth/access";
import { getFigures, getPeople, getTrend } from "@/server/dashboard/queries";
import { getDashboardUnitTargets, getPersonBands } from "@/server/targets/queries";

export const metadata: Metadata = { title: t("nav.dashboardOverview") };

/** Sales Overview (BRD §9.1, owner's dashboard Part One A–B). */
async function Overview({ searchParams }: { searchParams: Search }) {
  const access = await getAccess();
  if (!can(access, "dashboard.read")) {
    // Stock Officers see only the stock part (D-42); everyone else without the dashboard gets the notice.
    if (can(access, "stock.read") && access.permissions["stock.read"] !== "own") redirect("/dashboard/operations");
    return <DashboardDenied />;
  }
  const loaded = await loadDashboard(searchParams);
  if (!loaded) return <DashboardDenied />;
  const { filters, ctx } = loaded;
  let data;
  try {
    const [figures, trend, people, personal, bands] = await Promise.all([
      getFigures(filters), getTrend(filters, 12), getPeople(filters), getDashboardUnitTargets(ctx.current_month), getPersonBands(ctx.current_month),
    ]);
    data = { figures, trend, people, personal, bands };
  } catch {
    return <DashboardError />;
  }
  const { figures, trend, people, personal, bands } = data;
  const link = (bucket: Bucket) => `/dashboard/sales${filterQuery(filters, { bucket })}`;
  const overall = figures.get("overall");
  const month = figures.get("month");
  const last = figures.get("last_month");
  const period = figures.get("period");
  const showPeriod = filters.period !== "month";
  const monthName = formatMonthLabel(monthKey(ctx.current_month));

  // Target: each person's monthly units target (own target where set, else Settings) added up; not meaningful with a
  // branch or product filter (D-42).
  const target = filters.branch_id || filters.product_id ? 0 : people.reduce((s, p) => s + (personal.get(p.user_id) ?? bands.get(p.user_id)?.target ?? ctx.target_units), 0);
  const pct = achievement(month.units, target);
  const band = bandOfPercent(pct, ctx.target_units, ctx.baseline_units);
  const topBranch = figures.list("month", "branch").sort((a, b) => b.units - a.units || b.revenue - a.revenue)[0];
  const topProduct = figures.list("month", "product").sort((a, b) => b.units - a.units || b.revenue - a.revenue)[0];

  const months = lastMonths(monthKey(ctx.current_month), 12);
  const totalsByMonth = new Map(trend.filter((r) => r.dim === "total").map((r) => [monthKey(r.month), r]));
  const trendData = months.map((m, i) => ({
    short: formatMonthLabel(m).slice(0, 3),
    full: formatMonthLabel(m),
    units: totalsByMonth.get(m)?.units ?? 0,
    current: i === months.length - 1,
  }));

  const lastNote = t("dashboard.kpi.lastMonth", { value: formatCount(last.units) });
  const share = (part: number, whole: Totals) => t("dashboard.kpi.shareOfMonth", { pct: percent(part, whole.units) ?? 0 });
  const submitted = figures.get("submitted_month").units;
  const pending = figures.get("pending").units;

  return (
    <DashboardFrame view="/" loaded={loaded} description={t("dashboard.overview.description")} eligibleChip>
      <div className="grid grid-cols-2 gap-3 md:gap-3.5 xl:grid-cols-4 xl:gap-4">
        <OverviewKpi icon={ShoppingBag} label={t("dashboard.kpi.overallSales")} value={formatCount(overall.units)} zero={!overall.units} note={t("dashboard.kpi.sinceStart")} href={link("overall")} />
        <OverviewKpi icon={DollarSign} label={t("dashboard.kpi.overallRevenue")} value={formatUSD(overall.revenue)} zero={!overall.revenue} note={t("dashboard.kpi.sinceStart")} href={link("overall")} />
        <OverviewKpi icon={BarChart3} label={t("dashboard.kpi.monthSales")} value={formatCount(month.units)} zero={!month.units} note={`${monthName} · ${lastNote}`} href={link("month")} />
        <OverviewKpi
          icon={Wallet}
          label={t("dashboard.kpi.monthRevenue")}
          value={formatUSD(month.revenue)}
          zero={!month.revenue}
          note={`${monthName} · ${t("dashboard.kpi.lastMonth", { value: formatUSD(last.revenue) })}`}
          href={link("month")}
        />
      </div>

      <SplitStats
        items={[
          { icon: UserPlus, label: t("dashboard.kpi.overallNew"), value: formatCount(overall.newUnits), zero: !overall.newUnits, pct: percent(overall.newUnits, overall.units), color: segmentColors.new, note: t("dashboard.kpi.shareOfAll", { pct: percent(overall.newUnits, overall.units) ?? 0 }), href: link("overall") },
          { icon: Repeat, label: t("dashboard.kpi.overallRetention"), value: formatCount(overall.retentionUnits), zero: !overall.retentionUnits, pct: percent(overall.retentionUnits, overall.units), color: segmentColors.retention, note: t("dashboard.kpi.shareOfAll", { pct: percent(overall.retentionUnits, overall.units) ?? 0 }), href: link("overall") },
          { icon: UserPlus, label: t("dashboard.kpi.monthNew"), value: formatCount(month.newUnits), zero: !month.newUnits, pct: percent(month.newUnits, month.units), color: segmentColors.new, note: share(month.newUnits, month), href: link("month") },
          { icon: Repeat, label: t("dashboard.kpi.monthRetention"), value: formatCount(month.retentionUnits), zero: !month.retentionUnits, pct: percent(month.retentionUnits, month.units), color: segmentColors.retention, note: share(month.retentionUnits, month), href: link("month") },
        ]}
      />

      {showPeriod ? (
        <Panel
          title={t("dashboard.overview.periodTitle")}
          description={t("dashboard.overview.periodBody")}
          action={
            <a href={link("period")} className="flex items-center gap-1 text-[13.5px] font-semibold text-brand-link underline-offset-4 hover:underline">
              {t("dashboard.viewSales")}
              <ArrowRight aria-hidden="true" className="size-3.5 stroke-2" />
            </a>
          }
        >
          <dl className="grid grid-cols-2 gap-4 md:grid-cols-4">
            {[
              [t("dashboard.kpi.sales"), formatCount(period.units)],
              [t("dashboard.kpi.revenue"), formatUSD(period.revenue)],
              [t("dashboard.kpi.new"), formatCount(period.newUnits)],
              [t("dashboard.kpi.retention"), formatCount(period.retentionUnits)],
            ].map(([k, v]) => (
              <div key={k} className="flex flex-col gap-0.5">
                <dt className="text-[13px] text-muted-foreground">{k}</dt>
                <dd className="text-xl font-semibold text-foreground tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
        </Panel>
      ) : null}

      <div className="grid gap-3 md:grid-cols-2 md:gap-3.5 xl:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)_minmax(0,1.05fr)] xl:gap-4">
        <Panel
          className="md:col-span-2 xl:col-span-1"
          title={t("dashboard.overview.trendTitle")}
          description={t("dashboard.overview.trendBody")}
          action={<Legend label={t("dashboard.kpi.sales")} />}
        >
          <MonthBars data={trendData} label={t("dashboard.overview.trendTitle")} />
        </Panel>
        <Panel title={t("dashboard.overview.compositionTitle")} description={t("dashboard.overview.compositionBody")}>
          <Composition
            segments={[
              { label: t("dashboard.kpi.new"), value: overall.newUnits, display: formatCount(overall.newUnits), pct: percent(overall.newUnits, overall.newUnits + overall.retentionUnits), color: segmentColors.new },
              { label: t("dashboard.kpi.retention"), value: overall.retentionUnits, display: formatCount(overall.retentionUnits), pct: percent(overall.retentionUnits, overall.newUnits + overall.retentionUnits), color: segmentColors.retention },
            ]}
            total={formatCount(overall.units)}
            totalLabel={t("dashboard.overview.total")}
            label={t("dashboard.overview.compositionTitle")}
          />
        </Panel>
        <Panel className="gap-2" title={t("dashboard.overview.insightsTitle")} description={t("dashboard.overview.insightsBody", { month: monthName })}>
          <div className="flex flex-col">
            <InsightRow
              icon={Store}
              label={t("dashboard.overview.topBranch")}
              value={topBranch?.label ?? "—"}
              note={topBranch ? t("dashboard.unitsCount", { n: formatCount(topBranch.units) }) : t("dashboard.noSalesYet")}
              empty={!topBranch}
            />
            <InsightRow
              icon={Router}
              label={t("dashboard.overview.topProduct")}
              value={topProduct?.label ?? "—"}
              note={topProduct ? t("dashboard.unitsCount", { n: formatCount(topProduct.units) }) : t("dashboard.noSalesYet")}
              empty={!topProduct}
            />
            <TargetProgress
              label={t("dashboard.overview.targetProgress")}
              value={pct === null ? "—" : `${pct}%`}
              pct={pct}
              color={band ? bandColors[band] : palette.gray300}
              note={target ? t("dashboard.overview.targetNote", { actual: formatCount(month.units), target: formatCount(target) }) : t("dashboard.target.notApplicable")}
            />
          </div>
        </Panel>
      </div>

      {/* Submitted vs Eligible, side by side (BRD §9.1 — every figure says which it is). */}
      <div className="grid gap-3 md:grid-cols-3 md:gap-3.5 xl:gap-4">
        <StatusCard icon={Send} iconColor={palette.green700} label={t("dashboard.kpi.submittedMonth")} value={formatCount(submitted)} zero={!submitted} note={t("dashboard.definition.submitted")} submitted />
        <StatusCard icon={Hourglass} iconColor={palette.orange300} iconText={palette.gray900} label={t("dashboard.kpi.pending")} value={formatCount(pending)} zero={!pending} note={t("dashboard.kpi.pendingNote")} submitted href={link("pending")} />
        <StatusCard icon={CirclePause} iconColor={palette.blue700} label={t("dashboard.kpi.onHold")} value={formatCount(month.onHoldUnits)} zero={!month.onHoldUnits} note={t("dashboard.kpi.onHoldNote")} />
      </div>
    </DashboardFrame>
  );
}

export default function DashboardPage({ searchParams }: { searchParams: Search }) {
  return (
    <>
      <AppHeader title={t("dashboard.overview.title")} titleInPageOnMobile />
      <div className="flex flex-1 flex-col gap-4 bg-muted/50 px-4 pt-4 pb-7 md:px-6 md:pt-[18px] md:pb-8 xl:px-8 xl:pt-5 xl:pb-10">
        <h1 className="text-xl text-foreground normal-case md:hidden">{t("dashboard.overview.title")}</h1>
        <Suspense fallback={<DashboardSkeleton />}>
          <Overview searchParams={searchParams} />
        </Suspense>
      </div>
    </>
  );
}
