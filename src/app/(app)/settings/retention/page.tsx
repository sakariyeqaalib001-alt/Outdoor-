import type { Metadata } from "next";
import { TriangleAlert } from "lucide-react";
import { formatCount } from "@/components/dashboard/parts";
import { Notice } from "@/components/notice";
import { Panel } from "@/components/panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDateTime, formatDateOnly } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { getRetentionStatus, type RetentionRule, type RetentionRun } from "@/server/retention/queries";
import { SettingsShell } from "../settings-shell";

export const metadata: Metadata = { title: t("settings.tabRetention") };

const KEEP: Record<string, MessageKey> = {
  "7 years": "retention.keep.sevenYears",
  "90 days": "retention.keep.ninetyDays",
  "2 years": "retention.keep.twoYears",
  "1 year": "retention.keep.oneYear",
};

function keepLabel(r: RetentionRule): string {
  if (r.basis === "kobo") return t("retention.keep.kobo");
  if (!r.keep) return t("retention.keep.forever");
  const label = KEEP[r.keep] ? t(KEEP[r.keep]) : r.keep;
  return r.basis === "after_leaving" ? t("retention.keep.afterLeaving", { period: label }) : label;
}

const dayOf = (iso: string | null) => (iso ? formatDateOnly(new Date(iso).toLocaleDateString("en-CA", { timeZone: "Africa/Mogadishu" })) : "—");

/** "2 sign-in codes, 1 notification" — only what was removed or cleared. */
function runSummary(run: RetentionRun): string {
  const parts = Object.entries(run.counts)
    .filter(([, n]) => Number(n) > 0)
    .map(([k, n]) => t(`retention.counts.${k}` as MessageKey, { n: formatCount(Number(n)) }));
  return parts.length ? parts.join(" · ") : t("retention.nothingDue");
}

/**
 * Settings → Data Retention (Phase 20 P20-2, D-28, T-72): how long each kind of data is kept, what happens after,
 * the oldest record, how many are due now, and the last automatic clean-ups. Read only — the rules change only by a
 * new database change, and the 7-year review is a Super Admin step from October 2033 (docs/06-operations/retention.md).
 */
async function Content() {
  let status;
  try {
    status = await getRetentionStatus();
  } catch {
    return <Notice icon={TriangleAlert} body={t("retention.failed")} />;
  }
  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <Panel title={t("retention.rulesTitle")} description={t("retention.rulesHint")}>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("retention.col.kind")}</TableHead>
                <TableHead>{t("retention.col.keep")}</TableHead>
                <TableHead>{t("retention.col.after")}</TableHead>
                <TableHead>{t("retention.col.oldest")}</TableHead>
                <TableHead className="text-right">{t("retention.col.due")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {status.rules.map((r) => (
                <TableRow key={r.key}>
                  <TableCell className="min-w-[220px] whitespace-normal">
                    <span className="font-semibold text-foreground">{t(`retention.kinds.${r.key}.name` as MessageKey)}</span>
                    <span className="block text-xs text-muted-foreground">{t(`retention.kinds.${r.key}.detail` as MessageKey)}</span>
                  </TableCell>
                  <TableCell>{keepLabel(r)}</TableCell>
                  <TableCell className="min-w-[200px] whitespace-normal">{t(`retention.actions.${r.action}` as MessageKey)}</TableCell>
                  <TableCell className="tabular-nums">{dayOf(r.oldest)}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.action === "keep" || r.action === "mirror" ? "—" : formatCount(r.due)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Panel>

      <Panel title={t("retention.runsTitle")} description={t("retention.runsHint")}>
        {status.runs.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">{t("retention.noRuns")}</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("retention.col.ranAt")}</TableHead>
                  <TableHead>{t("retention.col.result")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {status.runs.map((run) => (
                  <TableRow key={run.ran_on}>
                    <TableCell className="tabular-nums">{formatBusinessDateTime(new Date(run.ran_at))}</TableCell>
                    <TableCell className="whitespace-normal">{runSummary(run)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Panel>
    </div>
  );
}

export default function Page() {
  return (
    <SettingsShell>
      <Content />
    </SettingsShell>
  );
}
