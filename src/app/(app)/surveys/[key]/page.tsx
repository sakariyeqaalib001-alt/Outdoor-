import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArrowLeft } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { Section } from "@/components/dashboard/parts";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { t } from "@/lib/i18n";
import { isSurveyProject, surveyFields, type FieldTag, type SurveyField } from "@/lib/kobo";
import { can, getAccess } from "@/server/auth/access";
import { koboConfigured } from "@/server/kobo/run";
import { getFormContent, getFormVersions, getRecordErrors, getSurveyOverview, getSyncRuns, getVersionCounts } from "@/server/kobo/queries";
import { cardState, RunsTable, SurveyStatus, SurveysShell, when } from "../parts";
import { AutoRefresh } from "../surveys-ui";
import { VersionPicker } from "./version-picker";

export const metadata: Metadata = { title: t("nav.surveys") };

type Params = Promise<{ key: string }>;
type Search = Promise<Record<string, string | string[] | undefined>>;

const TAG_ORDER: FieldTag[] = ["location", "enumerator", "personal", "number", "date", "choice", "text", "media", "other"];

function Choices({ field }: { field: SurveyField }) {
  if (field.choices.length === 0) return <span className="text-muted-foreground">—</span>;
  const first = field.choices.slice(0, 4).map((c) => c.label).join(", ");
  if (field.choices.length <= 4) return <span>{first}</span>;
  return (
    <details>
      <summary className="cursor-pointer">{t("surveys.fields.choicesMore", { first, n: field.choices.length })}</summary>
      <ul className="mt-1 list-disc pl-5 text-xs">
        {field.choices.map((c) => <li key={c.name}>{c.label} <span className="text-muted-foreground">({c.name})</span></li>)}
      </ul>
    </details>
  );
}

function FieldTable({ fields }: { fields: SurveyField[] }) {
  return (
    <div className="-mx-4 -mb-4 overflow-x-auto border-t">
      <Table className="min-w-[960px]">
        <TableHeader>
          <TableRow>
            <TableHead className="w-10 text-right">#</TableHead>
            <TableHead>{t("surveys.fields.question")}</TableHead>
            <TableHead>{t("surveys.fields.name")}</TableHead>
            <TableHead>{t("surveys.fields.type")}</TableHead>
            <TableHead>{t("surveys.fields.required")}</TableHead>
            <TableHead>{t("surveys.fields.choices")}</TableHead>
            <TableHead>{t("surveys.fields.kind")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {fields.length === 0 ? (
            <TableRow><TableCell colSpan={7} className="py-8 text-center text-muted-foreground">{t("surveys.fields.none")}</TableCell></TableRow>
          ) : fields.map((f, i) => (
            <TableRow key={f.path}>
              <TableCell className="text-right tabular-nums text-muted-foreground">{i + 1}</TableCell>
              <TableCell className="max-w-72">
                <span className="font-semibold">{f.label}</span>
                {f.group ? <span className="block text-xs text-muted-foreground">{t("surveys.fields.inGroup", { group: f.group })}</span> : null}
              </TableCell>
              <TableCell className="font-mono text-xs">{f.path}</TableCell>
              <TableCell className="whitespace-nowrap">{f.type}</TableCell>
              <TableCell>{f.required ? t("surveys.yes") : t("surveys.no")}</TableCell>
              <TableCell className="max-w-80 text-sm"><Choices field={f} /></TableCell>
              <TableCell>
                <div className="flex flex-wrap gap-1">
                  {f.tags.map((tag) => <Badge key={tag} variant="outline" className="bg-white">{t(`surveys.tags.${tag}`)}</Badge>)}
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

async function Project({ params, searchParams }: { params: Params; searchParams: Search }) {
  const { key } = await params;
  if (!isSurveyProject(key)) notFound();
  const access = await getAccess();
  if (!can(access, "surveys.read")) return <AccessDenied />;
  const [cards, versions] = await Promise.all([getSurveyOverview(), getFormVersions(key)]);
  const card = cards.find((c) => c.key === key);
  if (!card) notFound();
  const wanted = (await searchParams).v;
  const version = versions.find((v) => v.version_uid === wanted) ?? versions[0] ?? null;
  const history = can(access, "surveys.history");
  const [content, runs, errors, counts] = await Promise.all([
    version ? getFormContent(key, version.version_uid) : Promise.resolve(null),
    history ? getSyncRuns(key, 30) : Promise.resolve(null),
    history ? getRecordErrors(key) : Promise.resolve(null),
    can(access, "surveys.submissions") ? getVersionCounts(key) : Promise.resolve(null),
  ]);
  const fields = surveyFields(content);
  const tagCounts = TAG_ORDER.map((tag) => [tag, fields.filter((f) => f.tags.includes(tag)).length] as const).filter(([, n]) => n > 0);

  return (
    <div className="grid gap-4">
      <AutoRefresh seconds={60} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/surveys" className="inline-flex items-center gap-1 text-sm text-foreground underline-offset-4 hover:underline">
          <ArrowLeft aria-hidden="true" className="size-4" />{t("surveys.back")}
        </Link>
        <SurveyStatus state={cardState(card, koboConfigured())} />
      </div>
      <div>
        <h2 className="text-xl text-foreground">{card.name}</h2>
        <p className="text-sm text-muted-foreground">
          {t("surveys.projectLine", { kobo: card.kobo_name ?? t("surveys.koboNameUnknown"), uid: card.asset_uid, city: card.city ?? "—" })}
        </p>
      </div>

      <Section
        title={t("surveys.fields.title")}
        description={version ? t("surveys.fields.body", { n: fields.length }) : t("surveys.fields.noVersion")}
        action={versions.length > 1 && version ? (
          <VersionPicker
            value={version.version_uid}
            options={versions.map((v, i) => ({
              value: v.version_uid,
              label: t(i === 0 ? "surveys.fields.versionLatest" : "surveys.fields.versionOlder", {
                date: when(v.deployed_at ?? v.fetched_at), n: counts?.get(v.version_uid) ?? 0,
              }),
            }))}
          />
        ) : null}
      >
        {tagCounts.length ? (
          <div className="flex flex-wrap gap-2 text-sm">
            {tagCounts.map(([tag, n]) => <Badge key={tag} variant="outline" className="bg-white">{t(`surveys.tags.${tag}`)}: {n}</Badge>)}
          </div>
        ) : null}
        <p className="text-xs text-muted-foreground">{t("surveys.fields.note")}</p>
        <FieldTable fields={fields} />
      </Section>

      {runs ? (
        <Section title={t("surveys.history.title")} description={t("surveys.history.bodyOne")}>
          <RunsTable runs={runs} />
        </Section>
      ) : null}

      {errors && errors.length ? (
        <Section title={t("surveys.recordErrorsTitle")} description={t("surveys.recordErrorsBody")}>
          <ul className="grid gap-1 text-sm">
            {errors.map((e) => (
              <li key={e.id} className="tabular-nums">
                {when(e.created_at)} · {t(e.error_code === "RECORD_NO_ID" ? "surveys.recordError.noId" : "surveys.recordError.noTime", { id: e.kobo_id ?? "—" })}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}

export default function SurveyProjectPage({ params, searchParams }: { params: Params; searchParams: Search }) {
  return (
    <SurveysShell>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <Project params={params} searchParams={searchParams} />
      </Suspense>
    </SurveysShell>
  );
}
