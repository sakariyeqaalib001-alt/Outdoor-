import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArrowLeft, MapPin } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { Section } from "@/components/dashboard/parts";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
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
    <div className="grid gap-4">
      <SurveyNav project={key} full={can(access, "surveys.read")} />
      <Link href={`/surveys/${key}/submissions`} className="inline-flex items-center gap-1 text-sm underline-offset-4 hover:underline">
        <ArrowLeft aria-hidden="true" className="size-4" />{t("surveys.detail.back")}
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl text-foreground">{t("surveys.detail.title", { id: s.kobo_id })}</h2>
          <p className="text-sm text-muted-foreground">{t("surveys.detail.meta", { at: when(s.submitted_at), version: s.form_version ?? "—", synced: when(s.first_synced_at) })}</p>
          <div className="mt-2 flex flex-wrap gap-1">
            {s.is_test ? <StatusBadge status="reversed" label={t("surveys.list.test")} /> : null}
            {s.deleted_in_kobo ? <StatusBadge status="expire" label={t("surveys.list.deleted")} /> : null}
            {s.edits > 0 ? <StatusBadge status="flagged" label={t("surveys.detail.edited", { n: s.edits, at: when(s.last_changed_at) })} /> : null}
          </div>
          {s.is_test ? <p className="mt-1 text-xs text-muted-foreground">{t("surveys.detail.testBy", { by: s.marked_by ?? "—", at: when(s.test_marked_at) })}</p> : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {point ? (
            <Button asChild variant="outline">
              <a href={googleMapsLink(point.lat, point.lng)} target="_blank" rel="noopener noreferrer"><MapPin aria-hidden="true" />{t("surveys.detail.googleMaps")}</a>
            </Button>
          ) : null}
          {can(access, "surveys.quality") ? <MarkTest project={key} id={s.id} test={s.is_test} /> : null}
        </div>
      </div>
      <Section title={t("surveys.detail.answers")} description={t("surveys.detail.answersBody")}>
        <dl className="grid gap-x-6 sm:grid-cols-[minmax(0,18rem)_1fr]">
          {fields.map((f) => (
            <div key={f.path} className="contents">
              <dt className="border-b border-border/60 py-2 text-sm text-muted-foreground">{f.label}</dt>
              <dd className="border-b border-border/60 py-2 text-sm font-semibold">{answer(f, s.data[f.path]) || <span className="font-normal text-muted-foreground">—</span>}</dd>
            </div>
          ))}
          {extra.map((k) => (
            <div key={k} className="contents">
              <dt className="border-b border-border/60 py-2 font-mono text-xs text-muted-foreground">{k}</dt>
              <dd className="border-b border-border/60 py-2 text-sm">{String(s.data[k])}</dd>
            </div>
          ))}
        </dl>
      </Section>
    </div>
  );
}

export default function SurveySubmissionPage({ params }: { params: Params }) {
  return (
    <SurveysShell>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <Detail params={params} />
      </Suspense>
    </SurveysShell>
  );
}
