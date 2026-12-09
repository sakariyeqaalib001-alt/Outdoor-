import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { DashboardDenied, DashboardError, DashboardShell, loadDashboard, type Search } from "@/components/dashboard/frame";
import { Panel } from "@/components/dashboard/overview";
import { BasisTag, Empty, formatCount } from "@/components/dashboard/parts";
import { StatusBadge } from "@/components/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDate, formatMonthLabel } from "@/lib/dates";
import { BUCKETS, filterQuery, monthKey, type Bucket } from "@/lib/dashboard";
import { t } from "@/lib/i18n";
import { formatUSD } from "@/lib/money";
import { getSalesList } from "@/server/dashboard/queries";

export const metadata: Metadata = { title: t("dashboard.list.title") };

/** The sales behind a dashboard figure (BRD §9.3): same bucket, filters and scope as the figure. */
async function SalesBehind({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const loaded = await loadDashboard(Promise.resolve(params));
  if (!loaded) return <DashboardDenied />;
  const { filters } = loaded;
  const bucket: Bucket = (BUCKETS as readonly string[]).includes(String(params.bucket)) ? (params.bucket as Bucket) : "month";
  let sales;
  try {
    sales = await getSalesList(filters, bucket);
  } catch {
    return <DashboardError />;
  }
  const eligible = !bucket.startsWith("submitted") && bucket !== "pending";
  const total = sales.reduce((s, r) => s + Number(r.amount), 0);

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <Link href={`/${filterQuery(filters)}`} className="inline-flex w-fit items-center gap-1.5 text-[13.5px] font-semibold text-brand-link underline-offset-4 hover:underline">
        <ArrowLeft className="size-4 stroke-2" aria-hidden="true" />
        {t("dashboard.list.back")}
      </Link>
      <Panel
        title={t(`dashboard.list.bucket.${bucket}`)}
        description={`${t("dashboard.list.summary", { n: formatCount(sales.length), amount: formatUSD(total) })}${sales.length >= 500 ? ` ${t("dashboard.list.limit")}` : ""}`}
        action={<BasisTag basis={eligible ? "eligible" : "submitted"} />}
      >
        {sales.length === 0 ? (
          <Empty text={t("dashboard.noSalesYet")} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("dashboard.list.submitted")}</TableHead>
                <TableHead>{t("dashboard.list.counts")}</TableHead>
                <TableHead>{t("dashboard.table.agent")}</TableHead>
                <TableHead>{t("dashboard.list.customer")}</TableHead>
                <TableHead>{t("dashboard.table.product")}</TableHead>
                <TableHead>{t("dashboard.list.type")}</TableHead>
                <TableHead>{t("dashboard.table.city")}</TableHead>
                <TableHead>{t("dashboard.table.branch")}</TableHead>
                <TableHead className="text-right">{t("dashboard.list.amount")}</TableHead>
                <TableHead>{t("dashboard.list.status")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sales.map((s) => (
                <TableRow key={s.sale_id}>
                  <TableCell className="whitespace-nowrap">
                    <Link href={`/sales/${s.sale_id}`} className="font-semibold text-brand-link underline-offset-4 hover:underline">{formatBusinessDate(new Date(s.submitted_at))}</Link>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{s.counting_month ? formatMonthLabel(monthKey(s.counting_month)) : "—"}</TableCell>
                  <TableCell>{s.agent_name}</TableCell>
                  <TableCell>{s.customer_name}</TableCell>
                  <TableCell>{s.product_code}</TableCell>
                  <TableCell>{t(s.customer_type === "new" ? "dashboard.kpi.new" : "dashboard.kpi.retention")}</TableCell>
                  <TableCell>{s.city_name}</TableCell>
                  <TableCell>{s.branch_name}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatUSD(Number(s.amount))}</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      <StatusBadge status={s.status === "pending_approval" ? "pending" : "approved"} />
                      {s.on_hold ? <StatusBadge status="onHold" /> : null}
                    </div>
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

export default function DashboardSalesPage({ searchParams }: { searchParams: Search }) {
  return (
    <DashboardShell title={t("dashboard.list.title")}>
      <SalesBehind searchParams={searchParams} />
    </DashboardShell>
  );
}
