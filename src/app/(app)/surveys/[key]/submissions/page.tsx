import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { X } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { Section } from "@/components/dashboard/parts";
import { Skeleton } from "@/components/ui/skeleton";
import { businessToday } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { isSurveyProject } from "@/lib/kobo";
import { listParams, parseListQuery, queryString } from "@/lib/kobo-list";
import { can, getAccess } from "@/server/auth/access";
import { getSurveyModel, listSubmissions } from "@/server/kobo/dashboard";
import { SurveyNav, SurveysShell } from "../../parts";
import { SurveyFilters } from "../../survey-filters";
import { ExportButtons, filterSelects, PAGE_SIZE, Pager, SubmissionTable } from "../../survey-list";
import { n } from "../../survey-parts";

export const metadata: Metadata = { title: t("nav.surveys") };

type Params = Promise<{ key: string }>;
type Search = Promise<Record<string, string | string[] | undefined>>;

async function Submissions({ params, searchParams }: { params: Params; searchParams: Search }) {
  const { key } = await params;
  if (!isSurveyProject(key)) notFound();
  const access = await getAccess();
  if (!can(access, "surveys.submissions")) return <AccessDenied />;
  const model = await getSurveyModel(key);
  const q = parseListQuery(model, await searchParams);
  const today = businessToday();
  const { rows, total } = await listSubmissions(key, listParams(model, q, today, { limit: PAGE_SIZE, offset: (q.page - 1) * PAGE_SIZE }));
  const base = `/surveys/${key}`;
  const path = `${base}/submissions`;
  const filtered = Boolean(q.search || q.quality || q.includeDeleted || q.includeTest || q.period !== "all" || Object.keys(q.roles).length);
  return (
    <div className="grid gap-4">
      <SurveyNav project={key} />
      <SurveyFilters path={path} period={q.period} search={q.search} selects={filterSelects(model, q)} toggles={{ test: q.includeTest, deleted: q.includeDeleted }}
        hidden={q.quality ? { quality: q.quality } : {}} reset={filtered} />
      {q.quality ? (
        <p className="flex items-center gap-2 text-sm">
          <span className="font-semibold">{t(`surveys.quality.filter.${q.quality}`)}</span>
          <Link href={`${path}${queryString({ ...q, quality: null, page: 1 })}`} className="inline-flex items-center gap-1 text-muted-foreground underline-offset-4 hover:underline">
            <X aria-hidden="true" className="size-3.5" />{t("surveys.filter.clear")}
          </Link>
        </p>
      ) : null}
      <Section
        title={t("surveys.list.title")}
        description={t("surveys.list.count", { n: n(total) })}
        action={<ExportButtons project={key} kind="submissions" q={q} canExport={can(access, "surveys.export")} />}
      >
        <SubmissionTable model={model} rows={rows} base={base} />
        <Pager path={path} q={q} total={total} />
      </Section>
    </div>
  );
}

export default function SurveySubmissionsPage({ params, searchParams }: { params: Params; searchParams: Search }) {
  return (
    <SurveysShell>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <Submissions params={params} searchParams={searchParams} />
      </Suspense>
    </SurveysShell>
  );
}
