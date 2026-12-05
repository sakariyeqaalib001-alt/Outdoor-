import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDateTime, formatMonthLabel } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { formatUSD } from "@/lib/money";
import type { Cell, Column } from "@/lib/reports";
import type { Dataset } from "@/server/reports/data";

function show(c: Column, v: Cell): string {
  if (v === null || v === undefined || v === "") return "—";
  switch (c.kind) {
    case "datetime":
      return formatBusinessDateTime(new Date(String(v)));
    case "month":
      return formatMonthLabel(String(v).slice(0, 7));
    case "money":
      return formatUSD(Number(v));
    case "pct":
      return `${v}%`;
    case "int":
      return Number(v).toLocaleString("en-US");
    default:
      return String(v);
  }
}

const numeric = (c: Column) => c.kind === "int" || c.kind === "money" || c.kind === "pct";

/** One report table; the last row is bold when it is the total. */
export function ReportTable({ data, empty, totalLast = false }: { data: Dataset; empty: string; totalLast?: boolean }) {
  return (
    <div className="overflow-x-auto rounded-lg border bg-white">
      <Table className="min-w-[640px]">
        <TableHeader>
          <TableRow>
            {data.columns.map((c) => (
              <TableHead key={c.key} className={numeric(c) ? "text-right" : undefined}>{t(c.label)}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={data.columns.length} className="py-10 text-center text-muted-foreground">{empty}</TableCell>
            </TableRow>
          ) : (
            data.rows.map((row, i) => (
              <TableRow key={i} className={totalLast && i === data.rows.length - 1 ? "bg-muted/40 font-semibold" : undefined}>
                {data.columns.map((c) => (
                  <TableCell key={c.key} className={numeric(c) ? "text-right tabular-nums" : c.key === "phone" || c.key === "index_number" ? "font-mono text-sm" : undefined}>
                    {show(c, row[c.key])}
                  </TableCell>
                ))}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}
