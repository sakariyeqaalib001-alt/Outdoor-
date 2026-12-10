import type { Metadata } from "next";
import Link from "next/link";
import { Search } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { Empty, formatCount } from "@/components/dashboard/parts";
import { PageShell } from "@/components/layout/page-shell";
import { ListSkeleton } from "@/components/page-skeleton";
import { Panel } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDate } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { listCustomers } from "@/server/sales/queries";
import { IdentityDialog } from "./identity-dialog";

export const metadata: Metadata = { title: t("nav.customers") };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Customers within the caller's customers.read scope; Super Admin can change phone / Index (FR-SALE-16). */
async function Customers({ searchParams }: { searchParams: SearchParams }) {
  const access = await getAccess();
  if (!can(access, "customers.read")) return <AccessDenied />;
  const q = (await searchParams).q;
  const term = typeof q === "string" ? q.slice(0, 60) : "";
  const customers = await listCustomers(term);
  const canChange = can(access, "customers.change_identity");
  const n = formatCount(customers.length);
  const summary = term ? t("customers.listFound", { n, term }) : t(customers.length === 1 ? "customers.listSummaryOne" : "customers.listSummary", { n });

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <p className="text-sm text-muted-foreground">{t("customers.intro")}</p>
      <form className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-80">
          <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <label htmlFor="q" className="sr-only">{t("customers.search")}</label>
          <Input id="q" name="q" defaultValue={term} placeholder={t("customers.search")} className="h-11 pl-9 md:h-9" />
        </div>
        <Button type="submit" variant="outline" className="h-11 md:h-9">{t("customers.searchButton")}</Button>
        {term ? (
          <Link href="/customers" className="flex h-11 shrink-0 items-center rounded-lg px-2.5 text-[13.5px] font-semibold text-brand-link transition-colors hover:bg-muted md:h-9">
            {t("customers.clear")}
          </Link>
        ) : null}
      </form>
      <Panel title={t("customers.listTitle")} description={customers.length >= 200 ? `${summary} ${t("customers.listLimit")}` : summary}>
        {customers.length === 0 ? (
          <Empty text={t("customers.none")} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("customers.name")}</TableHead>
                <TableHead>{t("customers.phone")}</TableHead>
                <TableHead>{t("customers.index")}</TableHead>
                <TableHead>{t("customers.city")}</TableHead>
                <TableHead className="text-right">{t("customers.sales")}</TableHead>
                <TableHead>{t("customers.since")}</TableHead>
                {canChange ? <TableHead className="w-44"><span className="sr-only">{t("customers.change")}</span></TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {customers.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="font-semibold">{c.full_name}</TableCell>
                  <TableCell className="font-mono text-sm">{c.phone ?? "—"}</TableCell>
                  <TableCell className="font-mono text-sm">{c.index ?? "—"}</TableCell>
                  <TableCell>{c.city}</TableCell>
                  <TableCell className="text-right tabular-nums">{c.sales}</TableCell>
                  <TableCell className="tabular-nums">{formatBusinessDate(new Date(c.created_at))}</TableCell>
                  {canChange ? <TableCell><IdentityDialog customerId={c.id} name={c.full_name} /></TableCell> : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>
    </div>
  );
}

export default function CustomersPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <PageShell title={t("customers.title")} fallback={<ListSkeleton pills={1} tiles={0} />}>
      <Customers searchParams={searchParams} />
    </PageShell>
  );
}
