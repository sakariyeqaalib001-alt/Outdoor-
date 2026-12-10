import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarDays, CalendarRange, CircleCheck, ClipboardList, Inbox, Megaphone, Sun, TriangleAlert, Wifi } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { DonutChart, TrendChart } from "@/components/dashboard/charts";
import { OverviewKpi } from "@/components/dashboard/overview";
import { Notice } from "@/components/notice";
import { ListSkeleton } from "@/components/page-skeleton";
import { Panel } from "@/components/panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { palette } from "@/lib/brand";
import { businessToday, formatDateOnly } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { isSurveyProject, type SurveyProjectKey } from "@/lib/kobo";
import { QUALITY } from "@/lib/kobo-list";
import { CHART_ROLES, chartKind, choicesWhere, leadLists, NO, SOGASHO, THINK, YES, type Role, type SurveyModel } from "@/lib/kobo-model";
import { buckets, periodRange, surveyGrain, surveyPeriod } from "@/lib/kobo-period";
import { can, getAccess } from "@/server/auth/access";
import { getCounts, getKpis, getPoints, getQuality, getSurveyModel, getTotals, getTrend, listSubmissions, roleCounts } from "@/server/kobo/dashboard";
import { getSurveyOverview } from "@/server/kobo/queries";
import { koboConfigured } from "@/server/kobo/run";
import { cardState, SurveyHeading, SurveyNav, SurveyStatus, SurveysShell, when } from "../parts";
import { SurveyFilters } from "../survey-filters";
import { SurveyKpiSections } from "../survey-kpis";
import { SurveyMap } from "../survey-map";
import { DONUT_COLORS, n, pct, shares, ShareBars } from "../survey-parts";
import { listParams, parseListQuery } from "@/lib/kobo-list";

export const metadata: Metadata = { title: t("nav.surveys") };

type Params = Promise<{ key: string }>;
type Search = Promise<Record<string, string | string[] | undefined>>;

/** Figure tiles per row on wide screens: four to six, depending on the questions the survey asks. */
const TILE_COLUMNS: Record<number, string> = { 4: "xl:grid-cols-4", 5: "xl:grid-cols-5", 6: "xl:grid-cols-6" };

const sum = (m: Map<string, number>, values: string[]) => values.reduce((s, v) => s + (m.get(v) ?? 0), 0);
const total = (m: Map<string, number>) => [...m.values()].reduce((s, v) => s + v, 0);

function bucketLabel(iso: string, grain: string): string {
  if (grain === "month") return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
  return formatDateOnly(iso).slice(0, 5);
}

/** How many leads the survey has (the first lead list: offer Yes + Thinking, or SME prospects). */
async function leadCount(project: SurveyProjectKey, model: SurveyModel, from: string | null, to: string | null, today: string) {
  const list = leadLists(model)[0];
  if (!list) return null;
  const q = parseListQuery(model, { list: list.key });
  const p = listParams(model, q, today, { leads: true, limit: 1, offset: 0 });
  const { total: count } = await listSubmissions(project, { ...p, from, to });
  return { key: list.key, count };
}

async function Dashboard({ params, searchParams }: { params: Params; searchParams: Search }) {
  const { key } = await params;
  if (!isSurveyProject(key)) notFound();
  const access = await getAccess();
  if (!can(access, "surveys.read")) return <AccessDenied />;
  const sp = await searchParams;
  const today = businessToday();
  const period = surveyPeriod(sp.period);
  const { from, to } = periodRange(period, today);
  const answers = can(access, "surveys.submissions");

  const [model, totalsAll, cards] = await Promise.all([getSurveyModel(key), getTotals(from, to), getSurveyOverview()]);
  const card = cards.find((c) => c.key === key)!;
  const totals = totalsAll.find((r) => r.project_key === key)!;
  const firstDay = totals.first_at ? totals.first_at.slice(0, 10) : null;
  const grain = surveyGrain(sp.grain, from, firstDay, today);
  const roles = CHART_ROLES.filter((r) => model.roles[r]);
  const paths = [...new Set([...roles, "enumerator" as Role].flatMap((r) => model.roles[r]?.paths ?? []))];

  const [trend, counts, todayCounts, quality, points, leads, kpis] = await Promise.all([
    getTrend(key, from, to, grain),
    getCounts(key, from, to, paths),
    model.roles.enumerator ? getCounts(key, today, today, model.roles.enumerator.paths) : Promise.resolve(new Map()),
    getQuality(key, model.roles.phone?.paths[0] ?? null, Boolean(model.roles.gps), model.latestVersion),
    answers && model.roles.gps ? getPoints(key, from, to) : Promise.resolve(null),
    answers ? leadCount(key, model, from, to, today) : Promise.resolve(null),
    getKpis(key, model, from, to, totals.total),
  ]);

  const start = from ?? firstDay ?? today;
  const byBucket = new Map(trend.map((r) => [r.bucket, r.n]));
  const trendData = buckets(start, to ?? today, grain).map((b) => ({ label: bucketLabel(b, grain), submissions: byBucket.get(b) ?? 0 }));

  const internet = roleCounts(counts, model.roles.internet?.paths);
  const provider = roleCounts(counts, model.roles.provider?.paths);
  const base = `/surveys/${key}`;
  const listHref = (role: Role) => (value: string) => `${base}/submissions?${new URLSearchParams({ ...(period !== "all" ? { period } : {}), [`f_${role}`]: value })}`;

  const enumerators = model.roles.enumerator ? shares(model.roles.enumerator, roleCounts(counts, model.roles.enumerator.paths)) : [];
  const enumToday = roleCounts(todayCounts, model.roles.enumerator?.paths);
  const enumTotal = enumerators.reduce((s, r) => s + r.n, 0);
  const warnings = QUALITY.map((k) => ({ key: k, count: quality[k] })).filter((w) => w.count > 0);
  const tiles = 4 + (model.roles.internet ? 1 : 0) + (leads ? 1 : 0);

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <SurveyNav project={key} state={<SurveyStatus state={cardState(card, koboConfigured())} />} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <SurveyHeading name={card.name} line={t("surveys.dash.lastSync", { at: when(card.last_success_at) })} />
        <SurveyFilters path={base} period={period} grain={grain} />
      </div>

      <div className={`grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-3.5 xl:gap-4 ${TILE_COLUMNS[tiles]}`}>
        <OverviewKpi icon={ClipboardList} zero={totals.total === 0} label={t("surveys.dash.submissions")} value={n(totals.total)} note={t(`surveys.periods.${period}`)} href={`${base}/submissions${period !== "all" ? `?period=${period}` : ""}`} wrapLabel />
        <OverviewKpi icon={Sun} zero={totals.today === 0} label={t("surveys.dash.today")} value={n(totals.today)} wrapLabel />
        <OverviewKpi icon={CalendarDays} zero={totals.week === 0} label={t("surveys.dash.week")} value={n(totals.week)} wrapLabel />
        <OverviewKpi icon={CalendarRange} zero={totals.month === 0} label={t("surveys.dash.month")} value={n(totals.month)} wrapLabel />
        {model.roles.internet ? (
          <OverviewKpi icon={Wifi} zero={total(internet) === 0} wrapLabel label={t("surveys.dash.withInternet")} value={pct(sum(internet, choicesWhere(model.roles.internet, YES)), total(internet))}
            note={model.roles.provider ? t("surveys.dash.sogashoShare", { pct: pct(sum(provider, choicesWhere(model.roles.provider, SOGASHO)), total(provider)) }) : undefined} />
        ) : null}
        {leads ? (
          <OverviewKpi icon={Megaphone} zero={leads.count === 0} wrapLabel label={t(`surveys.leads.lists.${leads.key}`)} value={n(leads.count)} note={t("surveys.dash.leadsNote")} href={`${base}/leads?list=${leads.key}`} />
        ) : null}
      </div>

      {totals.total > 0 ? <SurveyKpiSections kpis={kpis} surveys={1} /> : null}

      {totals.total === 0 ? (
        <Notice icon={Inbox} tone="brand" dashed title={t("surveys.dash.emptyTitle")} body={t("surveys.dash.empty")} />
      ) : (
        <>
          <Panel title={t("surveys.dash.trend")} description={t(`surveys.grainNote.${grain}`)}>
            <TrendChart data={trendData} series={[{ key: "submissions", label: t("surveys.dash.submissions"), color: palette.green700 }]} label={t("surveys.dash.trend")} />
          </Panel>

          <div className="grid gap-4 md:gap-[18px] lg:grid-cols-2 xl:gap-5">
            {roles.map((role) => {
              const info = model.roles[role]!;
              const rows = shares(info, roleCounts(counts, info.paths), role === "spend");
              const kind = chartKind(info);
              return (
                <Panel key={role} title={info.label} description={t(`surveys.roles.${role}`)}>
                  {kind === "donut" && rows.length ? (
                    <DonutChart
                      data={rows.map((r, i) => ({ label: r.label, value: r.n, color: role === "offer" && THINK.test(r.label) ? palette.orange300 : role === "offer" && NO.test(r.label) ? palette.gray500 : DONUT_COLORS[i % DONUT_COLORS.length] }))}
                      center={n(rows.reduce((s, r) => s + r.n, 0))}
                      centerLabel={t("surveys.dash.answers")}
                      label={info.label}
                    />
                  ) : (
                    <ShareBars rows={rows} label={info.label} href={answers ? listHref(role) : undefined} />
                  )}
                </Panel>
              );
            })}
          </div>

          {enumerators.length ? (
            <Panel title={t("surveys.dash.enumerators")} description={t("surveys.dash.enumeratorsBody")}>
              <Table className="min-w-[520px]">
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("surveys.dash.enumerator")}</TableHead>
                    <TableHead className="text-right">{t(`surveys.periods.${period}`)}</TableHead>
                    <TableHead className="text-right">{t("surveys.dash.today")}</TableHead>
                    <TableHead className="text-right">{t("surveys.dash.share")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {enumerators.map((e) => (
                    <TableRow key={e.value}>
                      <TableCell className="font-semibold">
                        {answers ? <Link href={listHref("enumerator")(e.value)} className="text-brand-link underline-offset-4 hover:underline">{e.label}</Link> : e.label}
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">{n(e.n)}</TableCell>
                      <TableCell className="text-right tabular-nums">{n(enumToday.get(e.value) ?? 0)}</TableCell>
                      <TableCell className="text-right tabular-nums">{pct(e.n, enumTotal)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Panel>
          ) : null}

          {points ? (
            <Panel title={t("surveys.map.title")} description={points.length ? t("surveys.map.body", { n: points.length }) : t("surveys.map.none")}>
              {points.length ? <SurveyMap points={points} hrefBase={`${base}/submissions`} /> : null}
            </Panel>
          ) : null}
        </>
      )}

      <div id="quality" className="scroll-mt-20">
        <Panel title={t("surveys.quality.title")} description={t("surveys.quality.body")}>
          {warnings.length === 0 ? (
            <p className="flex items-center gap-2 text-[13.5px] text-muted-foreground">
              <CircleCheck aria-hidden="true" className="size-4 shrink-0 stroke-2 text-primary" />
              {t("surveys.quality.none")}
            </p>
          ) : (
            <ul className="grid gap-2">
              {warnings.map((w) => (
                <li key={w.key} className="flex items-center gap-2.5 rounded-[10px] border border-border px-3 py-2.5 text-[13.5px]">
                  <TriangleAlert aria-hidden="true" className="size-4 shrink-0 stroke-2 text-brand-accent" />
                  {answers ? (
                    <Link href={`${base}/submissions?quality=${w.key}`} className="font-semibold text-brand-link underline-offset-4 hover:underline">{t(`surveys.quality.${w.key}`, { n: w.count })}</Link>
                  ) : <span className="font-semibold text-foreground">{t(`surveys.quality.${w.key}`, { n: w.count })}</span>}
                </li>
              ))}
            </ul>
          )}
          {quality.tests || quality.deleted ? (
            <p className="text-xs text-muted-foreground">{t("surveys.quality.left", { tests: quality.tests, deleted: quality.deleted })}</p>
          ) : null}
        </Panel>
      </div>
    </div>
  );
}

export default function SurveyDashboardPage({ params, searchParams }: { params: Params; searchParams: Search }) {
  return (
    <SurveysShell fallback={<ListSkeleton pills={2} tiles={4} />}>
      <Dashboard params={params} searchParams={searchParams} />
    </SurveysShell>
  );
}
