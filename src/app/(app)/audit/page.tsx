import type { Metadata } from "next";
import Link from "next/link";
import { AccessDenied } from "@/components/access-denied";
import { Empty, formatCount } from "@/components/dashboard/parts";
import { Panel } from "@/components/panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CASE_STATUSES, type CaseStatus } from "@/lib/audit";
import { formatBusinessDateTime } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { emailSummary, listCases } from "@/server/audit/queries";
import { can, getAccess } from "@/server/auth/access";
import { AuditFilter } from "./audit-filters";
import { AuditShell } from "./audit-shell";
import { CaseStatusBadge, ruleName } from "./audit-ui";
import { EmailBox, NewCaseButton } from "./case-forms";

export const metadata: Metadata = { title: t("nav.audit") };

type Search = Promise<Record<string, string | string[] | undefined>>;

/**
 * Audit cases (FR-AUD-03…07): open and under-review first; Super Admin opens cases by hand and sees the email queue.
 * Redesign R8: the status filter is a pill, the cases sit in a titled box with a count.
 */
async function Cases({ searchParams }: { searchParams: Search }) {
  const access = await getAccess();
  if (!can(access, "audit.read")) return <AccessDenied />;
  const params = await searchParams;
  const filter = typeof params.status === "string" && (["all", ...CASE_STATUSES] as string[]).includes(params.status) ? params.status : "active";
  const isAdmin = access.permissions["audit.manage"] === "all";
  const [cases, email] = await Promise.all([
    listCases(filter === "all" ? undefined : (filter as CaseStatus | "active")),
    isAdmin ? emailSummary() : Promise.resolve(null),
  ]);
  const options = [
    { value: "active", label: t("audit.filterActive") },
    ...CASE_STATUSES.map((s) => ({ value: s, label: t(`audit.statuses.${s}`) })),
    { value: "all", label: t("audit.filterAll") },
  ];

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <p className="max-w-4xl text-sm text-muted-foreground">{t("audit.intro")}</p>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <AuditFilter path="/audit" name="status" label={t("audit.status")} value={filter} blank="active" options={options} />
        {isAdmin ? <NewCaseButton /> : null}
      </div>
      {email ? <EmailBox summary={email} /> : null}
      <Panel title={t("audit.casesTitle")} description={t(cases.length === 1 ? "audit.casesOne" : "audit.casesCount", { n: formatCount(cases.length) })}>
        {cases.length === 0 ? (
          <Empty text={t("audit.noCases")} />
        ) : (
          <Table className="min-w-[760px]">
            <TableHeader>
              <TableRow>
                <TableHead>{t("audit.case")}</TableHead>
                <TableHead>{t("audit.rule")}</TableHead>
                <TableHead>{t("audit.status")}</TableHead>
                <TableHead>{t("audit.assignedTo")}</TableHead>
                <TableHead className="text-right">{t("audit.eventsCount")}</TableHead>
                <TableHead>{t("audit.lastEvent")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {cases.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>
                    <Link className="font-semibold text-brand-link underline-offset-4 hover:underline" href={`/audit/cases/${c.id}`}>#{c.case_no}</Link>
                    <span className="block max-w-[16rem] truncate text-xs text-muted-foreground">{c.title}</span>
                  </TableCell>
                  <TableCell>{ruleName(c.rule_code)}</TableCell>
                  <TableCell><CaseStatusBadge status={c.status} /></TableCell>
                  <TableCell>{c.assignee ?? "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{c.events}</TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">{formatBusinessDateTime(new Date(c.last_event_at))}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>
    </div>
  );
}

export default function AuditPage({ searchParams }: { searchParams: Search }) {
  return (
    <AuditShell>
      <Cases searchParams={searchParams} />
    </AuditShell>
  );
}
