import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, MapPin } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { DetailSkeleton } from "@/components/page-skeleton";
import { CARD, PAD, Panel } from "@/components/panel";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import { isSurveyProject, type SurveyField } from "@/lib/kobo";
import { formatPhone, googleMapsLink, pointOf, roleOf } from "@/lib/kobo-model";
import { can, getAccess } from "@/server/auth/access";
import { getSubmission, getSurveyModel } from "@/server/kobo/dashboard";
import { SurveyNav, SurveysShell, when } from "../../../parts";
import { MarkTest } from "../../../surveys-ui";

export const metadata: Metadata = { title: t("nav.surveys") };

type Params = Promise<{ key: string; id: string }>;

function answer(field: SurveyField, value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  if (roleOf(field) === "phone") return formatPhone(value);
  if (field.type === "start" || field.type === "end" || field.type === "datetime") {
    const d = new Date(String(value));
    return Number.isNaN(d.getTime()) ? String(value) : when(d.toISOString());
  }
  if (field.type === "geopoint") return String(value).split(" ").slice(0, 2).join(", ");
  const choices = new Map(field.choices.map((c) => [c.name, c.label]));
  return String(value).split(" ").map((v) => choices.get(v) ?? v).join(", ");
}

async function Detail({ params }: { params: Params }) {
  const { key, id } = await params;
  if (!isSurveyProject(key) || !/^[0-9a-f-]{36}$/.test(id)) notFound();
  const access = await getAccess();
  if (!can(access, "surveys.submissions")) return <AccessDenied />;
  const [model, s] = await Promise.all([getSurveyModel(key), getSubmission(key, id)]);
  if (!s) notFound();
  const fields = (s.form_version ? model.versions.get(s.form_version) : undefined) ?? model.fields;
  const point = pointOf(s.data);
  const shown = new Set(fields.map((f) => f.path));
  const extra = Object.keys(s.data).filter((k) => !shown.has(k) && !k.startsWith("_") && !k.startsWith("meta/") && !k.startsWith("formhub/") && k !== "__version__");
  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <SurveyNav project={key} full={can(access, "surveys.read")} />
      <Link href={`/surveys/${key}/submissions`} className="flex w-fit items-center gap-1 text-[13.5px] font-semibold text-brand-link underline-offset-4 hover:underline">
        <ArrowLeft aria-hidden="true" className="size-3.5 stroke-2" />{t("surveys.detail.back")}
      </Link>
      <div className={`${CARD} ${PAD} flex flex-wrap items-start justify-between gap-3`}>
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="text-lg leading-snug text-foreground normal-case">{t("surveys.detail.title", { id: s.kobo_id })}</h2>
          <p className="text-[13px] text-muted-foreground">{t("surveys.detail.meta", { at: when(s.submitted_at), version: s.form_version ?? "—", synced: when(s.first_synced_at) })}</p>
          <div className="mt-2 flex flex-wrap gap-1">
            {s.is_test ? <StatusBadge status="reversed" label={t("surveys.list.test")} /> : null}
            {s.deleted_in_kobo ? <StatusBadge status="expire" label={t("surveys.list.deleted")} /> : null}
            {s.edits > 0 ? <StatusBadge status="flagged" label={t("surveys.detail.edited", { n: s.edits, at: when(s.last_changed_at) })} /> : null}
          </div>
          {s.is_test ? <p className="mt-1 text-xs text-muted-foreground">{t("surveys.detail.testBy", { by: s.marked_by ?? "—", at: when(s.test_marked_at) })}</p> : null}
        </div>
        <div className="flex flex-wrap items-start gap-2">
          {point ? (
            <Button asChild variant="outline" className="h-11 md:h-9">
              <a href={googleMapsLink(point.lat, point.lng)} target="_blank" rel="noopener noreferrer"><MapPin aria-hidden="true" />{t("surveys.detail.googleMaps")}</a>
            </Button>
          ) : null}
          {can(access, "surveys.quality") ? <MarkTest project={key} id={s.id} test={s.is_test} /> : null}
        </div>
      </div>
      <Panel title={t("surveys.detail.answers")} description={t("surveys.detail.answersBody")}>
        <dl className="grid gap-x-6 sm:grid-cols-[minmax(0,18rem)_1fr]">
          {fields.map((f) => (
            <div key={f.path} className="contents">
              <dt className="pt-2.5 text-[13px] text-muted-foreground sm:border-b sm:border-border/60 sm:pb-2.5">{f.label}</dt>
              <dd className="border-b border-border/60 pb-2.5 text-[13.5px] font-semibold text-foreground sm:pt-2.5">{answer(f, s.data[f.path]) || <span className="font-normal text-muted-foreground">—</span>}</dd>
            </div>
          ))}
          {extra.map((k) => (
            <div key={k} className="contents">
              <dt className="pt-2.5 font-mono text-xs text-muted-foreground sm:border-b sm:border-border/60 sm:pb-2.5">{k}</dt>
              <dd className="border-b border-border/60 pb-2.5 text-[13.5px] break-words text-foreground sm:pt-2.5">{String(s.data[k])}</dd>
            </div>
          ))}
        </dl>
      </Panel>
    </div>
  );
}

export default function SurveySubmissionPage({ params }: { params: Params }) {
  return (
    <SurveysShell fallback={<DetailSkeleton />}>
      <Detail params={params} />
    </SurveysShell>
  );
}
