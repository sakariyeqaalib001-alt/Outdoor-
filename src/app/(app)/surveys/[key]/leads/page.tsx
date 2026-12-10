import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Megaphone } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { Empty } from "@/components/dashboard/parts";
import { InfoStrip } from "@/components/info-strip";
import { ListSkeleton } from "@/components/page-skeleton";
import { Panel } from "@/components/panel";
import { businessToday } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { isSurveyProject } from "@/lib/kobo";
import { listParams, parseListQuery } from "@/lib/kobo-list";
import { leadLists, type Role } from "@/lib/kobo-model";
import { can, getAccess } from "@/server/auth/access";
import { getSurveyModel, listSubmissions } from "@/server/kobo/dashboard";
import { segment, SEGMENTS, SurveyNav, SurveysShell } from "../../parts";
import { SurveyFilters } from "../../survey-filters";
import { ExportButtons, filterSelects, PAGE_SIZE, Pager, SubmissionTable } from "../../survey-list";
import { n } from "../../survey-parts";

export const metadata: Metadata = { title: t("nav.surveys") };

type Params = Promise<{ key: string }>;
type Search = Promise<Record<string, string | string[] | undefined>>;

/** Questions that define a lead list are not offered as filters on it. */
const DEFINING: Record<string, Role[]> = { offer: ["offer"], prospects: ["provider", "internet"], unhappy: ["provider"] };

async function Leads({ params, searchParams }: { params: Params; searchParams: Search }) {
  const { key } = await params;
  if (!isSurveyProject(key)) notFound();
  const access = await getAccess();
  if (!can(access, "surveys.submissions") || !can(access, "surveys.read")) return <AccessDenied />;
  const model = await getSurveyModel(key);
  const lists = leadLists(model);
  const q = parseListQuery(model, await searchParams);
  const base = `/surveys/${key}`;
  const path = `${base}/leads`;
  if (!q.lead) {
    return (
      <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
        <SurveyNav project={key} />
        <Panel title={t("surveys.leads.title")}><Empty text={t("surveys.leads.noneForSurvey")} /></Panel>
      </div>
    );
  }
  const { rows, total } = await listSubmissions(key, listParams(model, q, businessToday(), { leads: true, limit: PAGE_SIZE, offset: (q.page - 1) * PAGE_SIZE }));
  const filtered = Boolean(q.search || q.includeDeleted || q.includeTest || q.period !== "all" || Object.keys(q.roles).length);
  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <SurveyNav project={key} />
      {lists.length > 1 ? (
        <nav aria-label={t("surveys.leads.title")} className={`${SEGMENTS} w-fit`}>
          {lists.map((l) => (
            <Link key={l.key} href={`${path}?list=${l.key}`} aria-current={l.key === q.lead ? "page" : undefined} className={segment(l.key === q.lead)}>
              {t(`surveys.leads.lists.${l.key}`)}
            </Link>
          ))}
        </nav>
      ) : null}
      <InfoStrip icon={Megaphone}>{t(`surveys.leads.about.${q.lead}`)}</InfoStrip>
      <SurveyFilters path={path} period={q.period} search={q.search} selects={filterSelects(model, q, DEFINING[q.lead])}
        toggles={{ test: q.includeTest, deleted: q.includeDeleted }} hidden={{ list: q.lead }} reset={filtered} />
      <Panel
        title={t(`surveys.leads.panel.${q.lead}`)}
        description={t("surveys.list.count", { n: n(total) })}
        action={<ExportButtons project={key} kind="leads" q={q} canExport={can(access, "surveys.export")} />}
      >
        <SubmissionTable model={model} rows={rows} base={base} leads />
        <Pager path={path} q={q} total={total} lead />
      </Panel>
    </div>
  );
}

export default function SurveyLeadsPage({ params, searchParams }: { params: Params; searchParams: Search }) {
  return (
    <SurveysShell fallback={<ListSkeleton pills={4} tiles={0} />}>
      <Leads params={params} searchParams={searchParams} />
    </SurveysShell>
  );
}
