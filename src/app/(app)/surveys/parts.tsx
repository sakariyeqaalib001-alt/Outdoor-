import type { ReactNode } from "react";
import Link from "next/link";
import { PageTabs } from "@/components/page-tabs";
import { AppHeader } from "@/components/layout/app-header";
import { StatusBadge } from "@/components/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDateTime } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { SURVEY_PROJECT_KEYS, SYNC_EVERY_MINUTES, syncErrorCode, type SurveyProjectKey } from "@/lib/kobo";
import type { SurveyCard, SyncRun } from "@/server/kobo/queries";

/** Header for every survey page; the top tabs (Overview, Integration) on the two main pages. */
export function SurveysShell({ children, tabs = false }: { children: ReactNode; tabs?: boolean }) {
  return (
    <>
      <AppHeader title={t("surveys.title")} />
      <div className="flex flex-col gap-4 p-4 md:p-6">
        {tabs ? (
          <PageTabs
            label="nav.surveys"
            tabs={[
              { href: "/surveys", label: "surveys.tabOverview" },
              { href: "/surveys/integration", label: "surveys.tabIntegration" },
            ]}
          />
        ) : null}
        {children}
      </div>
    </>
  );
}

/** Survey switcher and the survey's own tabs (Dashboard, Submissions, Leads, Fields and history). */
export function SurveyNav({ project, state, full = true }: { project: SurveyProjectKey; state?: ReactNode; full?: boolean }) {
  const base = `/surveys/${project}`;
  // full = false: submissions only (Follow-up Team, D-54) — no Overview, Dashboard, Leads or Fields.
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <nav aria-label={t("surveys.switchSurvey")} className="flex flex-wrap gap-1.5">
          {full ? <Link href="/surveys" className="rounded-full border border-border px-3 py-1 text-sm text-muted-foreground hover:text-foreground">{t("surveys.tabOverview")}</Link> : null}
          {SURVEY_PROJECT_KEYS.map((k) => (
            <Link
              key={k}
              href={full ? `/surveys/${k}` : `/surveys/${k}/submissions`}
              aria-current={k === project ? "true" : undefined}
              className={k === project
                ? "rounded-full border border-primary bg-primary px-3 py-1 text-sm font-semibold text-primary-foreground"
                : "rounded-full border border-border px-3 py-1 text-sm text-foreground hover:bg-muted"}
            >
              {t(`surveys.projects.${k}`)}
            </Link>
          ))}
        </nav>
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
  return (
    <div className="-mx-4 -mb-4 overflow-x-auto border-t">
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
          {runs.length === 0 ? (
            <TableRow><TableCell colSpan={names ? 9 : 8} className="py-8 text-center text-muted-foreground">{t("surveys.history.none")}</TableCell></TableRow>
          ) : runs.map((r) => (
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
              <TableCell className="max-w-72 text-sm">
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
    </div>
  );
}
