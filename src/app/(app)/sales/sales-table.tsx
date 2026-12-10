import Link from "next/link";
import { DollarSign, Gift, Hourglass, ShoppingBag } from "lucide-react";
import { OverviewKpi } from "@/components/dashboard/overview";
import { Empty, formatCount } from "@/components/dashboard/parts";
import { StatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { StatusKey } from "@/lib/brand";
import { formatBusinessDateTime } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { formatUSD } from "@/lib/money";
import type { SaleStatus } from "@/lib/sales";
import type { SaleRow } from "@/server/sales/queries";

export const STATUS_BADGE: Record<SaleStatus, StatusKey> = {
  approved: "approved",
  pending_approval: "pending",
  rejected: "rejected",
  reversed: "reversed",
};

export function SaleStatusBadge({ status }: { status: SaleStatus }) {
  return <StatusBadge status={STATUS_BADGE[status]} label={t(`sales.statuses.${status}`)} />;
}

/**
 * Month totals: approved units and revenue (eligibility rules arrive with audit/refunds in Phases 9 and 12).
 * Shown as the Sales Overview figure tiles (redesign R4); the figures are counted exactly as before.
 */
export function SalesTotals({ sales, monthLabel }: { sales: SaleRow[]; monthLabel: string }) {
  const approved = sales.filter((s) => s.status === "approved");
  const units = approved.length;
  const pending = sales.filter((s) => s.status === "pending_approval").length;
  const revenue = approved.reduce((sum, s) => sum + s.amount_collected, 0);
  const free = sales.filter((s) => s.free_month && s.status !== "rejected").length;
  return (
    <div className="grid grid-cols-2 gap-3 md:gap-3.5 xl:grid-cols-4 xl:gap-4">
      <OverviewKpi icon={ShoppingBag} label={t("sales.units")} value={formatCount(units)} zero={!units} note={monthLabel} wrapLabel />
      <OverviewKpi icon={Hourglass} label={t("sales.pending")} value={formatCount(pending)} zero={!pending} note={monthLabel} wrapLabel />
      <OverviewKpi icon={DollarSign} label={t("sales.revenue")} value={formatUSD(revenue)} zero={!revenue} note={monthLabel} wrapLabel />
      <OverviewKpi icon={Gift} label={t("sales.freeMonths")} value={formatCount(free)} zero={!free} note={monthLabel} wrapLabel />
    </div>
  );
}

/**
 * Column shares of the full width (like a spreadsheet), sized to each column's usual content so the
 * spacing looks even and the table fills the card (owner, 25 Oct 2026). Below 1040 px (the panel inside a
 * 1440 px screen, R4) it scrolls sideways.
 */
const WIDTHS_WITH_AGENT = ["13%", "13%", "11%", "13%", "7%", "9%", "12%", "9%", "13%"];
const WIDTHS = ["14%", "15%", "12%", "15%", "8%", "10%", "11%", "15%"];

export function SalesTable({ sales, agentNames }: { sales: SaleRow[]; agentNames?: Record<string, string> }) {
  const widths = agentNames ? WIDTHS_WITH_AGENT : WIDTHS;
  if (sales.length === 0) return <Empty text={t("sales.noSales")} />;
  return (
    <Table className="min-w-[1040px] table-fixed [&_td]:px-4 [&_th]:px-4">
      <colgroup>
        {widths.map((w, i) => (
          <col key={i} style={{ width: w }} />
        ))}
      </colgroup>
      <TableHeader>
        <TableRow>
          <TableHead>{t("sales.when")}</TableHead>
          <TableHead>{t("sales.customer")}</TableHead>
          <TableHead>{t("sales.index")}</TableHead>
          <TableHead>{t("sales.plan")}</TableHead>
          <TableHead>{t("sales.type")}</TableHead>
          <TableHead>{t("sales.branch")}</TableHead>
          {agentNames ? <TableHead>{t("sales.agent")}</TableHead> : null}
          <TableHead className="!pr-12 text-right">{t("sales.amount")}</TableHead>
          <TableHead>{t("sales.status")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {sales.map((s) => (
          <TableRow key={s.id}>
            <TableCell className="whitespace-nowrap tabular-nums">
              <Link href={`/sales/${s.id}`} className="font-semibold text-brand-link underline-offset-4 hover:underline">
                {formatBusinessDateTime(new Date(s.submitted_at))}
              </Link>
            </TableCell>
            <TableCell className="truncate" title={s.customer_name}>{s.customer_name}</TableCell>
            <TableCell className="font-mono text-sm tabular-nums">{s.index ?? "—"}</TableCell>
            <TableCell className="truncate">
              {s.product} · {s.plan}
              {s.free_month ? <Badge variant="secondary" className="ml-2">{t("sales.freeMonthBadge")}</Badge> : null}
            </TableCell>
            <TableCell>{t(`sales.types.${s.customer_type}`)}</TableCell>
            <TableCell>{s.branch}</TableCell>
            {agentNames ? <TableCell className="truncate" title={agentNames[s.agent_id]}>{agentNames[s.agent_id] ?? "—"}</TableCell> : null}
            <TableCell className="!pr-12 text-right tabular-nums">{formatUSD(s.amount_collected)}</TableCell>
            <TableCell><SaleStatusBadge status={s.status} /></TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
