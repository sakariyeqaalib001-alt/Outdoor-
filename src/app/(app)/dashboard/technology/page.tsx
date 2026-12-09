import type { Metadata } from "next";
import { CalendarDays, DollarSign, Router } from "lucide-react";
import { CategoryBars } from "@/components/dashboard/charts";
import { DashboardDenied, DashboardError, DashboardFrame, DashboardShell, loadDashboard, type Search } from "@/components/dashboard/frame";
import { Composition, FigureList, InsightRow, Panel, PanelLink } from "@/components/dashboard/overview";
import { formatCount } from "@/components/dashboard/parts";
import { palette, productColors } from "@/lib/brand";
import { formatMonthLabel } from "@/lib/dates";
import { filterQuery, monthKey, percent, PRODUCT_ORDER, type Totals } from "@/lib/dashboard";
import { t } from "@/lib/i18n";
import { formatUSD } from "@/lib/money";
import { getFigures } from "@/server/dashboard/queries";

export const metadata: Metadata = { title: t("nav.dashboardTechnology") };

type ProductRow = { id: string; code: string; color: string; overall: Totals; month: Totals; period: Totals };

/** Technology Sales (owner's dashboard Part Two): FTTA, FTTH, FTTB and LTE, each on its own. */
async function Technology({ searchParams }: { searchParams: Search }) {
  const loaded = await loadDashboard(searchParams);
  if (!loaded) return <DashboardDenied />;
  const { filters, ctx, options } = loaded;
  let figures;
  try {
    figures = await getFigures(filters);
  } catch {
    return <DashboardError />;
  }
  const order = (code: string) => {
    const i = (PRODUCT_ORDER as readonly string[]).indexOf(code);
    return i === -1 ? 99 : i;
  };
  const products: ProductRow[] = options.products
    .filter((p) => !filters.product_id || p.id === filters.product_id)
    .map((p) => ({
      id: p.id,
      code: p.name,
      color: productColors[p.name] ?? palette.gray500,
      overall: figures.get("overall", "product", p.id),
      month: figures.get("month", "product", p.id),
      period: figures.get("period", "product", p.id),
    }))
    .sort((a, b) => order(a.code) - order(b.code));
  const overall = figures.get("overall");
  const month = figures.get("month");
  const monthName = formatMonthLabel(monthKey(ctx.current_month));
  const showPeriod = filters.period !== "month";
  const top = (pick: (p: ProductRow) => number) => [...products].sort((a, b) => pick(b) - pick(a))[0];
  const topUnits = top((p) => p.overall.units);
  const topRevenue = top((p) => p.overall.revenue);
  const topMonth = top((p) => p.month.units);
  const chart = (pick: (p: ProductRow) => number) => products.map((p) => ({ label: p.code, value: pick(p), color: p.color }));

  const noSales = t("dashboard.noSalesYet");
  const mixTotal = products.reduce((s, p) => s + p.overall.units, 0);

  return (
    <DashboardFrame view="/dashboard/technology" loaded={loaded} description={t("dashboard.technology.description")} eligibleChip>
      <div className="grid gap-3 md:grid-cols-2 md:gap-3.5 xl:gap-4 2xl:grid-cols-4">
        {products.map((p) => (
          <ProductCard
            key={p.id}
            product={p}
            share={percent(p.overall.units, overall.units)}
            showPeriod={showPeriod}
            href={`/dashboard/sales${filterQuery({ ...filters, product_id: p.id }, { bucket: "overall" })}`}
          />
        ))}
      </div>

      <div className="grid gap-3 md:gap-3.5 lg:grid-cols-2 xl:gap-4">
        <Panel title={t("dashboard.technology.unitsTitle")} description={t("dashboard.technology.overallBody")}>
          <CategoryBars data={chart((p) => p.overall.units)} valueLabel={t("dashboard.kpi.sales")} label={t("dashboard.technology.unitsTitle")} emptyText={noSales} />
        </Panel>
        <Panel title={t("dashboard.technology.revenueTitle")} description={t("dashboard.technology.overallBody")}>
          <CategoryBars data={chart((p) => p.overall.revenue)} kind="usd" valueLabel={t("dashboard.kpi.revenue")} label={t("dashboard.technology.revenueTitle")} emptyText={noSales} />
        </Panel>
        <Panel title={t("dashboard.technology.monthUnitsTitle")} description={monthName}>
          <CategoryBars data={chart((p) => p.month.units)} valueLabel={t("dashboard.kpi.sales")} label={t("dashboard.technology.monthUnitsTitle")} emptyText={noSales} />
        </Panel>
        <Panel title={t("dashboard.technology.monthRevenueTitle")} description={monthName}>
          <CategoryBars data={chart((p) => p.month.revenue)} kind="usd" valueLabel={t("dashboard.kpi.revenue")} label={t("dashboard.technology.monthRevenueTitle")} emptyText={noSales} />
        </Panel>
      </div>

      <div className="grid gap-3 md:gap-3.5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] xl:gap-4">
        <Panel title={t("dashboard.technology.mixTitle")} description={t("dashboard.technology.mixBody")}>
          <Composition
            layout="row"
            segments={products.map((p) => ({
              label: p.code,
              value: p.overall.units,
              display: formatCount(p.overall.units),
              pct: percent(p.overall.units, mixTotal),
              color: p.color,
            }))}
            total={formatCount(overall.units)}
            totalLabel={t("dashboard.technology.units")}
            label={t("dashboard.technology.mixTitle")}
          />
        </Panel>
        <Panel className="gap-2" title={t("dashboard.technology.insightsTitle")} description={t("dashboard.technology.insightsBody")}>
          <div className="flex flex-col [&>*:last-child]:border-b-0">
            <InsightRow
              icon={Router}
              label={t("dashboard.technology.highestUnits")}
              value={topUnits && topUnits.overall.units ? topUnits.code : "—"}
              note={topUnits && topUnits.overall.units ? t("dashboard.technology.shareNote", { pct: percent(topUnits.overall.units, overall.units) ?? 0 }) : noSales}
              empty={!(topUnits && topUnits.overall.units)}
              swatch={topUnits?.color}
            />
            <InsightRow
              icon={DollarSign}
              label={t("dashboard.technology.highestRevenue")}
              value={topRevenue && topRevenue.overall.revenue ? topRevenue.code : "—"}
              note={topRevenue && topRevenue.overall.revenue ? formatUSD(topRevenue.overall.revenue) : noSales}
              empty={!(topRevenue && topRevenue.overall.revenue)}
              swatch={topRevenue?.color}
            />
            <InsightRow
              icon={CalendarDays}
              label={t("dashboard.technology.topMonth", { month: monthName })}
              value={topMonth && topMonth.month.units ? topMonth.code : "—"}
              note={
                topMonth && topMonth.month.units
                  ? t("dashboard.technology.monthNote", { n: formatCount(topMonth.month.units), pct: percent(topMonth.month.units, month.units) ?? 0 })
                  : noSales
              }
              empty={!(topMonth && topMonth.month.units)}
              swatch={topMonth?.color}
            />
          </div>
        </Panel>
      </div>
    </DashboardFrame>
  );
}

/** One product: overall units and revenue on top, this month below (owner's Part Two A–D). */
function ProductCard({ product: p, share, showPeriod, href }: { product: ProductRow; share: number | null; showPeriod: boolean; href: string }) {
  return (
    <Panel
      className="gap-4"
      marker={p.color}
      title={p.code}
      description={t("dashboard.technology.shareOfUnits", { pct: share ?? 0 })}
      action={<PanelLink href={href}>{t("dashboard.viewSales")}</PanelLink>}
    >
      <FigureList
        className="grid-cols-2"
        items={[
          [t("dashboard.technology.overallUnits"), formatCount(p.overall.units)],
          [t("dashboard.technology.overallRevenue"), formatUSD(p.overall.revenue)],
        ]}
      />
      <FigureList
        size="md"
        className="grid-cols-2 border-t border-border/60 pt-3.5"
        items={[
          [t("dashboard.technology.monthUnits"), formatCount(p.month.units)],
          [t("dashboard.technology.monthRevenue"), formatUSD(p.month.revenue)],
        ]}
      />
      {showPeriod ? (
        <FigureList
          size="md"
          className="grid-cols-2 border-t border-border/60 pt-3.5"
          items={[
            [t("dashboard.technology.periodUnits"), formatCount(p.period.units)],
            [t("dashboard.technology.periodRevenue"), formatUSD(p.period.revenue)],
          ]}
        />
      ) : null}
    </Panel>
  );
}

export default function TechnologyPage({ searchParams }: { searchParams: Search }) {
  return (
    <DashboardShell title={t("dashboard.technology.title")}>
      <Technology searchParams={searchParams} />
    </DashboardShell>
  );
}
