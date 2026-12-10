import type { Metadata } from "next";
import { CalendarDays } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { FigureList } from "@/components/dashboard/overview";
import { BandBadge, Empty, TargetBar } from "@/components/dashboard/parts";
import { InfoStrip } from "@/components/info-strip";
import { PageShell } from "@/components/layout/page-shell";
import { ListSkeleton } from "@/components/page-skeleton";
import { CARD, PAD, Panel } from "@/components/panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { businessMonth, formatMonthLabel, formatPickLabel, isWholeYear, MONTH_NAMES, pickedMonth } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { formatUSD } from "@/lib/money";
import { monthStart } from "@/lib/sales";
import { cn } from "@/lib/utils";
import { DB_BAND, monthsIn, progressOf } from "@/lib/targets";
import { can, getAccess } from "@/server/auth/access";
import { getSessionId } from "@/server/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getPerformanceSettings, getPersonBands, getTargetOwners, listBands, listTargetProgress, type BandRow, type TargetRow } from "@/server/targets/queries";
import { DeleteTargetButton, MonthPicker, TargetDialog } from "./targets-ui";

export const metadata: Metadata = { title: t("nav.targets") };

type Search = Promise<Record<string, string | string[] | undefined>>;

/** Every target that includes a month of the year, once each (its achieved figure covers its whole period). */
async function targetsOfYear(year: string): Promise<TargetRow[]> {
  const lists = await Promise.all(MONTH_NAMES.map((m) => listTargetProgress(`${year}-${m.value}-01`)));
  const seen = new Map<string, TargetRow>();
  for (const row of lists.flat()) if (!seen.has(row.id)) seen.set(row.id, row);
  return [...seen.values()];
}

const fmt = (kpi: TargetRow["kpi"], v: number) => (kpi === "revenue" ? formatUSD(v) : String(Math.round(v)));

/** The signed-in seller's month: eligible units against their target, band and progress (redesign R6). */
function MyMonth({ row, target, baseline, monthName }: { row: BandRow; target: number; baseline: number; monthName: string }) {
  const personal = row.units_target;
  const p = progressOf(personal ?? target, row.units);
  const band = DB_BAND[row.band];
  const none = personal !== null && personal <= 0;
  return (
    <section className={cn(CARD, PAD, "flex flex-col gap-4 shadow-[0_1px_2px_rgb(41_48_51/0.04)]")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="text-base leading-snug text-foreground normal-case">{t("targets.myMonth", { month: monthName })}</h2>
        <span className="flex h-7 items-center rounded-lg border border-border bg-card px-2.5">
          <BandBadge band={band} />
        </span>
      </div>
      <FigureList
        className="grid-cols-2 sm:grid-cols-4"
        items={[
          [t("targets.eligibleUnits"), String(row.units)],
          [t("targets.target"), none ? t("targets.noTargetSet") : String(p.target)],
          [t("targets.remaining"), none ? "—" : String(p.remaining)],
          [t("targets.progress"), none ? "—" : `${p.pct ?? 0}%`],
        ]}
      />
      <TargetBar pct={p.pct} band={band} label={`${row.units} / ${p.target}`} className="h-2 rounded" />
      <p className="text-[12.5px] text-muted-foreground">{t("targets.bandRule", { target, baseline })}</p>
    </section>
  );
}

async function Targets({ searchParams }: { searchParams: Search }) {
  const access = await getAccess();
  if (!can(access, ["targets.read", "targets.manage"])) return <AccessDenied />;
  const params = await searchParams;
  const current = businessMonth(new Date());
  // Any month from 2026 to 2036, or All months of a year (owner request, 10 Dec 2026).
  const month = pickedMonth(params.month, current, { wholeYear: true });
  const wholeYear = isWholeYear(month);
  // The add pop-up starts on the viewed month (this month when a whole year is shown).
  const dialogMonth = wholeYear ? current : month;
  const manage = access.permissions["targets.manage"] === "all";
  const supabase = await createSupabaseServerClient();

  // A whole year lists every target that includes one of its months; bands are worked out per month, so they show
  // only for a single month.
  const [targets, bands, settings, owners, ids, limits] = await Promise.all([
    wholeYear ? targetsOfYear(month) : listTargetProgress(monthStart(month)),
    wholeYear ? Promise.resolve([]) : listBands(monthStart(month)),
    getPerformanceSettings(),
    manage ? getTargetOwners() : Promise.resolve({ people: [], teams: [] }),
    supabase ? getSessionId(supabase) : null,
    wholeYear ? Promise.resolve(new Map()) : getPersonBands(monthStart(month)),
  ]);
  const monthName = formatPickLabel(month);
  const me = bands.find((b) => b.agent_id === ids?.userId);
  const others = bands.filter((b) => b.agent_id !== ids?.userId);
  const under = bands.filter((b) => b.band === "underperforming" && b.is_active);
  const ownerLabel = (r: TargetRow) => (r.scope === "team" ? r.team_name ?? "—" : r.agent_name ?? "—");

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <p className="max-w-4xl text-sm text-muted-foreground">{t("targets.intro")}</p>
      <MonthPicker month={month} current={current} />
      {wholeYear ? <InfoStrip icon={CalendarDays}>{t("targets.yearBandsNote")}</InfoStrip> : null}

      {me ? <MyMonth row={me} target={limits.get(me.agent_id)?.target ?? settings.target_units} baseline={limits.get(me.agent_id)?.baseline ?? settings.baseline_units} monthName={monthName} /> : null}

      {others.length > 0 ? (
        <Panel
          title={t("targets.bandsTitle")}
          description={t("targets.bandsBody", { month: monthName, target: settings.target_units, baseline: settings.baseline_units })}
        >
          <ul className="flex flex-wrap gap-2" aria-label={t("targets.bandCounts")}>
            {(["target_met", "baseline", "underperforming"] as const).map((b) => (
              <li key={b} className="flex h-8 items-center gap-2.5 rounded-lg border border-border bg-card px-3 text-sm">
                <BandBadge band={DB_BAND[b]} />
                <span className="font-semibold text-foreground tabular-nums">{bands.filter((x) => x.band === b && x.is_active).length}</span>
              </li>
            ))}
          </ul>
          {under.length > 0 ? (
            <p className="rounded-lg bg-muted/50 px-3 py-2.5 text-[13px] text-muted-foreground">
              <span className="font-semibold text-foreground">{t("targets.underList")}</span> {under.map((u) => `${u.full_name} (${u.units})`).join(", ")}
            </p>
          ) : null}
          <Table className="min-w-[760px]">
            <TableHeader>
              <TableRow>
                <TableHead>{t("targets.person")}</TableHead>
                <TableHead>{t("targets.team")}</TableHead>
                <TableHead className="text-right">{t("targets.eligibleUnits")}</TableHead>
                <TableHead className="text-right">{t("targets.newRetention")}</TableHead>
                <TableHead className="text-right">{t("targets.unitsTarget")}</TableHead>
                <TableHead className="w-40">{t("targets.progress")}</TableHead>
                <TableHead>{t("targets.band")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {bands.map((b) => {
                const goal = b.units_target ?? limits.get(b.agent_id)?.target ?? settings.target_units;
                const p = progressOf(goal, b.units);
                return (
                  <TableRow key={b.agent_id}>
                    <TableCell className="font-semibold">
                      {b.full_name}
                      {!b.is_active ? <span className="ml-2 text-xs font-normal text-muted-foreground">{t("targets.inactive")}</span> : null}
                    </TableCell>
                    <TableCell>{b.team_name ?? "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{b.units}</TableCell>
                    <TableCell className="text-right tabular-nums">{b.new_units} / {b.retention_units}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {p.pct === null ? t("targets.noTargetSet") : p.target}
                      {b.units_target === null ? <span className="block text-xs text-muted-foreground">{t("targets.fromSettings")}</span> : null}
                    </TableCell>
                    <TableCell><TargetBar pct={p.pct} band={DB_BAND[b.band]} label={`${b.full_name}: ${p.pct ?? 0}%`} className="h-2 rounded" /></TableCell>
                    <TableCell><BandBadge band={DB_BAND[b.band]} /></TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Panel>
      ) : null}

      <Panel
        title={t("targets.targetsTitle")}
        description={t("targets.targetsBody", { month: monthName })}
        action={manage ? <TargetDialog current={current} month={dialogMonth} people={owners.people} teams={owners.teams} /> : undefined}
      >
        {targets.length === 0 ? (
          <Empty text={t("targets.none")} />
        ) : (
          <Table className="min-w-[860px]">
            <TableHeader>
              <TableRow>
                <TableHead>{t("targets.for")}</TableHead>
                <TableHead>{t("targets.kpi")}</TableHead>
                <TableHead>{t("targets.period")}</TableHead>
                <TableHead className="text-right">{t("targets.target")}</TableHead>
                <TableHead className="text-right">{t("targets.achieved")}</TableHead>
                <TableHead className="text-right">{t("targets.remaining")}</TableHead>
                <TableHead className="w-40">{t("targets.progress")}</TableHead>
                {manage ? <TableHead className="w-20"><span className="sr-only">{t("targets.edit")}</span></TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {targets.map((r) => {
                const p = progressOf(r.target_value, r.achieved);
                const span = monthsIn(r.period_start, r.period_end);
                const period = span === 1
                  ? formatMonthLabel(r.period_start.slice(0, 7))
                  : `${formatMonthLabel(r.period_start.slice(0, 7))} – ${formatMonthLabel(r.period_end.slice(0, 7))}`;
                return (
                  <TableRow key={r.id}>
                    <TableCell>
                      <span className="font-semibold">{ownerLabel(r)}</span>
                      <span className="block text-xs text-muted-foreground">
                        {r.scope === "team" ? t("targets.scopes.team") : r.team_name ?? t("targets.scopes.agent")}
                        {r.note ? ` · ${r.note}` : ""}
                      </span>
                    </TableCell>
                    <TableCell>{t(`targets.kpis.${r.kpi}`)}</TableCell>
                    <TableCell className="whitespace-nowrap">{period}</TableCell>
                    <TableCell className="text-right tabular-nums">{p.pct === null ? t("targets.noTargetSet") : fmt(r.kpi, r.target_value)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmt(r.kpi, r.achieved)}</TableCell>
                    <TableCell className="text-right tabular-nums">{p.pct === null ? "—" : fmt(r.kpi, p.remaining)}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <TargetBar pct={p.pct} band={p.pct === null ? null : p.pct >= 100 ? "met" : "baseline"} label={`${ownerLabel(r)}: ${p.pct ?? 0}%`} className="h-2 rounded" />
                        <span className="w-10 text-right text-xs tabular-nums">{p.pct === null ? "—" : `${p.pct}%`}</span>
                      </div>
                    </TableCell>
                    {manage ? (
                      <TableCell className="text-right whitespace-nowrap">
                        <TargetDialog row={r} current={current} month={dialogMonth} people={owners.people} teams={owners.teams} />
                        <DeleteTargetButton id={r.id} label={`${ownerLabel(r)} · ${t(`targets.kpis.${r.kpi}`)} · ${period}`} />
                      </TableCell>
                    ) : null}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Panel>
    </div>
  );
}

export default function TargetsPage({ searchParams }: { searchParams: Search }) {
  return (
    <PageShell title={t("targets.title")} fallback={<ListSkeleton pills={1} tiles={0} />}>
      <Targets searchParams={searchParams} />
    </PageShell>
  );
}
