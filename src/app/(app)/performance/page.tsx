import type { Metadata } from "next";
import { Award, Building2, Clock, Crown, Info, Lock, Medal, Package, Trophy, UsersRound, type LucideIcon } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { OverviewKpi } from "@/components/dashboard/overview";
import { BandBadge, Empty, formatCount } from "@/components/dashboard/parts";
import { InfoStrip } from "@/components/info-strip";
import { PageShell } from "@/components/layout/page-shell";
import { ListSkeleton } from "@/components/page-skeleton";
import { Panel } from "@/components/panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { businessMonth, formatMonthLabel, formatPickLabel, isWholeYear, pickedMonth } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { formatUSD } from "@/lib/money";
import { monthStart, recentMonths } from "@/lib/sales";
import { DB_BAND } from "@/lib/targets";
import { cn } from "@/lib/utils";
import { can, getAccess } from "@/server/auth/access";
import { getCities, getLeaderboard, getTitles, getTops, type RecognitionTitle, type TitleRow } from "@/server/performance/queries";
import { PerformanceFilters } from "./performance-filters";

export const metadata: Metadata = { title: t("nav.performance") };

type Search = Promise<Record<string, string | string[] | undefined>>;

const TITLE_LOOK: Record<RecognitionTitle, { icon: LucideIcon; className: string }> = {
  best_agent: { icon: Trophy, className: "bg-primary/10 text-brand-link" },
  hall_of_fame: { icon: Medal, className: "bg-brand-highlight/15 text-brand-link" },
  champion: { icon: Crown, className: "bg-brand-warning/25 text-foreground" },
};

/** Best Agent / Hall of Fame / Champion as a small badge (D-19); "provisional" while the month is not final. */
function TitleBadge({ title, provisional = false }: { title: RecognitionTitle; provisional?: boolean }) {
  const look = TITLE_LOOK[title];
  return (
    <span className={cn("inline-flex h-6 items-center gap-1 rounded-md px-2 text-xs font-semibold whitespace-nowrap", look.className)}>
      <look.icon aria-hidden="true" className="size-3.5 stroke-2" />
      {t(`performance.titles.${title}`)}
      {provisional ? <span className="font-normal">· {t("performance.provisional")}</span> : null}
    </span>
  );
}

/** "1 eligible unit" / "n eligible units". */
const unitsNote = (n: number) => (n === 1 ? t("performance.unitsNoteOne") : t("performance.unitsNote", { n: formatCount(n) }));

/** Best Agent of each frozen month (newest first). */
function TitlesPanel({ title, description, rows }: { title: string; description: string; rows: TitleRow[] }) {
  return (
    <Panel title={title} description={description}>
      {rows.length === 0 ? <Empty text={t("performance.noTitles")} /> : (
        <Table className="min-w-[560px]">
          <TableHeader>
            <TableRow>
              <TableHead>{t("performance.col.month")}</TableHead>
              <TableHead>{t("performance.col.agent")}</TableHead>
              <TableHead>{t("performance.col.title")}</TableHead>
              <TableHead className="text-right">{t("performance.col.streak")}</TableHead>
              <TableHead className="text-right">{t("performance.col.units")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.month}>
                <TableCell className="font-semibold text-foreground">{formatMonthLabel(r.month.slice(0, 7))}</TableCell>
                <TableCell>
                  <span className="font-semibold text-foreground">{r.full_name}</span>
                  {r.city ? <span className="block text-xs text-muted-foreground">{r.city}</span> : null}
                </TableCell>
                <TableCell><TitleBadge title={r.title} /></TableCell>
                <TableCell className="text-right tabular-nums">{t(r.streak_months === 1 ? "performance.streakOne" : "performance.streakMany", { n: r.streak_months })}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{formatCount(r.eligible_units)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Panel>
  );
}

/** Agent performance and recognition (Phase 19, FR-PERF-01…04, D-19, D-56, D-57). */
async function Performance({ searchParams }: { searchParams: Search }) {
  const access = await getAccess();
  if (!can(access, "performance.read")) return <AccessDenied />;
  const params = await searchParams;
  const current = businessMonth(new Date());
  const picked = pickedMonth(params.month, current, { wholeYear: true });
  // A month after this one has no figures yet: show this month instead.
  const pick = !isWholeYear(picked) && picked > current ? current : picked;
  const ownOnly = access.permissions["performance.read"] === "own";
  const cities = ownOnly ? undefined : await getCities();
  const city = typeof params.city === "string" && cities?.some((c) => c.id === params.city) ? params.city : undefined;

  const filters = <PerformanceFilters month={pick} current={current} cities={cities} city={city} />;
  const basis = <InfoStrip icon={Info}>{t("performance.basis")}</InfoStrip>;

  // All months of a year: leaderboards are monthly, so the year shows each month's Best Agent and the year's tops.
  if (isWholeYear(pick)) {
    const last = pick === current.slice(0, 4) ? current : `${pick}-12`;
    const [titles, tops] = await Promise.all([getTitles(`${pick}-01-01`, monthStart(last)), getTops(`${pick}-01-01`, monthStart(last), city)]);
    return (
      <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
        {filters}
        {basis}
        <div className="grid grid-cols-2 gap-3 md:gap-3.5 xl:grid-cols-3 xl:gap-4">
          <OverviewKpi icon={Award} zero={titles.length === 0} label={t("performance.monthsWithTitles")} value={formatCount(titles.length)} wrapLabel />
          <OverviewKpi icon={Package} zero={!tops.product} label={t("performance.topProduct")} value={tops.product?.name ?? "—"}
            note={tops.product ? unitsNote(tops.product.eligible_units) : undefined} wrapLabel />
          <OverviewKpi icon={Building2} zero={!tops.branch} label={t("performance.topBranch")} value={tops.branch?.name ?? "—"}
            note={tops.branch ? unitsNote(tops.branch.eligible_units) : undefined} wrapLabel />
        </div>
        <TitlesPanel title={t("performance.titlesOfYear", { year: pick })} description={t("performance.titlesOfYearBody")} rows={titles} />
      </div>
    );
  }

  const month = monthStart(pick);
  const from = monthStart(recentMonths(pick, 11).at(-1)!);
  const [board, tops, titles] = await Promise.all([getLeaderboard(month, city), getTops(month, month, city), getTitles(from, month)]);
  const best = board.rows.find((r) => r.rank === 1);
  // With the "own" scope the database returns only the caller's row.
  const mine = ownOnly ? board.rows[0] : undefined;
  const label = formatPickLabel(pick);

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      {filters}
      {basis}
      {board.rows.length ? (
        board.frozen
          ? <InfoStrip icon={Lock}>{t("performance.frozen", { month: label })}</InfoStrip>
          : <InfoStrip icon={Clock}>{t("performance.provisionalNote", { month: label })}</InfoStrip>
      ) : null}
      <div className="grid grid-cols-2 gap-3 md:gap-3.5 xl:grid-cols-4 xl:gap-4">
        <OverviewKpi icon={Trophy} zero={!best} label={t("performance.bestAgent")} value={best?.full_name ?? "—"}
          note={best ? unitsNote(best.eligible_units) : undefined} wrapLabel />
        {ownOnly ? (
          <OverviewKpi icon={UsersRound} zero={!mine} label={t("performance.yourPlace")} value={mine ? `#${mine.rank}` : "—"}
            note={mine ? unitsNote(mine.eligible_units) : t("performance.notRanked")} wrapLabel />
        ) : (
          <OverviewKpi icon={UsersRound} zero={board.rows.length === 0} label={t("performance.agentsRanked")} value={formatCount(board.rows.length)} wrapLabel />
        )}
        <OverviewKpi icon={Package} zero={!tops.product} label={t("performance.topProduct")} value={tops.product?.name ?? "—"}
          note={tops.product ? unitsNote(tops.product.eligible_units) : undefined} wrapLabel />
        <OverviewKpi icon={Building2} zero={!tops.branch} label={t("performance.topBranch")} value={tops.branch?.name ?? "—"}
          note={tops.branch ? unitsNote(tops.branch.eligible_units) : undefined} wrapLabel />
      </div>

      <Panel title={t("performance.leaderboard", { month: label })}
        description={t(board.rows.length === 1 ? "performance.rankedOne" : "performance.rankedMany", { n: formatCount(board.rows.length) })}>
        {board.rows.length === 0 ? <Empty text={t(ownOnly ? "performance.noneMine" : "performance.none")} /> : (
          <Table className="min-w-[720px]">
            <TableHeader>
              <TableRow>
                <TableHead className="w-14 text-right">{t("performance.col.rank")}</TableHead>
                <TableHead>{t("performance.col.agent")}</TableHead>
                <TableHead className="text-right">{t("performance.col.units")}</TableHead>
                <TableHead className="text-right">{t("performance.col.revenue")}</TableHead>
                <TableHead>{t("performance.col.band")}</TableHead>
                <TableHead>{t("performance.col.title")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {board.rows.map((r) => (
                <TableRow key={r.agent_id} className={r.rank === 1 ? "bg-primary/5 hover:bg-primary/10" : undefined}>
                  <TableCell className="text-right text-base font-semibold text-foreground tabular-nums">{r.rank}</TableCell>
                  <TableCell>
                    <span className="font-semibold text-foreground">{r.full_name}</span>
                    <span className="block text-xs text-muted-foreground">{[r.team, r.city].filter(Boolean).join(" · ") || "—"}</span>
                  </TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{formatCount(r.eligible_units)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatUSD(r.eligible_revenue)}</TableCell>
                  <TableCell>{DB_BAND[r.band] ? <BandBadge band={DB_BAND[r.band]} /> : "—"}</TableCell>
                  <TableCell>
                    {r.title ? <TitleBadge title={r.title} provisional={!r.frozen} /> : <span className="text-muted-foreground">—</span>}
                    {r.frozen && r.streak_months > 1 ? (
                      <span className="mt-1 block text-xs text-muted-foreground">{t("performance.streakMany", { n: r.streak_months })}</span>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>

      <TitlesPanel title={t("performance.history")} description={t("performance.historyBody")} rows={titles} />
    </div>
  );
}

export default function PerformancePage({ searchParams }: { searchParams: Search }) {
  return (
    <PageShell title={t("performance.title")} fallback={<ListSkeleton pills={2} tiles={4} />}>
      <Performance searchParams={searchParams} />
    </PageShell>
  );
}
