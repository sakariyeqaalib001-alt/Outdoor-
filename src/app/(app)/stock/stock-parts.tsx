import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { t } from "@/lib/i18n";
import type { StockItem } from "@/server/stock/queries";

/** Display-only pieces shared by the Stock tabs (redesign R7). */

type Cell = { closing: number; in_transit: number } | undefined;

/** Quantity per location and item, with "+n in transit" under a count when stock is on its way. */
export function LocationTable({
  items,
  locations,
  cell,
}: {
  items: StockItem[];
  locations: { id: string; label: string }[];
  cell: (locationId: string, itemId: string) => Cell;
}) {
  return (
    <Table className="min-w-[560px]">
      <TableHeader>
        <TableRow>
          <TableHead>{t("stock.location")}</TableHead>
          {items.map((i) => (
            <TableHead key={i.id} className="text-right">{i.display_name}</TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {locations.map((loc) => (
          <TableRow key={loc.id}>
            <TableCell className="font-semibold">{loc.label}</TableCell>
            {items.map((i) => {
              const c = cell(loc.id, i.id);
              return (
                <TableCell key={i.id} className="text-right tabular-nums">
                  <span className="text-base font-semibold text-foreground">{c?.closing ?? 0}</span>
                  {c && c.in_transit > 0 ? <span className="block text-xs text-muted-foreground">+{c.in_transit} {t("stock.inTransit")}</span> : null}
                </TableCell>
              );
            })}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** "3 WiFi Router · 2 PDCOM" as chips: per-item totals shown above a list. */
export function ItemTotals({ items, totals }: { items: StockItem[]; totals: Record<string, number> }) {
  return (
    <ul className="flex flex-wrap gap-2" aria-label={t("stock.total")}>
      {items.map((i) => (
        <li key={i.id} className="flex h-8 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm">
          <span className="font-semibold text-foreground tabular-nums">{totals[i.id] ?? 0}</span>
          <span className="text-muted-foreground">{i.display_name}</span>
        </li>
      ))}
    </ul>
  );
}

/** A form checkbox shown as a choice box (same look as the other restyled forms). */
export function ChoiceCheckbox({ name, label }: { name: string; label: string }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[10px] border border-border bg-card px-3 py-2.5 text-sm transition-colors hover:border-input has-checked:border-brand-highlight/55 has-checked:bg-brand-highlight/6 has-focus-visible:ring-3 has-focus-visible:ring-ring/50">
      <input type="checkbox" name={name} value="true" className="size-4 accent-[#047B95]" />
      {label}
    </label>
  );
}
