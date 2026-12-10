import type { Metadata } from "next";
import { ChevronDown } from "lucide-react";
import { Empty } from "@/components/dashboard/parts";
import { CARD, PAD, Panel } from "@/components/panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { businessToday, formatBusinessDateTime, formatDateOnly } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { linesText } from "@/lib/stock";
import { cn } from "@/lib/utils";
import {
  getReport,
  getStockContext,
  listMovements,
  listMovementsBetween,
  listTransfersBetween,
  namesOf,
} from "@/server/stock/queries";
import { ItemTotals, LocationTable } from "../stock-parts";
import { StockShell } from "../stock-shell";
import { DateRangeFilter, TransferStatus } from "../stock-ui";

export const metadata: Metadata = { title: t("stock.tabHistory") };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/** Report & history (redesign R7): dates as filter pills, the stock report, received / issued, stock by location and the movement history. */
async function History({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const today = businessToday();
  const monthStart = `${today.slice(0, 8)}01`;
  const from = typeof params.from === "string" && DATE.test(params.from) ? params.from : monthStart;
  const to = typeof params.to === "string" && DATE.test(params.to) && params.to >= from ? params.to : today;

  const [{ items, locations }, report, receivedRows, issuedRows, movements] = await Promise.all([
    getStockContext(),
    getReport(from, to),
    listMovementsBetween(from, to, ["receipt", "return"]),
    listTransfersBetween(from, to),
    listMovements(),
  ]);
  const names = await namesOf([...movements, ...receivedRows].map((m) => m.actor_id));
  const itemName = Object.fromEntries(items.map((i) => [i.id, i.display_name]));
  const locationById = Object.fromEntries(locations.map((l) => [l.id, l]));
  const label = (id: string | null) => (id ? locationById[id]?.label ?? "—" : "—");

  // Totals per item for the chosen dates.
  const perItem = (pick: (itemId: string) => number) => Object.fromEntries(items.map((i) => [i.id, pick(i.id)]));
  const fromSupplier = perItem((id) => sum(receivedRows.filter((m) => m.movement_type === "receipt" && m.item_id === id).map((m) => m.quantity)));
  const returned = perItem((id) => sum(receivedRows.filter((m) => m.movement_type === "return" && m.item_id === id).map((m) => m.quantity)));
  const receivedTotal = perItem((id) => fromSupplier[id] + returned[id]);
  const liveIssues = issuedRows.filter((tr) => tr.status !== "cancelled");
  const issuedTotal = perItem((id) => sum(liveIssues.flatMap((tr) => tr.lines).filter((l) => l.item_id === id).map((l) => l.quantity)));
  const usedOnSales = perItem((id) => sum(report.filter((r) => r.item_id === id).map((r) => r.issued)));
  const adjusted = perItem((id) => sum(report.filter((r) => r.item_id === id).map((r) => r.adjusted)));
  // Whole-company totals: moves between our own stores (issues to Supervisors, team returns) cancel out,
  // so end = start + from supplier + returned by customers − given to customers ± adjustments.
  const fromCustomers = perItem((id) =>
    sum(receivedRows.filter((m) => m.movement_type === "return" && !m.from_location_id && m.item_id === id).map((m) => m.quantity))
  );
  const startStock = perItem((id) => sum(report.filter((r) => r.item_id === id).map((r) => r.opening)));
  const endStock = perItem((id) => sum(report.filter((r) => r.item_id === id).map((r) => r.closing)));
  const faultyEnd = perItem((id) =>
    sum(report.filter((r) => r.item_id === id && locationById[r.location_id]?.kind === "faulty").map((r) => r.closing))
  );
  const showAdjusted = items.some((i) => adjusted[i.id] !== 0);
  const showFaulty = items.some((i) => faultyEnd[i.id] !== 0);

  const summary: { key: string; label: string; values: Record<string, number>; strong?: boolean; muted?: boolean }[] = [
    { key: "start", label: t("stock.sumStart", { date: formatDateOnly(from) }), values: startStock, strong: true },
    { key: "supplier", label: t("stock.sumFromSupplier"), values: fromSupplier },
    { key: "returned", label: t("stock.sumReturned"), values: fromCustomers },
    { key: "used", label: t("stock.sumUsed"), values: usedOnSales },
    ...(showAdjusted ? [{ key: "adjusted", label: t("stock.sumAdjusted"), values: adjusted }] : []),
    { key: "end", label: t("stock.sumEnd", { date: formatDateOnly(to) }), values: endStock, strong: true },
    ...(showFaulty ? [{ key: "faulty", label: t("stock.sumFaulty"), values: faultyEnd, muted: true }] : []),
    { key: "issued", label: t("stock.sumIssued"), values: issuedTotal, muted: true },
  ];

  const shownLocations = locations.filter((l) => report.some((r) => r.location_id === l.id && (r.closing !== 0 || r.in_transit !== 0)));
  const cell = (loc: string, item: string) => report.find((r) => r.location_id === loc && r.item_id === item);

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <DateRangeFilter from={from} to={to} changed={from !== monthStart || to !== today} />

      <Panel title={t("stock.report")} description={t("stock.reportIntro", { from: formatDateOnly(from), to: formatDateOnly(to) })}>
        <Table className="min-w-[560px]">
          <TableHeader>
            <TableRow>
              <TableHead />
              {items.map((i) => (
                <TableHead key={i.id} className="text-right">{i.display_name}</TableHead>
              ))}
              <TableHead className="text-right">{t("stock.total")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {summary.map((row) => (
              <TableRow key={row.key} className={row.strong ? "bg-muted/50" : undefined}>
                <TableCell className={row.strong ? "font-semibold text-foreground" : row.muted ? "text-muted-foreground" : undefined}>{row.label}</TableCell>
                {items.map((i) => (
                  <TableCell key={i.id} className={cn("text-right tabular-nums", row.strong && "text-base font-semibold text-foreground")}>{row.values[i.id]}</TableCell>
                ))}
                <TableCell className="text-right font-semibold tabular-nums">{sum(items.map((i) => row.values[i.id]))}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Panel>

      <div className="grid items-start gap-4 md:gap-[18px] xl:gap-5 2xl:grid-cols-2">
        <Panel title={t("stock.receivedTitle")} description={t("stock.receivedIntro")}>
          <ItemTotals items={items} totals={receivedTotal} />
          {receivedRows.length === 0 ? (
            <Empty text={t("stock.noneReceived")} />
          ) : (
            <Table className="min-w-[620px]">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("stock.when")}</TableHead>
                  <TableHead>{t("stock.item")}</TableHead>
                  <TableHead className="text-right">{t("stock.quantity")}</TableHead>
                  <TableHead>{t("stock.from")}</TableHead>
                  <TableHead>{t("stock.into")}</TableHead>
                  <TableHead>{t("stock.by")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {receivedRows.map((m) => (
                  <TableRow key={m.id}>
                    <TableCell className="whitespace-nowrap tabular-nums">{formatBusinessDateTime(new Date(m.occurred_at))}</TableCell>
                    <TableCell>{itemName[m.item_id] ?? "—"}</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{m.quantity}</TableCell>
                    <TableCell>
                      {m.movement_type === "receipt" ? t("stock.supplier") : m.from_location_id ? label(m.from_location_id) : t("stock.fromCustomer")}
                      {m.reason ? <span className="block max-w-48 text-xs text-muted-foreground">{m.reason}</span> : null}
                    </TableCell>
                    <TableCell>{label(m.to_location_id)}</TableCell>
                    <TableCell>{m.actor_id ? names[m.actor_id] ?? "—" : "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Panel>

        <Panel title={t("stock.issuedTitle")} description={t("stock.issuedIntro")}>
          <ItemTotals items={items} totals={issuedTotal} />
          {issuedRows.length === 0 ? (
            <Empty text={t("stock.noneIssued")} />
          ) : (
            <>
              <Table className="min-w-[520px]">
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("stock.sentAt")}</TableHead>
                    <TableHead>{t("stock.supervisor")}</TableHead>
                    <TableHead>{t("stock.items")}</TableHead>
                    <TableHead>{t("stock.status")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {issuedRows.map((tr) => (
                    <TableRow key={tr.id} className={tr.status === "cancelled" ? "text-muted-foreground line-through" : undefined}>
                      <TableCell className="whitespace-nowrap tabular-nums">{formatBusinessDateTime(new Date(tr.sent_at))}</TableCell>
                      <TableCell className="font-semibold">{label(tr.to_location_id)}</TableCell>
                      <TableCell>{linesText(tr.lines, itemName)}</TableCell>
                      <TableCell className="whitespace-nowrap"><TransferStatus status={tr.status} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {issuedRows.some((tr) => tr.status === "cancelled") ? <p className="text-xs text-muted-foreground">{t("stock.cancelledNotCounted")}</p> : null}
            </>
          )}
        </Panel>
      </div>

      <Panel title={t("stock.byLocation")} description={t("stock.byLocationIntro", { date: formatDateOnly(to) })}>
        {shownLocations.length === 0 ? <Empty text={t("stock.noStock")} /> : <LocationTable items={items} locations={shownLocations} cell={cell} />}
      </Panel>

      <details className={cn(CARD, PAD, "group")}>
        <summary className="grid cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-0.5 [&::-webkit-details-marker]:hidden">
          <h2 className="text-base leading-snug text-foreground normal-case">{t("stock.history")}</h2>
          <ChevronDown aria-hidden="true" className="row-span-2 mt-0.5 size-4 text-muted-foreground transition-transform group-open:rotate-180" />
          <span className="text-[13px] text-muted-foreground">{t("stock.historyIntro")}</span>
        </summary>
        <div className="mt-[18px]">
          {movements.length === 0 ? (
            <Empty text={t("stock.noMovements")} />
          ) : (
            <Table className="min-w-[960px]">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("stock.when")}</TableHead>
                  <TableHead>{t("stock.type")}</TableHead>
                  <TableHead>{t("stock.item")}</TableHead>
                  <TableHead className="text-right">{t("stock.quantity")}</TableHead>
                  <TableHead>{t("stock.from")}</TableHead>
                  <TableHead>{t("stock.into")}</TableHead>
                  <TableHead>{t("stock.reason")}</TableHead>
                  <TableHead>{t("stock.by")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {movements.map((m) => (
                  <TableRow key={m.id}>
                    <TableCell className="whitespace-nowrap tabular-nums">{formatBusinessDateTime(new Date(m.occurred_at))}</TableCell>
                    <TableCell>{t(`stock.types.${m.movement_type as "receipt"}`)}</TableCell>
                    <TableCell>{itemName[m.item_id] ?? "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{m.quantity}</TableCell>
                    <TableCell>{label(m.from_location_id)}</TableCell>
                    <TableCell>{label(m.to_location_id)}</TableCell>
                    <TableCell className="max-w-56 text-muted-foreground">{m.reason}</TableCell>
                    <TableCell>{m.actor_id ? names[m.actor_id] ?? "—" : "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      </details>
    </div>
  );
}

export default function HistoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <StockShell>
      <History searchParams={searchParams} />
    </StockShell>
  );
}
