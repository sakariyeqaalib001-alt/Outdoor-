import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Empty } from "@/components/dashboard/parts";
import { PageShell } from "@/components/layout/page-shell";
import { PageTabs } from "@/components/page-tabs";
import { PanelsSkeleton } from "@/components/page-skeleton";
import { StatusBadge } from "@/components/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDateTime } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { SURVEY_PROJECT_KEYS, SYNC_EVERY_MINUTES, syncErrorCode, type SurveyProjectKey } from "@/lib/kobo";
import { cn } from "@/lib/utils";
import type { SurveyCard, SyncRun } from "@/server/kobo/queries";

/**
 * Frame of every survey page (redesign R9): the shared page frame with its loading placeholder, and the top tabs
 * (Overview, Integration) on the two main pages.
 */
export function SurveysShell({ children, tabs = false, fallback }: { children: ReactNode; tabs?: boolean; fallback?: ReactNode }) {
  return (
    <PageShell
      title={t("surveys.title")}
      fallback={fallback ?? <PanelsSkeleton count={2} />}
      before={tabs ? (
        <PageTabs
          label="nav.surveys"
          tabs={[
            { href: "/surveys", label: "surveys.tabOverview" },
            { href: "/surveys/integration", label: "surveys.tabIntegration" },
          ]}
        />
      ) : undefined}
    >
      {children}
    </PageShell>
  );
}

/** Look of a set of links where one is chosen (survey switcher, lead lists): a white strip, the chosen one tinted. */
export const SEGMENTS = "flex max-w-full flex-wrap gap-1 rounded-[10px] border border-border bg-card p-1";
export const segment = (on: boolean) =>
  cn(
    "flex h-8 items-center rounded-md px-3 text-[13.5px] font-semibold whitespace-nowrap transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
    on ? "bg-primary/10 text-brand-link" : "text-muted-foreground hover:bg-muted hover:text-foreground"
  );

/** A survey's name and one line under it (Dashboard, Fields and history). */
export function SurveyHeading({ name, line }: { name: string; line: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <h2 className="text-lg leading-snug text-foreground normal-case">{name}</h2>
      <p className="text-[13px] text-muted-foreground">{line}</p>
    </div>
  );
}

/** Survey switcher and the survey's own tabs (Dashboard, Submissions, Leads, Fields and history). */
export function SurveyNav({ project, state, full = true }: { project: SurveyProjectKey; state?: ReactNode; full?: boolean }) {
  const base = `/surveys/${project}`;
  // full = false: submissions only (Follow-up Team, D-54) — no Overview, Dashboard, Leads or Fields.
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {full ? (
            <Link href="/surveys" className="flex h-8 items-center gap-1 text-[13.5px] font-semibold text-brand-link underline-offset-4 hover:underline">
              <ArrowLeft aria-hidden="true" className="size-3.5 stroke-2" />
              {t("surveys.tabOverview")}
            </Link>
          ) : null}
          <nav aria-label={t("surveys.switchSurvey")} className={SEGMENTS}>
            {SURVEY_PROJECT_KEYS.map((k) => (
              <Link
                key={k}
                href={full ? `/surveys/${k}` : `/surveys/${k}/submissions`}
                aria-current={k === project ? "true" : undefined}
                className={segment(k === project)}
              >
                {t(`surveys.projects.${k}`)}
              </Link>
            ))}
          </nav>
        </div>
        {state}
      </div>
      <PageTabs
        label="surveys.surveyTabs"
        tabs={full ? [
          { href: base, label: "surveys.tabDashboard" },
          { href: `${base}/submissions`, label: "surveys.tabSubmissions" },
          { href: `${base}/leads`, label: "surveys.tabLeads" },
          { href: `${base}/fields`, label: "surveys.tabFields" },
        ] : [{ href: `${base}/submissions`, label: "surveys.tabSubmissions" }]}
      />
    </div>
  );
}

export const when = (iso: string | null) => (iso ? formatBusinessDateTime(new Date(iso)) : "—");

export const errorText = (code: string | null) => t(`surveys.errorCodes.${syncErrorCode(code)}` as MessageKey);

export type CardState = "off" | "notConfigured" | "syncing" | "failing" | "connected" | "never";

export function cardState(c: SurveyCard, configured: boolean): CardState {
  if (!configured) return "notConfigured";
  if (!c.enabled) return "off";
  if (c.syncing) return "syncing";
  if (c.last_status === "failed") return "failing";
  if (c.last_status === "ok") return "connected";
  return "never";
}

const BADGE = { off: "reversed", notConfigured: "reversed", syncing: "pending", failing: "rejected", connected: "approved", never: "pending" } as const;

export function SurveyStatus({ state }: { state: CardState }) {
  return <StatusBadge status={BADGE[state]} label={t(`surveys.state.${state}`)} />;
}

/** When the next automatic try is due: 5 minutes after the last one, longer after failures (as survey_sync_due). */
export function nextTry(c: SurveyCard): string | null {
  if (!c.enabled || !c.last_attempt_at) return null;
  const minutes = Math.min(60, SYNC_EVERY_MINUTES * 2 ** Math.min(c.failed_tries, 4));
  return when(new Date(Date.parse(c.last_attempt_at) + minutes * 60_000).toISOString());
}

export function RunsTable({ runs, names }: { runs: SyncRun[]; names?: Map<string, string> }) {
  if (runs.length === 0) return <Empty text={t("surveys.history.none")} />;
  return (
    <Table className="min-w-[900px]">
      <TableHeader>
        <TableRow>
          <TableHead>{t("surveys.history.finished")}</TableHead>
          {names ? <TableHead>{t("surveys.history.survey")}</TableHead> : null}
          <TableHead>{t("surveys.history.trigger")}</TableHead>
          <TableHead>{t("surveys.history.result")}</TableHead>
          <TableHead className="text-right">{t("surveys.history.new")}</TableHead>
          <TableHead className="text-right">{t("surveys.history.edited")}</TableHead>
          <TableHead className="text-right">{t("surveys.history.deleted")}</TableHead>
          <TableHead className="text-right">{t("surveys.history.recordErrors")}</TableHead>
          <TableHead>{t("surveys.history.problem")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {runs.map((r) => (
          <TableRow key={r.id}>
            <TableCell className="whitespace-nowrap tabular-nums">{when(r.finished_at)}</TableCell>
            {names ? <TableCell className="whitespace-nowrap">{names.get(r.project_key) ?? r.project_key}</TableCell> : null}
            <TableCell>
              {t(`surveys.trigger.${r.trigger}`)}
              {r.by ? <span className="block text-xs text-muted-foreground">{r.by}</span> : null}
            </TableCell>
            <TableCell>
              <StatusBadge status={r.status === "ok" ? "approved" : r.status === "failed" ? "rejected" : "reversed"} label={t(`surveys.runStatus.${r.status}`)} />
            </TableCell>
            <TableCell className="text-right tabular-nums">{r.inserted}</TableCell>
            <TableCell className="text-right tabular-nums">{r.updated}</TableCell>
            <TableCell className="text-right tabular-nums">{r.deleted}{r.restored ? <span className="block text-xs text-muted-foreground">{t("surveys.history.restoredN", { n: r.restored })}</span> : null}</TableCell>
            <TableCell className="text-right tabular-nums">{r.record_errors}</TableCell>
            <TableCell className="min-w-60 text-sm whitespace-normal">
              {r.error_code ? (
                <>
                  {errorText(r.error_code)}
                  {r.http_status ? <span className="block text-xs text-muted-foreground">{t("surveys.httpStatus", { n: r.http_status })}</span> : null}
                </>
              ) : r.status === "ok" && r.failed_tries > 0 ? (
                <span className="text-muted-foreground">{t("surveys.history.recovered", { n: r.failed_tries })}</span>
              ) : (
                <span className="text-muted-foreground">—</span>
              )}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
