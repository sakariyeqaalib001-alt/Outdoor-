import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TriangleAlert } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { Empty } from "@/components/dashboard/parts";
import { PanelsSkeleton } from "@/components/page-skeleton";
import { Panel } from "@/components/panel";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { t } from "@/lib/i18n";
import { isSurveyProject, surveyFields, type FieldTag, type SurveyField } from "@/lib/kobo";
import { can, getAccess } from "@/server/auth/access";
import { koboConfigured } from "@/server/kobo/run";
import { getFormContent, getFormVersions, getRecordErrors, getSurveyOverview, getSyncRuns, getVersionCounts } from "@/server/kobo/queries";
import { cardState, RunsTable, SurveyHeading, SurveyNav, SurveyStatus, SurveysShell, when } from "../../parts";
import { AutoRefresh } from "../../surveys-ui";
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
      <summary className="cursor-pointer text-brand-link underline-offset-4 hover:underline">{t("surveys.fields.choicesMore", { first, n: field.choices.length })}</summary>
      <ul className="mt-1 list-disc pl-5 text-xs">
        {field.choices.map((c) => <li key={c.name}>{c.label} <span className="text-muted-foreground">({c.name})</span></li>)}
      </ul>
    </details>
  );
}

function FieldTable({ fields }: { fields: SurveyField[] }) {
  if (fields.length === 0) return <Empty text={t("surveys.fields.none")} />;
  return (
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
        {fields.map((f, i) => (
          <TableRow key={f.path}>
            <TableCell className="text-right tabular-nums text-muted-foreground">{i + 1}</TableCell>
            <TableCell className="min-w-44 max-w-72 whitespace-normal">
              <span className="font-semibold text-foreground">{f.label}</span>
              {f.group ? <span className="block text-xs text-muted-foreground">{t("surveys.fields.inGroup", { group: f.group })}</span> : null}
            </TableCell>
            <TableCell className="min-w-48 font-mono text-xs break-all whitespace-normal">{f.path}</TableCell>
            <TableCell className="whitespace-nowrap">{f.type}</TableCell>
            <TableCell>{f.required ? t("surveys.yes") : t("surveys.no")}</TableCell>
            <TableCell className="min-w-56 max-w-80 text-sm whitespace-normal"><Choices field={f} /></TableCell>
            <TableCell>
              <div className="flex flex-wrap gap-1">
                {f.tags.map((tag) => <Badge key={tag} variant="outline" className="bg-card">{t(`surveys.tags.${tag}`)}</Badge>)}
              </div>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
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
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <AutoRefresh seconds={60} />
      <SurveyNav project={key} state={<SurveyStatus state={cardState(card, koboConfigured())} />} />
      <SurveyHeading name={card.name} line={t("surveys.projectLine", { kobo: card.kobo_name ?? t("surveys.koboNameUnknown"), uid: card.asset_uid, city: card.city ?? "—" })} />

      <Panel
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
          <ul className="flex flex-wrap gap-2" aria-label={t("surveys.fields.kind")}>
            {tagCounts.map(([tag, n]) => (
              <li key={tag} className="flex h-8 items-center gap-2 rounded-lg border border-border bg-card px-3 text-[13.5px]">
                <span className="text-muted-foreground">{t(`surveys.tags.${tag}`)}</span>
                <span className="font-semibold text-foreground tabular-nums">{n}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <p className="text-xs text-muted-foreground">{t("surveys.fields.note")}</p>
        <FieldTable fields={fields} />
      </Panel>

      {runs ? (
        <Panel title={t("surveys.history.title")} description={t("surveys.history.bodyOne")}>
          <RunsTable runs={runs} />
        </Panel>
      ) : null}

      {errors && errors.length ? (
        <Panel title={t("surveys.recordErrorsTitle")} description={t("surveys.recordErrorsBody")}>
          <ul className="grid gap-2">
            {errors.map((e) => (
              <li key={e.id} className="flex items-center gap-2.5 rounded-[10px] border border-border px-3 py-2.5 text-[13.5px] tabular-nums">
                <TriangleAlert aria-hidden="true" className="size-4 shrink-0 stroke-2 text-brand-accent" />
                <span>{when(e.created_at)} · {t(e.error_code === "RECORD_NO_ID" ? "surveys.recordError.noId" : "surveys.recordError.noTime", { id: e.kobo_id ?? "—" })}</span>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </div>
  );
}

export default function SurveyProjectPage({ params, searchParams }: { params: Params; searchParams: Search }) {
  return (
    <SurveysShell fallback={<PanelsSkeleton count={2} />}>
      <Project params={params} searchParams={searchParams} />
    </SurveysShell>
  );
}
