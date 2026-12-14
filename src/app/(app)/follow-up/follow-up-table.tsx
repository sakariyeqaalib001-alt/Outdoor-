import { AlertTriangle, CircleCheck, CircleSlash, ClipboardList, Hourglass, Percent, PhoneOff } from "lucide-react";
import { OverviewKpi } from "@/components/dashboard/overview";
import { Empty, formatCount } from "@/components/dashboard/parts";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDateTime, formatMonthLabel } from "@/lib/dates";
import { completionRate, type FollowUpCounts } from "@/lib/follow-up";
import { t } from "@/lib/i18n";
import { monthKeyOf } from "@/lib/sales";
import type { FollowUpRow } from "@/server/follow-up/queries";
import { FollowUpBadge, RecordButton } from "./follow-up-ui";

/** Counts of one list (due, each outcome, still open or Not Reviewed). */
export function countRows(rows: FollowUpRow[]): FollowUpCounts {
  return {
    due: rows.length,
    active: rows.filter((r) => r.outcome === "active").length,
    expire: rows.filter((r) => r.outcome === "expire").length,
    not_reached: rows.filter((r) => r.outcome === "not_reached").length,
    open: rows.filter((r) => r.state === "due").length,
    not_reviewed: rows.filter((r) => r.state === "not_reviewed").length,
  };
}

/** The month's figures as Sales Overview tiles (redesign R6); counted exactly as before. */
export function FollowUpTotals({ counts }: { counts: FollowUpCounts }) {
  const rate = completionRate(counts);
  const open = counts.not_reviewed > 0
    ? { icon: AlertTriangle, label: t("followUp.states.not_reviewed"), value: counts.not_reviewed }
    : { icon: Hourglass, label: t("followUp.open"), value: counts.open };
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:gap-3.5 xl:grid-cols-6 xl:gap-4">
      <OverviewKpi icon={ClipboardList} label={t("followUp.due")} value={formatCount(counts.due)} zero={!counts.due} wrapLabel />
      <OverviewKpi icon={CircleCheck} label={t("followUp.outcomes.active")} value={formatCount(counts.active)} zero={!counts.active} wrapLabel />
      <OverviewKpi icon={CircleSlash} label={t("followUp.outcomes.expire")} value={formatCount(counts.expire)} zero={!counts.expire} wrapLabel />
      <OverviewKpi icon={PhoneOff} label={t("followUp.outcomes.not_reached")} value={formatCount(counts.not_reached)} zero={!counts.not_reached} wrapLabel />
      <OverviewKpi icon={open.icon} label={open.label} value={formatCount(open.value)} zero={!open.value} wrapLabel />
      <OverviewKpi icon={Percent} label={t("followUp.completion")} value={rate === null ? "—" : `${rate}%`} zero={!rate} wrapLabel />
    </div>
  );
}

/** The due list: only the fields the Follow-up Team may see (FR-FUP-02). */
export function FollowUpTable({ rows, canUpdate, showMonth = false, empty, consents }: {
  rows: FollowUpRow[]; canUpdate: boolean; showMonth?: boolean; empty: string; consents?: Map<string, boolean>;
}) {
  if (rows.length === 0) return <Empty text={empty} />;
  return (
    <Table className="min-w-[1040px]">
      <TableHeader>
        <TableRow>
          {showMonth ? <TableHead>{t("followUp.dueMonth")}</TableHead> : null}
          <TableHead>{t("followUp.customer")}</TableHead>
          <TableHead>{t("followUp.index")}</TableHead>
          <TableHead>{t("followUp.phone")}</TableHead>
          <TableHead>{t("followUp.branch")}</TableHead>
          <TableHead>{t("followUp.city")}</TableHead>
          <TableHead>{t("followUp.type")}</TableHead>
          <TableHead>{t("followUp.soldIn")}</TableHead>
          <TableHead>{t("followUp.outcome")}</TableHead>
          <TableHead>{t("followUp.recorded")}</TableHead>
          {canUpdate ? <TableHead className="w-24"><span className="sr-only">{t("followUp.record")}</span></TableHead> : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.id}>
            {showMonth ? <TableCell>{formatMonthLabel(monthKeyOf(r.due_month))}</TableCell> : null}
            <TableCell className="font-semibold">{r.customer_name}</TableCell>
            <TableCell className="font-mono text-sm tabular-nums">{r.index_number ?? "—"}</TableCell>
            <TableCell className="font-mono text-sm tabular-nums">{r.phone ?? "—"}</TableCell>
            <TableCell>{r.branch}</TableCell>
            <TableCell>{r.city}</TableCell>
            <TableCell>{t(`sales.types.${r.customer_type}`)}</TableCell>
            <TableCell className="whitespace-nowrap">{formatMonthLabel(monthKeyOf(r.sale_month))}</TableCell>
            <TableCell><FollowUpBadge outcome={r.outcome} state={r.state} /></TableCell>
            <TableCell className="text-xs text-muted-foreground">
              {r.completed_at ? (
                <>
                  <span className="block text-sm text-foreground">{r.completed_by ?? "—"}</span>
                  <span className="tabular-nums">{formatBusinessDateTime(new Date(r.completed_at))}</span>
                  {r.note ? <span className="block max-w-56 truncate whitespace-normal" title={r.note}>{r.note}</span> : null}
                </>
              ) : "—"}
            </TableCell>
            {canUpdate ? (
              <TableCell className="text-right">
                <RecordButton id={r.id} name={r.customer_name} outcome={r.outcome} note={r.note} consent={consents?.get(r.id) === true} />
              </TableCell>
            ) : null}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
