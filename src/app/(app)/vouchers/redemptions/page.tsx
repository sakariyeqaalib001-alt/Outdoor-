import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, Clock, Hourglass, ScanLine, XCircle } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { OverviewKpi } from "@/components/dashboard/overview";
import { Empty, formatCount } from "@/components/dashboard/parts";
import { PageShell } from "@/components/layout/page-shell";
import { ListSkeleton } from "@/components/page-skeleton";
import { Panel } from "@/components/panel";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { businessMonth, formatBusinessDateTime, formatDateOnly, formatPickLabel, pickedMonth } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { listRedemptions } from "@/server/vouchers/redeem-queries";
import { MonthFilter } from "../../sales/month-filter";
import { SALE_STATE_BADGE } from "../voucher-labels";
import { UndoRedemptionDialog } from "./undo-dialog";

export const metadata: Metadata = { title: t("nav.voucherRedemptions") };

type Search = Promise<Record<string, string | string[] | undefined>>;

/** First and last day of a picked month ("2026-12") or year ("2026"). */
function range(pick: string): [string, string] {
  if (pick.length === 4) return [`${pick}-01-01`, `${pick}-12-31`];
  const [y, m] = pick.split("-").map(Number);
  return [`${pick}-01`, new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)];
}

/**
 * Redemptions (V4, D-58): Super Admin every branch, a Branch Manager their branch (and Undo while no sale was
 * registered from the voucher), Branch Staff the vouchers they redeemed. The database decides what each one sees.
 */
async function Redemptions({ searchParams }: { searchParams: Search }) {
  const access = await getAccess();
  if (!can(access, "vouchers.redeem")) return <AccessDenied />;
  const params = await searchParams;
  const current = businessMonth(new Date());
  const month = pickedMonth(params.month, current, { wholeYear: true });
  const [from, to] = range(month);
  const rows = await listRedemptions(from, to);
  const count = (s: string[]) => rows.filter((r) => s.includes(r.sale_state)).length;
  const scope = access.permissions["vouchers.redeem"] === "all" ? "all" : can(access, "vouchers.reverse") ? "branch" : "own";

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <MonthFilter path="/vouchers/redemptions" current={current} month={month} />
        <Button asChild className="h-11 md:h-9"><Link href="/vouchers/verify"><ScanLine aria-hidden="true" />{t("nav.voucherVerify")}</Link></Button>
      </div>
      <div className="grid grid-cols-2 gap-3 md:gap-3.5 lg:grid-cols-4 xl:gap-4">
        <OverviewKpi icon={CheckCircle2} zero={rows.length === 0} label={t("vouchers.redemptions.kpiRedeemed")} value={formatCount(rows.length)} wrapLabel />
        <OverviewKpi icon={Clock} zero={count(["pending", "approved"]) === 0} label={t("vouchers.redemptions.kpiSale")} value={formatCount(count(["pending", "approved"]))} wrapLabel />
        <OverviewKpi icon={Hourglass} zero={count(["open"]) === 0} label={t("vouchers.redemptions.kpiOpen")} value={formatCount(count(["open"]))} wrapLabel />
        <OverviewKpi icon={XCircle} zero={count(["missed"]) === 0} label={t("vouchers.redemptions.kpiMissed")} value={formatCount(count(["missed"]))} wrapLabel />
      </div>
      <Panel
        title={t("vouchers.redemptions.listTitle")}
        description={t(`vouchers.redemptions.scope.${scope}`, { month: formatPickLabel(month) })}
      >
        {rows.length === 0 ? (
          <Empty text={t("vouchers.redemptions.none")} />
        ) : (
          <Table className="min-w-[900px]">
            <TableHeader>
              <TableRow>
                <TableHead>{t("vouchers.redemptions.when")}</TableHead>
                <TableHead>{t("vouchers.col.code")}</TableHead>
                <TableHead>{t("vouchers.col.customer")}</TableHead>
                <TableHead>{t("vouchers.give.campaign")}</TableHead>
                <TableHead>{t("vouchers.verify.branch")}</TableHead>
                <TableHead>{t("vouchers.verify.redeemedBy")}</TableHead>
                <TableHead>{t("vouchers.verify.givenBy")}</TableHead>
                <TableHead>{t("vouchers.redemptions.sale")}</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.voucher_id}>
                  <TableCell className="tabular-nums">{formatBusinessDateTime(new Date(r.redeemed_at))}</TableCell>
                  <TableCell className="font-mono font-semibold text-foreground">{r.code}</TableCell>
                  <TableCell className="whitespace-normal">
                    <span className="font-semibold">{r.customer_name}</span>
                    <span className="block text-xs text-muted-foreground tabular-nums">{r.phone_masked}</span>
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    {r.campaign}
                    <span className="block text-xs text-muted-foreground">{r.offer}</span>
                  </TableCell>
                  <TableCell>{r.branch}</TableCell>
                  <TableCell>{r.redeemed_by ?? "—"}</TableCell>
                  <TableCell>{r.agent ?? "—"}</TableCell>
                  <TableCell className="whitespace-normal">
                    <StatusBadge status={SALE_STATE_BADGE[r.sale_state]} label={t(`vouchers.saleStates.${r.sale_state}`)} />
                    {r.sale_state === "open" ? (
                      <span className="mt-1 block text-xs text-muted-foreground tabular-nums">{t("vouchers.redemptions.until", { date: formatDateOnly(r.deadline) })}</span>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-right">
                    {r.can_reverse ? <UndoRedemptionDialog id={r.voucher_id} code={r.code} customer={r.customer_name} branch={r.branch} /> : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>
    </div>
  );
}

export default function RedemptionsPage({ searchParams }: { searchParams: Search }) {
  return (
    <PageShell title={t("vouchers.redemptions.title")} fallback={<ListSkeleton tiles={4} />}>
      <Redemptions searchParams={searchParams} />
    </PageShell>
  );
}
