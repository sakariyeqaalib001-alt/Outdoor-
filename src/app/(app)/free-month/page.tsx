import type { Metadata } from "next";
import { AccessDenied } from "@/components/access-denied";
import { formatCount } from "@/components/dashboard/parts";
import { PageShell } from "@/components/layout/page-shell";
import { ListSkeleton } from "@/components/page-skeleton";
import { Panel } from "@/components/panel";
import { businessMonth, formatMonthLabel } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { monthStart, recentMonths } from "@/lib/sales";
import { can, getAccess } from "@/server/auth/access";
import { listSales, listSellers, sellerNames } from "@/server/sales/queries";
import { MonthFilter } from "../sales/month-filter";
import { SalesTable, SalesTotals } from "../sales/sales-table";

export const metadata: Metadata = { title: t("nav.freeMonth") };

type Search = Promise<Record<string, string | string[] | undefined>>;

/** Free-month sales, reported separately (FR-FREE-03). Same scope as My Sales. */
async function FreeMonth({ searchParams }: { searchParams: Search }) {
  const access = await getAccess();
  if (!can(access, ["sales.read", "sales.create"])) return <AccessDenied />;
  const params = await searchParams;
  const current = businessMonth(new Date());
  const months = recentMonths(current);
  const month = typeof params.month === "string" && months.includes(params.month) ? params.month : current;
  const wide = access.permissions["sales.read"] !== undefined && access.permissions["sales.read"] !== "own";
  const sellers = wide ? await listSellers() : undefined;
  const sales = await listSales(monthStart(month), { freeMonthOnly: true });
  const monthLabel = formatMonthLabel(month);
  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <MonthFilter path="/free-month" months={months} month={month} />
      <SalesTotals sales={sales} monthLabel={monthLabel} />
      <Panel title={t("sales.listTitle")} description={t(sales.length === 1 ? "sales.listSummaryOne" : "sales.listSummary", { n: formatCount(sales.length), month: monthLabel })}>
        <SalesTable sales={sales} agentNames={sellers ? await sellerNames(sales, sellers) : undefined} />
      </Panel>
    </div>
  );
}

export default function FreeMonthPage({ searchParams }: { searchParams: Search }) {
  return (
    <PageShell title={t("sales.freeMonthTitle")} fallback={<ListSkeleton pills={1} />}>
      <FreeMonth searchParams={searchParams} />
    </PageShell>
  );
}
