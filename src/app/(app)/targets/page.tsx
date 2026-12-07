import type { Metadata } from "next";
import { Suspense } from "react";
import { AccessDenied } from "@/components/access-denied";
import { BandBadge, Section, TargetBar } from "@/components/dashboard/parts";
import { AppHeader } from "@/components/layout/app-header";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { businessMonth, formatMonthLabel } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { formatUSD } from "@/lib/money";
import { monthStart, recentMonths } from "@/lib/sales";
import { DB_BAND, monthsIn, progressOf } from "@/lib/targets";
import { can, getAccess } from "@/server/auth/access";
import { getSessionId } from "@/server/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getPerformanceSettings, getPersonBands, getTargetOwners, listBands, listTargetProgress, type BandRow, type TargetRow } from "@/server/targets/queries";
import { DeleteTargetButton, MonthPicker, TargetDialog } from "./targets-ui";

export const metadata: Metadata = { title: t("nav.targets") };

type Search = Promise<Record<string, string | string[] | undefined>>;

/** Current month, the 12 before it and the next 3 (targets can be set ahead), newest first. */
function monthChoices(current: string): string[] {
  const [y, m] = current.split("-").map(Number);
  const ahead = [3, 2, 1].map((i) => {
    const d = new Date(Date.UTC(y, m - 1 + i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
  return [...ahead, ...recentMonths(current, 12)];
}

const fmt = (kpi: TargetRow["kpi"], v: number) => (kpi === "revenue" ? formatUSD(v) : String(Math.round(v)));

function MyMonth({ row, target, baseline, monthName }: { row: BandRow; target: number; baseline: number; monthName: string }) {
  const personal = row.units_target;
  const p = progressOf(personal ?? target, row.units);
  const band = DB_BAND[row.band];
  return (
    <Card>
      <CardContent className="grid gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-xs text-muted-foreground">{t("targets.myMonth", { month: monthName })}</div>
            <div className="text-2xl font-semibold tabular-nums">{row.units}</div>
            <div className="text-xs text-muted-foreground">{t("targets.eligibleUnits")}</div>
          </div>
          <BandBadge band={band} />
        </div>
        <TargetBar pct={p.pct} band={band} label={`${row.units} / ${p.target}`} />
        <p className="text-xs text-muted-foreground">
          {personal !== null && personal <= 0
            ? t("targets.noTargetSet")
            : t("targets.myLine", { achieved: row.units, target: p.target, remaining: p.remaining, pct: p.pct ?? 0 })}
          {" · "}
          {t("targets.bandRule", { target, baseline })}
        </p>
      </CardContent>
    </Card>
  );
}

async function Targets({ searchParams }: { searchParams: Search }) {
  const access = await getAccess();
  if (!can(access, ["targets.read", "targets.manage"])) return <AccessDenied />;
  const params = await searchParams;
  const current = businessMonth(new Date());
  const months = monthChoices(current);
  const month = typeof params.month === "string" && months.includes(params.month) ? params.month : current;
  const manage = access.permissions["targets.manage"] === "all";
  const supabase = await createSupabaseServerClient();

  const [targets, bands, settings, owners, ids, limits] = await Promise.all([
    listTargetProgress(monthStart(month)),
    listBands(monthStart(month)),
    getPerformanceSettings(),
    manage ? getTargetOwners() : Promise.resolve({ people: [], teams: [] }),
    supabase ? getSessionId(supabase) : null,
    getPersonBands(monthStart(month)),
  ]);
  const monthName = formatMonthLabel(month);
  const me = bands.find((b) => b.agent_id === ids?.userId);
  const others = bands.filter((b) => b.agent_id !== ids?.userId);
  const under = bands.filter((b) => b.band === "underperforming" && b.is_active);
  const ownerLabel = (r: TargetRow) => (r.scope === "team" ? r.team_name ?? "—" : r.agent_name ?? "—");

  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">{t("targets.intro")}</p>
      <MonthPicker months={months} month={month} />

      {me ? <MyMonth row={me} target={limits.get(me.agent_id)?.target ?? settings.target_units} baseline={limits.get(me.agent_id)?.baseline ?? settings.baseline_units} monthName={monthName} /> : null}

      {others.length > 0 ? (
        <Section
          title={t("targets.bandsTitle")}
          description={t("targets.bandsBody", { month: monthName, target: settings.target_units, baseline: settings.baseline_units })}
        >
          <ul className="flex flex-wrap gap-x-6 gap-y-2" aria-label={t("targets.bandCounts")}>
            {(["target_met", "baseline", "underperforming"] as const).map((b) => (
              <li key={b} className="flex items-center gap-2 text-sm">
                <BandBadge band={DB_BAND[b]} />
                <span className="font-semibold tabular-nums">{bands.filter((x) => x.band === b && x.is_active).length}</span>
              </li>
            ))}
          </ul>
          {under.length > 0 ? (
            <p className="text-sm">
              <span className="font-semibold">{t("targets.underList")}</span> {under.map((u) => `${u.full_name} (${u.units})`).join(", ")}
            </p>
          ) : null}
          <div className="-mx-4 -mb-4 overflow-x-auto border-t">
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
                      <TableCell><TargetBar pct={p.pct} band={DB_BAND[b.band]} label={`${b.full_name}: ${p.pct ?? 0}%`} /></TableCell>
                      <TableCell><BandBadge band={DB_BAND[b.band]} /></TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </Section>
      ) : null}

      <Section
        title={t("targets.targetsTitle")}
        description={t("targets.targetsBody", { month: monthName })}
        action={manage ? <TargetDialog months={months} month={month} people={owners.people} teams={owners.teams} /> : undefined}
      >
        <div className="-mx-4 -mb-4 overflow-x-auto border-t">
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
              {targets.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={manage ? 8 : 7} className="py-10 text-center text-muted-foreground">{t("targets.none")}</TableCell>
                </TableRow>
              ) : (
                targets.map((r) => {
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
                          <TargetBar pct={p.pct} band={p.pct === null ? null : p.pct >= 100 ? "met" : "baseline"} label={`${ownerLabel(r)}: ${p.pct ?? 0}%`} />
                          <span className="w-10 text-right text-xs tabular-nums">{p.pct === null ? "—" : `${p.pct}%`}</span>
                        </div>
                      </TableCell>
                      {manage ? (
                        <TableCell className="text-right whitespace-nowrap">
                          <TargetDialog row={r} months={months} month={month} people={owners.people} teams={owners.teams} />
                          <DeleteTargetButton id={r.id} label={`${ownerLabel(r)} · ${t(`targets.kpis.${r.kpi}`)} · ${period}`} />
                        </TableCell>
                      ) : null}
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </Section>
    </div>
  );
}

export default function TargetsPage({ searchParams }: { searchParams: Search }) {
  return (
    <>
      <AppHeader title={t("targets.title")} />
      <div className="p-4 md:p-6">
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <Targets searchParams={searchParams} />
        </Suspense>
      </div>
    </>
  );
}
