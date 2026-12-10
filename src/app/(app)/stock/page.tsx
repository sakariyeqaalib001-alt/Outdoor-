import type { Metadata } from "next";
import { Empty, formatCount } from "@/components/dashboard/parts";
import { Panel } from "@/components/panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { businessToday, formatBusinessDateTime, formatDateOnly } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { linesText } from "@/lib/stock";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { acceptTransfer } from "@/server/stock/actions";
import { getAccess } from "@/server/auth/access";
import { getSessionId } from "@/server/auth/session";
import { getReport, getStockContext, listTransfers } from "@/server/stock/queries";
import { LocationTable } from "./stock-parts";
import { StockShell } from "./stock-shell";
import { ActionButton } from "./stock-ui";

export const metadata: Metadata = { title: t("nav.stock") };

/** Stock Overview (redesign R7): stock waiting for acceptance, then today's stock per location. */
async function Overview() {
  const today = businessToday();
  const supabase = await createSupabaseServerClient();
  const [{ items, locations }, report, transfers, access, ids] = await Promise.all([
    getStockContext(),
    getReport(today, today),
    listTransfers(),
    getAccess(),
    supabase ? getSessionId(supabase) : null,
  ]);
  const isSuperAdmin = access.roles.includes("super_admin");
  const itemName = Object.fromEntries(items.map((i) => [i.id, i.display_name]));
  const locationById = Object.fromEntries(locations.map((l) => [l.id, l]));
  const shownLocations = locations.filter((l) => report.some((r) => r.location_id === l.id));
  const cell = (loc: string, item: string) => report.find((r) => r.location_id === loc && r.item_id === item);
  const toAccept = transfers.filter(
    (tr) => tr.status === "sent" && (isSuperAdmin || (ids && locationById[tr.to_location_id]?.leader_id === ids.userId))
  );

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <p className="max-w-4xl text-sm text-muted-foreground">{t("stock.overviewIntro")}</p>

      {toAccept.length > 0 ? (
        <Panel
          title={t("stock.toAccept")}
          description={`${t("stock.toAcceptIntro")} ${t(toAccept.length === 1 ? "stock.waitingOne" : "stock.waitingCount", { n: formatCount(toAccept.length) })}`}
          className="border-brand-highlight/55"
        >
          <Table className="min-w-[620px]">
            <TableHeader>
              <TableRow>
                <TableHead>{t("stock.sentAt")}</TableHead>
                <TableHead>{t("stock.supervisor")}</TableHead>
                <TableHead>{t("stock.items")}</TableHead>
                <TableHead className="w-28"><span className="sr-only">{t("stock.accept")}</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {toAccept.map((tr) => (
                <TableRow key={tr.id}>
                  <TableCell className="whitespace-nowrap tabular-nums">{formatBusinessDateTime(new Date(tr.sent_at))}</TableCell>
                  <TableCell className="font-semibold">{locationById[tr.to_location_id]?.label}</TableCell>
                  <TableCell>{linesText(tr.lines, itemName)}</TableCell>
                  <TableCell>
                    <ActionButton label="stock.accept" run={acceptTransfer.bind(null, tr.id)} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Panel>
      ) : null}

      <Panel title={t("stock.byLocation")} description={t("stock.byLocationIntro", { date: formatDateOnly(today) })}>
        {shownLocations.length === 0 ? <Empty text={t("stock.noStock")} /> : <LocationTable items={items} locations={shownLocations} cell={cell} />}
      </Panel>
    </div>
  );
}

export default function StockPage() {
  return (
    <StockShell>
      <Overview />
    </StockShell>
  );
}
