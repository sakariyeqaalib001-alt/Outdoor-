import { Empty } from "@/components/dashboard/parts";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDateTime, formatMonthLabel } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { formatUSD } from "@/lib/money";
import type { Cell, Column } from "@/lib/reports";
import { cn } from "@/lib/utils";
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

/**
 * One report table; the last row is bold when it is the total. Redesign R8: sits inside a titled box, so it has no
 * border of its own; an empty table shows the "nothing here" card. wrapHeads lets long column names take two lines.
 */
export function ReportTable({ data, empty, totalLast = false, wrapHeads = false }: { data: Dataset; empty: string; totalLast?: boolean; wrapHeads?: boolean }) {
  if (data.rows.length === 0) return <Empty text={empty} />;
  return (
    <Table className="min-w-[640px]">
      <TableHeader>
        <TableRow>
          {data.columns.map((c) => (
            <TableHead key={c.key} className={cn(numeric(c) && "text-right", wrapHeads && "h-auto py-2 leading-snug whitespace-normal")}>{t(c.label)}</TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {data.rows.map((row, i) => (
          <TableRow key={i} className={totalLast && i === data.rows.length - 1 ? "bg-muted/40 font-semibold" : undefined}>
            {data.columns.map((c) => (
              <TableCell key={c.key} className={numeric(c) ? "text-right tabular-nums" : c.key === "phone" || c.key === "index_number" ? "font-mono text-sm" : undefined}>
                {show(c, row[c.key])}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
