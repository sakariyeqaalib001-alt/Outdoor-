import type { Metadata } from "next";
import Link from "next/link";
import { ListTree } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { FormMessage } from "@/components/auth/form-message";
import { PanelsSkeleton } from "@/components/page-skeleton";
import { Panel } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import { can, getAccess, type Access } from "@/server/auth/access";
import { koboConfigured } from "@/server/kobo/run";
import { getSurveyOverview, getSyncRuns, type SurveyCard } from "@/server/kobo/queries";
import { cardState, errorText, nextTry, RunsTable, SurveyStatus, SurveysShell, when } from "../parts";
import { AutoRefresh, EnableToggle, ReloadAll, SyncNow } from "../surveys-ui";

export const metadata: Metadata = { title: t("nav.surveys") };

function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-border/60 py-2 text-[13.5px] last:border-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-semibold text-foreground tabular-nums">{children}</dd>
    </div>
  );
}

function ProjectCard({ c, configured, access }: { c: SurveyCard; configured: boolean; access: Access }) {
  const state = cardState(c, configured);
  const next = state === "failing" || state === "connected" || state === "never" ? nextTry(c) : null;
  return (
    <Panel title={c.name} description={`${c.kobo_name ?? t("surveys.koboNameUnknown")} · ${c.asset_uid}`} action={<SurveyStatus state={state} />}>
      {state === "failing" ? (
        <FormMessage error={t("surveys.failingText", { problem: errorText(c.last_error), since: when(c.failing_since), n: c.failed_tries })} />
      ) : null}
      <dl>
        <Line label={t("surveys.lastSuccess")}>{when(c.last_success_at)}</Line>
        <Line label={t("surveys.lastCheck")}>{c.syncing ? t("surveys.syncing") : when(c.last_attempt_at)}</Line>
        {next ? <Line label={t("surveys.nextCheck")}>{next}</Line> : null}
        <Line label={t("surveys.latestSubmission")}>{when(c.latest_submission_at)}</Line>
        <Line label={t("surveys.stored")}>
          {c.submissions}
          {c.deleted || c.tests ? (
            <span className="block text-xs font-normal text-muted-foreground">{t("surveys.storedExtra", { deleted: c.deleted, tests: c.tests })}</span>
          ) : null}
        </Line>
        <Line label={t("surveys.formVersions")}>{c.form_versions}</Line>
        <Line label={t("surveys.recordErrors")}>{c.record_errors}</Line>
      </dl>
      <div className="mt-auto flex flex-wrap items-start gap-2 border-t border-border/60 pt-4">
        {can(access, "surveys.sync") ? <SyncNow project={c.key} disabled={!configured || !c.enabled || c.syncing} /> : null}
        <Button asChild size="sm" variant="outline">
          <Link href={`/surveys/${c.key}/fields`}><ListTree aria-hidden="true" />{t("surveys.fieldsAndHistory")}</Link>
        </Button>
        {can(access, "surveys.sync") ? <ReloadAll project={c.key} name={c.name} disabled={!configured || !c.enabled || c.syncing} /> : null}
        {access.permissions["integrations.manage"] === "all" ? <EnableToggle project={c.key} name={c.name} enabled={c.enabled} /> : null}
      </div>
    </Panel>
  );
}

async function Integration() {
  const access = await getAccess();
  if (!can(access, "surveys.read")) return <AccessDenied />;
  const configured = koboConfigured();
  const [cards, runs] = await Promise.all([getSurveyOverview(), can(access, "surveys.history") ? getSyncRuns(null, 50) : Promise.resolve(null)]);
  const names = new Map(cards.map((c) => [c.key, c.name]));
  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <AutoRefresh seconds={30} />
      <p className="max-w-3xl text-[13.5px] text-muted-foreground">{t("surveys.intro")}</p>
      {!configured ? <FormMessage error={t("surveys.notConfigured")} /> : null}
      <div className="grid gap-4 md:grid-cols-2 md:gap-[18px] xl:grid-cols-3 xl:gap-5">
        {cards.map((c) => <ProjectCard key={c.key} c={c} configured={configured} access={access} />)}
      </div>
      {runs ? (
        <Panel title={t("surveys.history.title")} description={t("surveys.history.body")}>
          <RunsTable runs={runs} names={names} />
        </Panel>
      ) : null}
    </div>
  );
}

export default function SurveyIntegrationPage() {
  return (
    <SurveysShell tabs fallback={<PanelsSkeleton count={2} columns />}>
      <Integration />
    </SurveysShell>
  );
}
