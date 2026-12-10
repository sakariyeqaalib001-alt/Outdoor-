import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CalendarDays, CalendarRange, ClipboardList, Info, Sun } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { BarsChart, TrendChart } from "@/components/dashboard/charts";
import { OverviewKpi } from "@/components/dashboard/overview";
import { InfoStrip } from "@/components/info-strip";
import { ListSkeleton } from "@/components/page-skeleton";
import { Panel } from "@/components/panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cityColors } from "@/lib/brand";
import { businessToday, formatDateOnly } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { SURVEY_PROJECT_KEYS, type SurveyProjectKey } from "@/lib/kobo";
import { combineKpis, type SurveyKpis } from "@/lib/kobo-kpis";
import { listParams, parseListQuery } from "@/lib/kobo-list";
import { ACTIVE, choicesWhere, EXPIRE, leadLists, SOGASHO, THINK, YES, type SurveyModel } from "@/lib/kobo-model";
import { buckets, periodRange, surveyGrain, surveyPeriod } from "@/lib/kobo-period";
import { can, getAccess } from "@/server/auth/access";
import { getCounts, getKpis, getQuality, getSurveyModel, getTotals, getTrend, listSubmissions, roleCounts, type Totals } from "@/server/kobo/dashboard";
import { getSurveyOverview } from "@/server/kobo/queries";
import { koboConfigured } from "@/server/kobo/run";
import { cardState, SurveyStatus, SurveysShell, when } from "./parts";
import { SurveyFilters } from "./survey-filters";
import { SurveyKpiSections } from "./survey-kpis";
import { n, pct } from "./survey-parts";

export const metadata: Metadata = { title: t("nav.surveys") };

type Search = Promise<Record<string, string | string[] | undefined>>;

const sum = (m: Map<string, number>, values: string[]) => values.reduce((s, v) => s + (m.get(v) ?? 0), 0);
const total = (m: Map<string, number>) => [...m.values()].reduce((s, v) => s + v, 0);

type Line = {
  key: SurveyProjectKey; totals: Totals; internet: string; sogasho: string; leads: string; activeExpire: string; warnings: number; kpis: SurveyKpis;
};

/** One survey's comparison figures. A question the survey does not ask shows "—" (never guessed). */
async function line(key: SurveyProjectKey, totals: Totals, from: string | null, to: string | null, today: string, answers: boolean): Promise<Line> {
  const model: SurveyModel = await getSurveyModel(key);
  const r = model.roles;
  const paths = [r.internet, r.provider, r.offer, r.status].flatMap((i) => i?.paths ?? []);
  const [counts, quality, kpis] = await Promise.all([
    getCounts(key, from, to, paths),
    getQuality(key, r.phone?.paths[0] ?? null, Boolean(r.gps), model.latestVersion),
    getKpis(key, model, from, to, totals.total),
  ]);
  const internet = roleCounts(counts, r.internet?.paths);
  const provider = roleCounts(counts, r.provider?.paths);
  const offer = roleCounts(counts, r.offer?.paths);
  const status = roleCounts(counts, r.status?.paths);
  let leads = "—";
  if (r.offer) {
    const yes = sum(offer, choicesWhere(r.offer, YES));
    const think = sum(offer, choicesWhere(r.offer, THINK));
    leads = choicesWhere(r.offer, THINK).length ? t("surveys.overview.leadsYesThink", { yes: n(yes), think: n(think) }) : t("surveys.overview.leadsYes", { yes: n(yes) });
  } else if (answers && leadLists(model)[0]) {
    const list = leadLists(model)[0];
    const q = parseListQuery(model, { list: list.key });
    const { total: c } = await listSubmissions(key, { ...listParams(model, q, today, { leads: true, limit: 1, offset: 0 }), from, to });
    leads = t("surveys.overview.leadsProspects", { n: n(c) });
  }
  return {
    key,
    totals,
    internet: r.internet ? pct(sum(internet, choicesWhere(r.internet, YES)), total(internet)) : "—",
    sogasho: r.provider ? pct(sum(provider, choicesWhere(r.provider, SOGASHO)), total(provider)) : "—",
    leads,
    activeExpire: r.status ? `${n(sum(status, choicesWhere(r.status, ACTIVE)))} / ${n(sum(status, choicesWhere(r.status, EXPIRE)))}` : "—",
    warnings: quality.bad_phone + quality.dup_phone + quality.no_gps,
    kpis,
  };
}

async function Overview({ searchParams }: { searchParams: Search }) {
  const access = await getAccess();
  // The Follow-up Team (submissions only, D-54) starts on the first survey's submissions page.
  if (!can(access, "surveys.read")) {
    if (can(access, "surveys.submissions")) redirect(`/surveys/${SURVEY_PROJECT_KEYS[0]}/submissions`);
    return <AccessDenied />;
  }
  const sp = await searchParams;
  const today = businessToday();
  const period = surveyPeriod(sp.period);
  const { from, to } = periodRange(period, today);
  const [totals, cards] = await Promise.all([getTotals(from, to), getSurveyOverview()]);
  const firstDay = totals.map((r) => r.first_at?.slice(0, 10)).filter((d): d is string => Boolean(d)).sort()[0] ?? null;
  const grain = surveyGrain(sp.grain, from, firstDay, today);
  const answers = can(access, "surveys.submissions");
  const configured = koboConfigured();
  const [trend, lines] = await Promise.all([
    getTrend(null, from, to, grain),
    Promise.all(SURVEY_PROJECT_KEYS.map((k) => line(k, totals.find((x) => x.project_key === k)!, from, to, today, answers))),
  ]);
  const name = (k: string) => cards.find((c) => c.key === k)?.name ?? k;
  const all = totals.reduce((a, r) => ({ total: a.total + r.total, today: a.today + r.today, week: a.week + r.week, month: a.month + r.month }), { total: 0, today: 0, week: 0, month: 0 });
  const series = SURVEY_PROJECT_KEYS.map((k, i) => ({ key: k, label: name(k), color: cityColors[i % cityColors.length] }));
  const byKey = new Map(trend.map((r) => [`${r.project_key}:${r.bucket}`, r.n]));
  const trendData = buckets(from ?? firstDay ?? today, to ?? today, grain).map((b) => ({
    label: grain === "month" ? b.slice(0, 7) : formatDateOnly(b).slice(0, 5),
    ...Object.fromEntries(SURVEY_PROJECT_KEYS.map((k) => [k, byKey.get(`${k}:${b}`) ?? 0])),
  }));
  const compare = [{ label: t(`surveys.periods.${period}`), ...Object.fromEntries(SURVEY_PROJECT_KEYS.map((k) => [k, totals.find((x) => x.project_key === k)?.total ?? 0])) }];

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <div className="flex flex-col gap-3">
        <SurveyFilters path="/surveys" period={period} grain={grain} />
        <p className="max-w-3xl text-[13.5px] text-muted-foreground">{t("surveys.overview.intro")}</p>
      </div>
      <div className="grid grid-cols-2 gap-3 md:gap-3.5 xl:grid-cols-4 xl:gap-4">
        <OverviewKpi icon={ClipboardList} zero={all.total === 0} label={t("surveys.overview.allSubmissions")} value={n(all.total)} note={t(`surveys.periods.${period}`)} wrapLabel />
        <OverviewKpi icon={Sun} zero={all.today === 0} label={t("surveys.dash.today")} value={n(all.today)} />
        <OverviewKpi icon={CalendarDays} zero={all.week === 0} label={t("surveys.dash.week")} value={n(all.week)} />
        <OverviewKpi icon={CalendarRange} zero={all.month === 0} label={t("surveys.dash.month")} value={n(all.month)} />
      </div>

      <SurveyKpiSections kpis={combineKpis(lines.map((l) => l.kpis))} surveys={lines.length} />

      <Panel title={t("surveys.overview.compare")} description={t("surveys.overview.compareBody")}>
        <Table className="min-w-[1040px]">
          <TableHeader>
            <TableRow>
              <TableHead>{t("surveys.overview.survey")}</TableHead>
              <TableHead className="text-right">{t(`surveys.periods.${period}`)}</TableHead>
              <TableHead className="text-right">{t("surveys.dash.today")}</TableHead>
              <TableHead className="text-right">{t("surveys.dash.week")}</TableHead>
              <TableHead className="text-right">{t("surveys.dash.month")}</TableHead>
              <TableHead className="text-right">{t("surveys.dash.withInternet")}</TableHead>
              <TableHead className="text-right">{t("surveys.overview.sogasho")}</TableHead>
              <TableHead>{t("surveys.overview.leads")}</TableHead>
              <TableHead className="text-right">{t("surveys.overview.activeExpire")}</TableHead>
              <TableHead className="text-right">{t("surveys.overview.warnings")}</TableHead>
              <TableHead>{t("surveys.overview.sync")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {lines.map((l) => {
              const card = cards.find((c) => c.key === l.key)!;
              return (
                <TableRow key={l.key}>
                  <TableCell><Link href={`/surveys/${l.key}`} className="font-semibold text-brand-link underline-offset-4 hover:underline">{name(l.key)}</Link></TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{n(l.totals.total)}</TableCell>
                  <TableCell className="text-right tabular-nums">{n(l.totals.today)}</TableCell>
                  <TableCell className="text-right tabular-nums">{n(l.totals.week)}</TableCell>
                  <TableCell className="text-right tabular-nums">{n(l.totals.month)}</TableCell>
                  <TableCell className="text-right tabular-nums">{l.internet}</TableCell>
                  <TableCell className="text-right tabular-nums">{l.sogasho}</TableCell>
                  <TableCell className="min-w-28 whitespace-normal tabular-nums">{l.leads}</TableCell>
                  <TableCell className="text-right tabular-nums">{l.activeExpire}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {l.warnings ? <Link href={`/surveys/${l.key}#quality`} className="font-semibold text-brand-link underline-offset-4 hover:underline">{n(l.warnings)}</Link> : "0"}
                  </TableCell>
                  <TableCell>
                    <SurveyStatus state={cardState(card, configured)} />
                    <span className="mt-0.5 block text-xs text-muted-foreground">{when(card.last_success_at)}</span>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Panel>

      <div className="grid gap-4 md:gap-[18px] lg:grid-cols-3 xl:gap-5">
        <Panel className="lg:col-span-2" title={t("surveys.overview.trend")} description={t(`surveys.grainNote.${grain}`)}>
          <TrendChart data={trendData} series={series} label={t("surveys.overview.trend")} />
        </Panel>
        <Panel title={t("surveys.overview.perSurvey")} description={t(`surveys.periods.${period}`)}>
          <BarsChart data={compare} series={series} label={t("surveys.overview.perSurvey")} />
        </Panel>
      </div>
      <InfoStrip icon={Info}>{t("surveys.overview.note")}</InfoStrip>
    </div>
  );
}

export default function SurveysOverviewPage({ searchParams }: { searchParams: Search }) {
  return (
    <SurveysShell tabs fallback={<ListSkeleton pills={2} tiles={4} />}>
      <Overview searchParams={searchParams} />
    </SurveysShell>
  );
}
