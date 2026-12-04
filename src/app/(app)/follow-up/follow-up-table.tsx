import { Card, CardContent } from "@/components/ui/card";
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

export function FollowUpTotals({ counts }: { counts: FollowUpCounts }) {
  const rate = completionRate(counts);
  const cards = [
    { label: t("followUp.due"), value: counts.due },
    { label: t("followUp.outcomes.active"), value: counts.active },
    { label: t("followUp.outcomes.expire"), value: counts.expire },
    { label: t("followUp.outcomes.not_reached"), value: counts.not_reached },
    counts.not_reviewed > 0
      ? { label: t("followUp.states.not_reviewed"), value: counts.not_reviewed }
      : { label: t("followUp.open"), value: counts.open },
    { label: t("followUp.completion"), value: rate === null ? "—" : `${rate}%` },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {cards.map((c) => (
        <Card key={c.label}>
          <CardContent className="grid gap-1">
            <div className="text-xs text-muted-foreground">{c.label}</div>
            <div className="text-xl font-semibold tabular-nums">{c.value}</div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

/** The due list: only the fields the Follow-up Team may see (FR-FUP-02). */
export function FollowUpTable({ rows, canUpdate, showMonth = false, empty }: { rows: FollowUpRow[]; canUpdate: boolean; showMonth?: boolean; empty: string }) {
  const columns = 9 + (showMonth ? 1 : 0) + (canUpdate ? 1 : 0);
  return (
    <div className="overflow-x-auto rounded-lg border bg-white">
      <Table className="min-w-[1080px]">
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
          {rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={columns} className="py-10 text-center text-muted-foreground">{empty}</TableCell>
            </TableRow>
          ) : (
            rows.map((r) => (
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
                    <RecordButton id={r.id} name={r.customer_name} outcome={r.outcome} note={r.note} />
                  </TableCell>
                ) : null}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}
