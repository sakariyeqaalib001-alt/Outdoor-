import type { Metadata } from "next";
import Link from "next/link";
import { AlarmClock, BadgeCheck, Download, Flame, Hourglass, Magnet, Percent, Snowflake, Sprout } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { Composition, FigureList, MonthBars, OverviewKpi } from "@/components/dashboard/overview";
import { Empty, formatCount } from "@/components/dashboard/parts";
import { PageShell } from "@/components/layout/page-shell";
import { ListSkeleton } from "@/components/page-skeleton";
import { Panel } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { palette, productColors } from "@/lib/brand";
import { businessMonth, businessToday, formatDateOnly, formatMonthLabel, formatPickLabel, MONTH_NAMES, pickedMonth } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { getLeadDashboard, getLeadFilterOptions, getLeadPeople, type LeadPerf } from "@/server/leads/queries";
import { DashboardFilters, type BoardFilterValues } from "./dashboard-filters";

export const metadata: Metadata = { title: t("nav.leadDashboard") };

type Search = Promise<Record<string, string | string[] | undefined>>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const pctOf = (part: number, whole: number) => (whole > 0 ? Math.round((part * 100) / whole) : null);
const pct = (n: number | null) => (n === null ? "—" : `${n}%`);
const STATUS_COLORS = { hot: palette.orange700, potential: palette.orange300, cold: palette.blue500 } as const;

/** Leads / Hot / Converted / Conversion % / Overdue per agent, branch or city. */
function PerfTable({ rows, first, detail }: { rows: LeadPerf[]; first: string; detail?: (r: LeadPerf) => string | null | undefined }) {
  if (rows.length === 0) return <Empty text={t("leads.board.none")} />;
  return (
    <Table className="min-w-[520px]">
      <TableHeader>
        <TableRow>
          <TableHead>{first}</TableHead>
          <TableHead className="text-right">{t("leads.board.leads")}</TableHead>
          <TableHead className="text-right">{t("leads.statuses.hot")}</TableHead>
          <TableHead className="text-right">{t("leads.outcomes.converted")}</TableHead>
          <TableHead className="text-right">{t("leads.board.rate")}</TableHead>
          <TableHead className="text-right">{t("leads.overdue")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={`${r.name}-${detail?.(r) ?? ""}`}>
            <TableCell className="whitespace-normal">
              <span className="font-semibold">{r.name}</span>
              {detail?.(r) ? <span className="block text-xs text-muted-foreground">{detail(r)}</span> : null}
            </TableCell>
            <TableCell className="text-right tabular-nums">{formatCount(r.leads)}</TableCell>
            <TableCell className="text-right tabular-nums">{formatCount(r.hot)}</TableCell>
            <TableCell className="text-right tabular-nums">{formatCount(r.converted)}</TableCell>
            <TableCell className="text-right tabular-nums">{pct(pctOf(r.converted, r.leads))}</TableCell>
            <TableCell className="text-right tabular-nums">{formatCount(r.overdue)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/**
 * Lead Dashboard (Lead Management L3, D-59): leads registered in the chosen month or year that the viewer may see —
 * Team Leader their team, Branch Manager their branch, Marketing Manager and Super Admin all. Built like the other
 * dashboards (R1–R3): tiles, share rings, the trend bars and performance tables.
 */
async function Board({ searchParams }: { searchParams: Search }) {
  const access = await getAccess();
  if (!can(access, "leads.dashboard")) return <AccessDenied />;
  const params = await searchParams;
  const get = (k: string) => (typeof params[k] === "string" ? (params[k] as string) : "");
  const current = businessMonth(new Date());
  const values: BoardFilterValues = {
    period: pickedMonth(get("period") || undefined, current, { wholeYear: true }),
    city_id: UUID.test(get("city_id")) ? get("city_id") : "",
    branch_id: UUID.test(get("branch_id")) ? get("branch_id") : "",
    agent_id: UUID.test(get("agent_id")) ? get("agent_id") : "",
    service: get("service") === "other" || UUID.test(get("service")) ? get("service") : "",
  };
  const [d, options, people] = await Promise.all([
    getLeadDashboard(Object.fromEntries(Object.entries(values).filter(([, v]) => v))),
    getLeadFilterOptions(),
    getLeadPeople(),
  ]);
  const tl = d.tiles;
  const rate = pctOf(tl.converted, tl.total);
  const today = businessToday();

  // Trend bars: every day of the month, or every month of the year.
  const counts = new Map(d.trend.map((x) => [x.key, x.n]));
  const bars = d.year
    ? MONTH_NAMES.map((m) => {
        const key = `${d.from.slice(0, 4)}-${m.value}`;
        return { short: m.name.slice(0, 3), full: formatMonthLabel(key), units: counts.get(key) ?? 0, current: key === current };
      })
    : Array.from({ length: Number(d.to.slice(8, 10)) }, (_, i) => {
        const day = i + 1;
        const key = `${d.from.slice(0, 7)}-${String(day).padStart(2, "0")}`;
        return { short: day === 1 || day % 5 === 0 ? String(day) : "", full: formatDateOnly(key), units: counts.get(key) ?? 0, current: key === today };
      });
  // Download (L4 answer d): Reports → Leads with the same month or year and filters.
  const reportQuery = new URLSearchParams(
    Object.entries({
      period: d.year ? "year" : "month", at: d.year ? `${values.period.slice(0, 4)}-01` : values.period,
      city_id: values.city_id, branch_id: values.branch_id, agent_id: values.agent_id, service: values.service,
    }).filter(([, v]) => v)
  ).toString();
  const services = [...options.products.map((p) => ({ id: p.id, name: p.code })), { id: "other", name: t("leads.service.other") }];

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <DashboardFilters
        values={values}
        current={current}
        cities={access.permissions["leads.read"] === "all" ? options.cities : undefined}
        branches={options.branches}
        people={people}
        services={services}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-muted-foreground">{t("leads.board.basis", { period: formatPickLabel(values.period) })}</p>
        {can(access, "reports.read") ? (
          <Button asChild variant="outline" className="h-11 md:h-9">
            <Link href={`/reports/leads?${reportQuery}`}>
              <Download aria-hidden="true" />
              {t("leads.board.download")}
            </Link>
          </Button>
        ) : null}
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-3.5 xl:gap-4">
        <OverviewKpi icon={Magnet} zero={tl.total === 0} label={t("leads.board.total")} value={formatCount(tl.total)} wrapLabel />
        <OverviewKpi icon={Flame} zero={tl.hot === 0} label={t("leads.kpi.hot")} value={formatCount(tl.hot)} wrapLabel />
        <OverviewKpi icon={Sprout} zero={tl.potential === 0} label={t("leads.kpi.potential")} value={formatCount(tl.potential)} wrapLabel />
        <OverviewKpi icon={Snowflake} zero={tl.cold === 0} label={t("leads.kpi.cold")} value={formatCount(tl.cold)} wrapLabel />
        <OverviewKpi icon={BadgeCheck} zero={tl.converted === 0} label={t("leads.kpi.converted")} value={formatCount(tl.converted)} wrapLabel />
        <OverviewKpi icon={Percent} zero={!rate} label={t("leads.board.rate")} value={pct(rate)} note={t("leads.board.rateNote")} wrapLabel />
        <OverviewKpi icon={AlarmClock} zero={tl.overdue === 0} label={t("leads.kpi.overdue")} value={formatCount(tl.overdue)} wrapLabel />
        <OverviewKpi icon={Hourglass} zero={tl.stale === 0} label={t("leads.kpi.stale")} value={formatCount(tl.stale)} wrapLabel />
      </div>
      <div className="grid gap-4 md:gap-[18px] lg:grid-cols-2 xl:gap-5">
        <Panel title={t("leads.board.classTitle")} description={t("leads.board.classBody")}>
          <Composition
            segments={(["hot", "potential", "cold"] as const).map((s) => ({
              label: t(`leads.statuses.${s}`), value: tl[s], display: formatCount(tl[s]), pct: pctOf(tl[s], tl.total), color: STATUS_COLORS[s],
            }))}
            total={formatCount(tl.total)}
            totalLabel={t("leads.board.leads")}
            label={t("leads.board.classTitle")}
          />
        </Panel>
        <Panel title={t("leads.board.serviceTitle")} description={t("leads.board.serviceBody")}>
          <Composition
            segments={d.services.map((s) => ({
              label: s.other ? t("leads.service.other") : s.label, value: s.n, display: formatCount(s.n), pct: pctOf(s.n, tl.total),
              color: s.other ? palette.gray500 : productColors[s.label] ?? palette.green300,
            }))}
            total={formatCount(tl.total)}
            totalLabel={t("leads.board.leads")}
            label={t("leads.board.serviceTitle")}
          />
        </Panel>
      </div>
      <Panel title={t(d.year ? "leads.board.trendYear" : "leads.board.trendMonth")} description={t("leads.board.trendBody")}>
        <MonthBars data={bars} label={t(d.year ? "leads.board.trendYear" : "leads.board.trendMonth")}
          countText={(n) => t(n === 1 ? "leads.board.countOne" : "leads.board.count", { n: formatCount(n) })} emptyText={t("leads.board.noLeads")} />
      </Panel>
      <Panel title={t("leads.board.agentTitle")} description={t("leads.board.perfBody")}>
        <PerfTable rows={d.agents} first={t("leads.col.agent")} detail={(r) => r.team} />
      </Panel>
      <div className="grid gap-4 md:gap-[18px] lg:grid-cols-2 xl:gap-5">
        <Panel title={t("leads.board.branchTitle")} description={t("leads.board.branchBody")}>
          <PerfTable rows={d.branches} first={t("leads.col.branch")} detail={(r) => r.city} />
        </Panel>
        <Panel title={t("leads.board.cityTitle")}>
          <PerfTable rows={d.cities} first={t("leads.filters.city")} />
        </Panel>
      </div>
      <Panel title={t("leads.board.followTitle")} description={t("leads.board.followBody")}>
        <FigureList className="grid-cols-2 sm:grid-cols-5" items={[
          [t("leads.outcomes.open"), formatCount(tl.open)],
          [t("leads.kpi.dueToday"), formatCount(tl.due_today)],
          [t("leads.kpi.overdue"), formatCount(tl.overdue)],
          [t("leads.kpi.stale"), formatCount(tl.stale)],
          [t("leads.outcomes.lost"), formatCount(tl.lost)],
        ]} />
        {d.lost_reasons.length ? (
          <div className="flex flex-col gap-2 border-t border-border/60 pt-4">
            <p className="text-[13px] font-semibold text-foreground">{t("leads.board.lostReasons")}</p>
            <ul className="flex flex-col">
              {d.lost_reasons.map((r) => (
                <li key={r.reason} className="flex items-center justify-between gap-3 border-b border-border/60 py-2 text-[13.5px] last:border-b-0">
                  <span>{r.reason}</span>
                  <span className="font-semibold tabular-nums">{formatCount(r.n)}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Panel>
    </div>
  );
}

export default function LeadDashboardPage({ searchParams }: { searchParams: Search }) {
  return (
    <PageShell title={t("leads.board.title")} fallback={<ListSkeleton pills={4} tiles={8} />}>
      <Board searchParams={searchParams} />
    </PageShell>
  );
}
