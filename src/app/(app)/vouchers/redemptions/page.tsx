import type { Metadata } from "next";
import Link from "next/link";
import { BadgeCheck, CheckCircle2, Clock, Download, Hourglass, ScanLine, ScanSearch, ShieldX, XCircle } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { Composition, OverviewKpi } from "@/components/dashboard/overview";
import { Empty, formatCount } from "@/components/dashboard/parts";
import { PageShell } from "@/components/layout/page-shell";
import { ListSkeleton } from "@/components/page-skeleton";
import { Panel } from "@/components/panel";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { businessMonth, formatBusinessDateTime, formatDateOnly, formatPickLabel, pickedMonth } from "@/lib/dates";
import { cityColors } from "@/lib/brand";
import { t, type MessageKey } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { filterRedemptions, getBranchDashboard, listBranches, listRedemptions, pickRange } from "@/server/vouchers/redeem-queries";
import { SALE_STATE_BADGE } from "../voucher-labels";
import { RedemptionFilters } from "./redemption-filters";
import { UndoRedemptionDialog } from "./undo-dialog";

export const metadata: Metadata = { title: t("nav.voucherRedemptions") };

type Search = Promise<Record<string, string | string[] | undefined>>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REASONS = ["not_found", "redeemed", "revoked", "not_given", "not_started", "ended", "wrong_branch", "customer_type",
  "phone_mismatch", "phone_invalid", "own_card", "no_branch", "other"];

/**
 * Redemptions — the branch dashboard (V4 list, V5 figures, D-58): vouchers checked, valid, rejected (and why) and
 * redeemed, by campaign; the redeemed vouchers with the staff member who processed each, searchable. Super Admin
 * every branch (or one), a Branch Manager their branch (Undo while no sale was registered; download), Branch Staff
 * their own work. The database decides what each one sees.
 */
async function Redemptions({ searchParams }: { searchParams: Search }) {
  const access = await getAccess();
  if (!can(access, "vouchers.redeem")) return <AccessDenied />;
  const params = await searchParams;
  const current = businessMonth(new Date());
  const month = pickedMonth(params.month, current, { wholeYear: true });
  const [from, to] = pickRange(month);
  const all = access.permissions["vouchers.redeem"] === "all";
  const manager = can(access, "vouchers.reverse");
  const branches = all ? await listBranches() : [];
  const branchId = all && typeof params.branch === "string" && UUID.test(params.branch) ? params.branch : null;
  const branchName = branches.find((b) => b.id === branchId)?.name ?? null;
  const q = typeof params.q === "string" ? params.q.slice(0, 60) : undefined;
  const [allRows, board] = await Promise.all([listRedemptions(from, to), getBranchDashboard(from, to, branchName ? branchId : null)]);
  const rows = filterRedemptions(allRows, branchName, q);
  const inBranch = filterRedemptions(allRows, branchName, undefined);
  const count = (s: string[]) => inBranch.filter((r) => s.includes(r.sale_state)).length;
  const scope = all ? "all" : manager ? "branch" : "own";
  const canDownload = all || manager;
  const query = new URLSearchParams({ month, ...(branchName && branchId ? { branch: branchId } : {}), ...(q ? { q } : {}) });
  const reasonLabel = (r: string) => t(`vouchers.board.reasons.${REASONS.includes(r) ? r : "other"}` as MessageKey);

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <RedemptionFilters current={current} month={month} branches={all ? branches : undefined} branch={branchName ? (branchId ?? "") : ""} q={q ?? ""} />
        <Button asChild className="h-11 md:h-9"><Link href="/vouchers/verify"><ScanLine aria-hidden="true" />{t("nav.voucherVerify")}</Link></Button>
      </div>
      <div className="grid grid-cols-2 gap-3 md:gap-3.5 lg:grid-cols-4 xl:gap-4">
        <OverviewKpi icon={ScanSearch} zero={board.checked === 0} label={t("vouchers.board.checked")} value={formatCount(board.checked)} wrapLabel />
        <OverviewKpi icon={BadgeCheck} zero={board.valid === 0} label={t("vouchers.board.valid")} value={formatCount(board.valid)} wrapLabel />
        <OverviewKpi icon={ShieldX} zero={board.rejected === 0} label={t("vouchers.board.rejected")} value={formatCount(board.rejected)}
          note={board.refused ? t(board.refused === 1 ? "vouchers.board.refusedOne" : "vouchers.board.refused", { n: formatCount(board.refused) }) : undefined} wrapLabel />
        <OverviewKpi icon={CheckCircle2} zero={inBranch.length === 0} label={t("vouchers.redemptions.kpiRedeemed")} value={formatCount(inBranch.length)} wrapLabel />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 md:gap-3.5 xl:gap-4">
        <OverviewKpi icon={Clock} size="md" zero={count(["pending", "approved"]) === 0} label={t("vouchers.redemptions.kpiSale")} value={formatCount(count(["pending", "approved"]))} wrapLabel />
        <OverviewKpi icon={Hourglass} size="md" zero={count(["open"]) === 0} label={t("vouchers.redemptions.kpiOpen")} value={formatCount(count(["open"]))} wrapLabel />
        <OverviewKpi icon={XCircle} size="md" zero={count(["missed"]) === 0} label={t("vouchers.redemptions.kpiMissed")} value={formatCount(count(["missed"]))} wrapLabel />
      </div>
      <div className="grid gap-4 md:gap-[18px] lg:grid-cols-2 xl:gap-5">
        <Panel title={t("vouchers.board.reasonsTitle")} description={t("vouchers.board.reasonsBody")}>
          {board.reasons.length === 0 ? (
            <Empty text={t("vouchers.board.reasonsNone")} />
          ) : (
            // The share ring of the dashboards (R1–R3): each reason with its count and share of all rejections.
            <Composition
              segments={board.reasons.map((r, i) => ({
                label: reasonLabel(r.reason), value: r.n, display: formatCount(r.n),
                pct: board.rejected ? Math.round((r.n * 100) / board.rejected) : null, color: cityColors[i % cityColors.length],
              }))}
              total={formatCount(board.rejected)}
              totalLabel={t("vouchers.board.rejected")}
              label={t("vouchers.board.reasonsTitle")}
            />
          )}
        </Panel>
        <Panel title={t("vouchers.board.campaignsTitle")} description={t("vouchers.board.campaignsBody")}>
          {board.campaigns.length === 0 ? (
            <Empty text={t("vouchers.board.campaignsNone")} />
          ) : (
            <Table className="min-w-[420px]">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("vouchers.give.campaign")}</TableHead>
                  <TableHead className="text-right">{t("vouchers.board.checked")}</TableHead>
                  <TableHead className="text-right">{t("vouchers.col.redeemed")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {board.campaigns.map((c) => (
                  <TableRow key={c.campaign}>
                    <TableCell className="whitespace-normal font-semibold">{c.campaign}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCount(c.checked)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCount(c.redeemed)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Panel>
      </div>
      <Panel
        title={t("vouchers.redemptions.listTitle")}
        description={branchName ? t("vouchers.board.branchOnly", { branch: branchName, month: formatPickLabel(month) }) : t(`vouchers.redemptions.scope.${scope}`, { month: formatPickLabel(month) })}
        action={canDownload && rows.length ? (
          <div className="flex flex-wrap gap-2">
            {(["xlsx", "csv"] as const).map((f) => (
              <Button key={f} asChild variant="outline" className="h-11 md:h-9">
                <a href={`/api/vouchers/redemptions?format=${f}&${query.toString()}`} download>
                  <Download aria-hidden="true" />{t(f === "csv" ? "reports.exportCsv" : "reports.exportXlsx")}
                </a>
              </Button>
            ))}
          </div>
        ) : undefined}
      >
        {rows.length === 0 ? (
          <Empty text={t(q ? "vouchers.board.noMatch" : "vouchers.redemptions.none")} />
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
