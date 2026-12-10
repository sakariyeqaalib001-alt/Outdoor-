import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { X } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { ListSkeleton } from "@/components/page-skeleton";
import { Panel } from "@/components/panel";
import { businessToday } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { isSurveyProject } from "@/lib/kobo";
import { listParams, parseListQuery, queryString } from "@/lib/kobo-list";
import { can, getAccess } from "@/server/auth/access";
import { usesCompetitor } from "@/lib/kobo-verify";
import { getSurveyBranches, getSurveyModel, getVerifications, listSubmissions } from "@/server/kobo/dashboard";
import { SurveyNav, SurveysShell, when } from "../../parts";
import type { VerifyRow } from "../../verify-cells";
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
  const [saved, branches] = await Promise.all([getVerifications(key, rows.map((r) => r.id)), getSurveyBranches(key)]);
  const meta = (by: string | null, at: string | null) => (at ? `${by ?? "—"} · ${when(at)}` : "");
  const verifyRows = new Map<string, VerifyRow>(rows.map((r) => {
    const v = saved.get(r.id);
    return [r.id, {
      values: { crm_status: v?.crm_status ?? "", former_history: v?.former_history ?? "", index_number: v?.index_number ?? "", branch: v?.branch_id ?? "" },
      meta: {
        crm_status: meta(v?.crm_status_by ?? null, v?.crm_status_at ?? null), former_history: meta(v?.former_by ?? null, v?.former_at ?? null),
        index_number: meta(v?.index_by ?? null, v?.index_at ?? null), branch: meta(v?.branch_by ?? null, v?.branch_at ?? null),
      },
      competitor: usesCompetitor(model, r.data),
    }];
  }));
  const base = `/surveys/${key}`;
  const path = `${base}/submissions`;
  const filtered = Boolean(q.search || q.quality || q.includeDeleted || q.includeTest || q.period !== "all" || Object.keys(q.roles).length);
  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <SurveyNav project={key} full={can(access, "surveys.read")} />
      <SurveyFilters path={path} period={q.period} search={q.search} selects={filterSelects(model, q)} toggles={{ test: q.includeTest, deleted: q.includeDeleted }}
        hidden={q.quality ? { quality: q.quality } : {}} reset={filtered} />
      {q.quality ? (
        <p className="flex w-fit max-w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-brand-highlight/55 bg-brand-highlight/6 px-3 py-1.5 text-[13.5px]">
          <span className="font-semibold text-brand-link">{t(`surveys.quality.filter.${q.quality}`)}</span>
          <Link href={`${path}${queryString({ ...q, quality: null, page: 1 })}`} className="inline-flex items-center gap-1 font-semibold text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
            <X aria-hidden="true" className="size-3.5 stroke-2" />{t("surveys.filter.clear")}
          </Link>
        </p>
      ) : null}
      <Panel
        title={t("surveys.list.panelTitle")}
        description={t("surveys.list.count", { n: n(total) })}
        action={<ExportButtons project={key} kind="submissions" q={q} canExport={can(access, "surveys.export")} />}
      >
        <SubmissionTable model={model} rows={rows} base={base}
          verify={{ project: key, rows: verifyRows, branches, canEdit: can(access, "surveys.verify") }} />
        <Pager path={path} q={q} total={total} />
      </Panel>
    </div>
  );
}

export default function SurveySubmissionsPage({ params, searchParams }: { params: Params; searchParams: Search }) {
  return (
    <SurveysShell fallback={<ListSkeleton pills={4} tiles={0} />}>
      <Submissions params={params} searchParams={searchParams} />
    </SurveysShell>
  );
}
