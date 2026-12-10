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
import { businessMonth, formatPickLabel, isWholeYear, pickedMonth } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { listSellers, sellerNames } from "@/server/sales/queries";
import { MonthFilter } from "./month-filter";
import { listSalesFor, SALES_TABLE_MAX } from "./sales-period";
import { SalesTable, SalesTotals } from "./sales-table";

export const metadata: Metadata = { title: t("nav.sales") };

type Search = Promise<Record<string, string | string[] | undefined>>;

/**
 * My Sales (FR-SALE-20): Month and Year selectors (or All months of a year); past months read-only; Team Leaders /
 * Super Admin pick an agent.
 */
async function MySales({ searchParams }: { searchParams: Search }) {
  const access = await getAccess();
  if (!can(access, ["sales.read", "sales.create"])) return <AccessDenied />;
  const params = await searchParams;
  const current = businessMonth(new Date());
  const month = pickedMonth(params.month, current, { wholeYear: true });
  const wide = access.permissions["sales.read"] !== undefined && access.permissions["sales.read"] !== "own";
  const sellers = wide ? await listSellers() : undefined;
  const agent = wide && typeof params.agent === "string" && sellers?.some((s) => s.id === params.agent) ? params.agent : undefined;
  const sales = await listSalesFor(month, current, { agentId: agent });
  const shown = sales.slice(0, SALES_TABLE_MAX);
  const names = sellers ? await sellerNames(shown, sellers) : undefined;
  const isCurrent = month === current;
  const monthLabel = formatPickLabel(month);
  const startsBefore = (isWholeYear(month) ? `${month}-01` : month) < current;

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <MonthFilter path="/sales" current={current} month={month} sellers={sellers} agent={agent} />
        {isCurrent && can(access, "sales.create") && !access.roles.includes("super_admin") ? (
          <Button asChild className="h-11 md:h-9">
            <Link href="/sales/new"><Plus aria-hidden="true" />{t("sales.newSale")}</Link>
          </Button>
        ) : null}
      </div>
      {startsBefore ? <InfoStrip icon={Lock}>{t("sales.pastMonthReadOnly")}</InfoStrip> : null}
      <SalesTotals sales={sales} monthLabel={monthLabel} />
      <Panel title={t("sales.listTitle")} description={t(sales.length === 1 ? "sales.listSummaryOne" : "sales.listSummary", { n: formatCount(sales.length), month: monthLabel })}>
        <SalesTable sales={shown} agentNames={names} />
        {sales.length > shown.length ? <p className="mt-3 text-sm text-muted-foreground">{t("sales.listCapped", { shown: formatCount(shown.length), n: formatCount(sales.length) })}</p> : null}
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
