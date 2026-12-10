import type { Metadata } from "next";
import { AccessDenied } from "@/components/access-denied";
import { formatCount } from "@/components/dashboard/parts";
import { PageShell } from "@/components/layout/page-shell";
import { ListSkeleton } from "@/components/page-skeleton";
import { Panel } from "@/components/panel";
import { businessMonth, formatPickLabel, pickedMonth } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { listSellers, sellerNames } from "@/server/sales/queries";
import { MonthFilter } from "../sales/month-filter";
import { listSalesFor, SALES_TABLE_MAX } from "../sales/sales-period";
import { SalesTable, SalesTotals } from "../sales/sales-table";

export const metadata: Metadata = { title: t("nav.freeMonth") };

type Search = Promise<Record<string, string | string[] | undefined>>;

/** Free-month sales, reported separately (FR-FREE-03). Same scope as My Sales. */
async function FreeMonth({ searchParams }: { searchParams: Search }) {
  const access = await getAccess();
  if (!can(access, ["sales.read", "sales.create"])) return <AccessDenied />;
  const params = await searchParams;
  const current = businessMonth(new Date());
  const month = pickedMonth(params.month, current, { wholeYear: true });
  const wide = access.permissions["sales.read"] !== undefined && access.permissions["sales.read"] !== "own";
  const sellers = wide ? await listSellers() : undefined;
  const sales = await listSalesFor(month, current, { freeMonthOnly: true });
  const shown = sales.slice(0, SALES_TABLE_MAX);
  const monthLabel = formatPickLabel(month);
  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <MonthFilter path="/free-month" current={current} month={month} />
      <SalesTotals sales={sales} monthLabel={monthLabel} />
      <Panel title={t("sales.listTitle")} description={t(sales.length === 1 ? "sales.listSummaryOne" : "sales.listSummary", { n: formatCount(sales.length), month: monthLabel })}>
        <SalesTable sales={shown} agentNames={sellers ? await sellerNames(shown, sellers) : undefined} />
        {sales.length > shown.length ? <p className="mt-3 text-sm text-muted-foreground">{t("sales.listCapped", { shown: formatCount(shown.length), n: formatCount(sales.length) })}</p> : null}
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
