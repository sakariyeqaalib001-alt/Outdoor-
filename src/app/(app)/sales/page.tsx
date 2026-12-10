import type { Metadata } from "next";
import Link from "next/link";
import { Lock, Plus } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { formatCount } from "@/components/dashboard/parts";
import { InfoStrip } from "@/components/info-strip";
import { PageShell } from "@/components/layout/page-shell";
import { ListSkeleton } from "@/components/page-skeleton";
import { Panel } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { businessMonth, formatMonthLabel } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { monthStart, recentMonths } from "@/lib/sales";
import { can, getAccess } from "@/server/auth/access";
import { listSales, listSellers, sellerNames } from "@/server/sales/queries";
import { MonthFilter } from "./month-filter";
import { SalesTable, SalesTotals } from "./sales-table";

export const metadata: Metadata = { title: t("nav.sales") };

type Search = Promise<Record<string, string | string[] | undefined>>;

/** My Sales (FR-SALE-20): one month selector; past months read-only; Team Leaders / Super Admin pick an agent. */
async function MySales({ searchParams }: { searchParams: Search }) {
  const access = await getAccess();
  if (!can(access, ["sales.read", "sales.create"])) return <AccessDenied />;
  const params = await searchParams;
  const current = businessMonth(new Date());
  const months = recentMonths(current);
  const month = typeof params.month === "string" && months.includes(params.month) ? params.month : current;
  const wide = access.permissions["sales.read"] !== undefined && access.permissions["sales.read"] !== "own";
  const sellers = wide ? await listSellers() : undefined;
  const agent = wide && typeof params.agent === "string" && sellers?.some((s) => s.id === params.agent) ? params.agent : undefined;
  const sales = await listSales(monthStart(month), { agentId: agent });
  const names = sellers ? await sellerNames(sales, sellers) : undefined;
  const isCurrent = month === current;
  const monthLabel = formatMonthLabel(month);

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <MonthFilter path="/sales" months={months} month={month} sellers={sellers} agent={agent} />
        {isCurrent && can(access, "sales.create") && !access.roles.includes("super_admin") ? (
          <Button asChild className="h-11 md:h-9">
            <Link href="/sales/new"><Plus aria-hidden="true" />{t("sales.newSale")}</Link>
          </Button>
        ) : null}
      </div>
      {!isCurrent ? <InfoStrip icon={Lock}>{t("sales.pastMonthReadOnly")}</InfoStrip> : null}
      <SalesTotals sales={sales} monthLabel={monthLabel} />
      <Panel title={t("sales.listTitle")} description={t(sales.length === 1 ? "sales.listSummaryOne" : "sales.listSummary", { n: formatCount(sales.length), month: monthLabel })}>
        <SalesTable sales={sales} agentNames={names} />
      </Panel>
    </div>
  );
}

export default function SalesPage({ searchParams }: { searchParams: Search }) {
  return (
    <PageShell title={t("sales.title")} fallback={<ListSkeleton />}>
      <MySales searchParams={searchParams} />
    </PageShell>
  );
}
