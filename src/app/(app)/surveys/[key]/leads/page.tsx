import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AccessDenied } from "@/components/access-denied";
import { Section } from "@/components/dashboard/parts";
import { Skeleton } from "@/components/ui/skeleton";
import { businessToday } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { isSurveyProject } from "@/lib/kobo";
import { listParams, parseListQuery } from "@/lib/kobo-list";
import { leadLists, type Role } from "@/lib/kobo-model";
import { cn } from "@/lib/utils";
import { can, getAccess } from "@/server/auth/access";
import { getSurveyModel, listSubmissions } from "@/server/kobo/dashboard";
import { SurveyNav, SurveysShell } from "../../parts";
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
      <div className="grid gap-4">
        <SurveyNav project={key} />
        <Section title={t("surveys.leads.title")}><p className="text-sm text-muted-foreground">{t("surveys.leads.noneForSurvey")}</p></Section>
      </div>
    );
  }
  const { rows, total } = await listSubmissions(key, listParams(model, q, businessToday(), { leads: true, limit: PAGE_SIZE, offset: (q.page - 1) * PAGE_SIZE }));
  const filtered = Boolean(q.search || q.includeDeleted || q.includeTest || q.period !== "all" || Object.keys(q.roles).length);
  return (
    <div className="grid gap-4">
      <SurveyNav project={key} />
      {lists.length > 1 ? (
        <nav aria-label={t("surveys.leads.title")} className="flex flex-wrap gap-2">
          {lists.map((l) => (
            <Link key={l.key} href={`${path}?list=${l.key}`} aria-current={l.key === q.lead ? "page" : undefined}
              className={cn("rounded-md border px-3 py-1.5 text-sm font-semibold", l.key === q.lead ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted")}>
              {t(`surveys.leads.lists.${l.key}`)}
            </Link>
          ))}
        </nav>
      ) : null}
      <p className="text-sm text-muted-foreground">{t(`surveys.leads.about.${q.lead}`)}</p>
      <SurveyFilters path={path} period={q.period} search={q.search} selects={filterSelects(model, q, DEFINING[q.lead])}
        toggles={{ test: q.includeTest, deleted: q.includeDeleted }} hidden={{ list: q.lead }} reset={filtered} />
      <Section
        title={t(`surveys.leads.lists.${q.lead}`)}
        description={t("surveys.list.count", { n: n(total) })}
        action={<ExportButtons project={key} kind="leads" q={q} canExport={can(access, "surveys.export")} />}
      >
        <SubmissionTable model={model} rows={rows} base={base} leads />
        <Pager path={path} q={q} total={total} lead />
      </Section>
    </div>
  );
}

export default function SurveyLeadsPage({ params, searchParams }: { params: Params; searchParams: Search }) {
  return (
    <SurveysShell>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <Leads params={params} searchParams={searchParams} />
      </Suspense>
    </SurveysShell>
  );
}
