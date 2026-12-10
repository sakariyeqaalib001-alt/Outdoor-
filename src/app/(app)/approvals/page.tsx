import type { Metadata } from "next";
import { ReceiptText, Repeat, ShoppingBag } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { OverviewKpi } from "@/components/dashboard/overview";
import { formatCount } from "@/components/dashboard/parts";
import { PageShell } from "@/components/layout/page-shell";
import { CardsSkeleton } from "@/components/page-skeleton";
import { t } from "@/lib/i18n";
import { listPending } from "@/server/approvals/queries";
import { can, getAccess } from "@/server/auth/access";
import { waitingRefundCount } from "@/server/refunds/queries";
import { ApprovalsList } from "./approvals-list";

export const metadata: Metadata = { title: t("nav.approvals") };

/** Sales and switches waiting for the Team Leader / Outdoor Supervisor (Super Admin: all) — D-37, D-38. */
async function Approvals() {
  const access = await getAccess();
  if (!can(access, "retention.review")) return <AccessDenied />;
  const decidesRefunds = access.permissions["refunds.approve"] === "all";
  const [{ rows, items, available }, refunds] = await Promise.all([listPending(), decidesRefunds ? waitingRefundCount() : 0]);
  // Counts of the cards below (display only); the refund tile opens the Refunds page as the old link did.
  const sales = rows.filter((r) => r.kind === "sale").length;
  const switches = rows.length - sales;
  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <p className="max-w-4xl text-sm text-muted-foreground">{t("approvals.intro")}</p>
      <div className="grid grid-cols-2 gap-3 md:gap-3.5 lg:grid-cols-3 xl:gap-4">
        <OverviewKpi icon={ShoppingBag} label={t("approvals.salesWaiting")} value={formatCount(sales)} zero={!sales} wrapLabel />
        <OverviewKpi icon={Repeat} label={t("approvals.switchesWaiting")} value={formatCount(switches)} zero={!switches} wrapLabel />
        {decidesRefunds ? (
          <OverviewKpi icon={ReceiptText} label={t("approvals.refundsWaiting")} value={formatCount(refunds)} zero={!refunds} href="/refunds" wrapLabel />
        ) : null}
      </div>
      <ApprovalsList rows={rows} items={items} available={available} />
    </div>
  );
}

export default function ApprovalsPage() {
  return (
    <PageShell title={t("approvals.title")} fallback={<CardsSkeleton />}>
      <Approvals />
    </PageShell>
  );
}
