"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { BarChart3 } from "lucide-react";
import { chartAxis, chartGrid, palette } from "@/lib/brand";

/**
 * Dashboard charts (Phase 10) on Recharts, in brand-kit colours only. Every chart has a text alternative
 * (aria-label + the figures shown in cards or tables next to it), so colour is never the only signal.
 */

export type Series = { key: string; label: string; color: string };
export type Point = { label: string } & Record<string, number | string>;
type ValueKind = "units" | "usd";

const units = new Intl.NumberFormat("en-US");
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const format = (kind: ValueKind) => (v: number) => (kind === "usd" ? usd.format(v) : units.format(v));

/** Dark hover box, as on the Sales Overview month bars (redesign R3). */
const tooltipStyle = {
  contentStyle: {
    backgroundColor: palette.gray900,
    border: "none",
    borderRadius: 8,
    padding: "7px 10px",
    fontSize: 12.5,
    boxShadow: "0 6px 16px rgb(41 48 51 / 0.25)",
  },
  labelStyle: { color: palette.gray200, fontSize: 11.5, marginBottom: 2 },
  itemStyle: { color: "#FFFFFF", fontWeight: 600, paddingTop: 1, paddingBottom: 1 },
};
const axis = { stroke: chartAxis, fontSize: 11.5, tickLine: false, axisLine: false } as const;
const barCursor = { fill: palette.green700, fillOpacity: 0.06 };
const legendProps = {
  iconType: "square" as const,
  iconSize: 10,
  wrapperStyle: { fontSize: 12.5, paddingTop: 6 },
  formatter: (value: string) => <span style={{ color: palette.gray700 }}>{value}</span>,
};

/** Shown over a chart whose figures are all zero, when the page passes a message. */
function EmptyOverlay({ text }: { text: string }) {
  return (
    <div className="pointer-events-none absolute inset-0 z-[4] flex items-center justify-center">
      <span className="flex items-center gap-2 rounded-[10px] border border-dashed border-border bg-card px-3.5 py-2.5 text-[13px] text-muted-foreground">
        <BarChart3 aria-hidden="true" className="size-4 stroke-[1.9] text-primary" />
        {text}
      </span>
    </div>
  );
}

const allZero = (data: Point[], keys: string[]) => data.every((d) => keys.every((k) => !Number(d[k] ?? 0)));

/** Line chart over months (one or more series). */
export function TrendChart({
  data,
  series,
  kind = "units",
  height = 260,
  label,
  legend = true,
  emptyText,
}: {
  data: Point[];
  series: Series[];
  kind?: ValueKind;
  height?: number;
  label: string;
  /** false when the page shows the legend in the panel header. */
  legend?: boolean;
  emptyText?: string;
}) {
  const empty = emptyText !== undefined && allZero(data, series.map((s) => s.key));
  return (
    <div role="img" aria-label={label} style={{ height }} className="relative w-full">
      {empty ? <EmptyOverlay text={emptyText} /> : null}
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={chartGrid} vertical={false} />
          <XAxis dataKey="label" {...axis} />
          <YAxis {...axis} width={kind === "usd" ? 64 : 40} allowDecimals={false} tickFormatter={format(kind)} />
          <Tooltip {...tooltipStyle} cursor={{ stroke: palette.gray300, strokeDasharray: "3 3" }} formatter={(v) => format(kind)(Number(v))} />
          {legend && series.length > 1 ? <Legend {...legendProps} /> : null}
          {series.map((s) => (
            <Line key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2.5} dot={{ r: 3, fill: s.color, strokeWidth: 0 }} activeDot={{ r: 5, strokeWidth: 2, stroke: "#FFFFFF" }} />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Vertical bars over categories or months; stacked when asked. */
export function BarsChart({
  data,
  series,
  kind = "units",
  stacked = false,
  height = 260,
  label,
  legend = true,
  emptyText,
}: {
  data: Point[];
  series: Series[];
  kind?: ValueKind;
  stacked?: boolean;
  height?: number;
  label: string;
  /** false when the page shows the legend in the panel header. */
  legend?: boolean;
  emptyText?: string;
}) {
  const empty = emptyText !== undefined && allZero(data, series.map((s) => s.key));
  return (
    <div role="img" aria-label={label} style={{ height }} className="relative w-full">
      {empty ? <EmptyOverlay text={emptyText} /> : null}
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={chartGrid} vertical={false} />
          <XAxis dataKey="label" {...axis} />
          <YAxis {...axis} width={kind === "usd" ? 64 : 40} allowDecimals={false} tickFormatter={format(kind)} />
          <Tooltip {...tooltipStyle} cursor={barCursor} formatter={(v) => format(kind)(Number(v))} />
          {legend && series.length > 1 ? <Legend {...legendProps} /> : null}
          {series.map((s, i) => (
            <Bar
              key={s.key}
              dataKey={s.key}
              name={s.label}
              fill={s.color}
              stackId={stacked ? "a" : undefined}
              radius={stacked ? (i === series.length - 1 ? [4, 4, 0, 0] : 0) : [4, 4, 0, 0]}
              maxBarSize={36}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** One bar per category, each in its own colour (e.g. units by product). */
export function CategoryBars({
  data,
  kind = "units",
  height = 240,
  label,
  valueLabel,
  emptyText,
}: {
  data: { label: string; value: number; color: string }[];
  kind?: ValueKind;
  height?: number;
  label: string;
  /** Name shown in the hover box (e.g. "Sales"). */
  valueLabel?: string;
  emptyText?: string;
}) {
  const empty = emptyText !== undefined && data.every((d) => !d.value);
  return (
    <div role="img" aria-label={label} style={{ height }} className="relative w-full">
      {empty ? <EmptyOverlay text={emptyText} /> : null}
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={chartGrid} vertical={false} />
          <XAxis dataKey="label" {...axis} />
          <YAxis {...axis} width={kind === "usd" ? 64 : 40} allowDecimals={false} tickFormatter={format(kind)} />
          <Tooltip {...tooltipStyle} cursor={barCursor} formatter={(v) => format(kind)(Number(v))} />
          <Bar dataKey="value" name={valueLabel} radius={[4, 4, 0, 0]} maxBarSize={44}>
            {data.map((d) => (
              <Cell key={d.label} fill={d.color} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Donut with the total in the middle and a legend with shares. */
export function DonutChart({
  data,
  center,
  centerLabel,
  label,
}: {
  data: { label: string; value: number; color: string }[];
  center: string;
  centerLabel: string;
  label: string;
}) {
  const total = data.reduce((s, d) => s + d.value, 0);
  const shown = total ? data : [{ label: "", value: 1, color: palette.gray100 }];
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row" role="img" aria-label={label}>
      <div className="relative size-44 shrink-0">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={shown} dataKey="value" nameKey="label" innerRadius="68%" outerRadius="100%" paddingAngle={total ? 1.5 : 0} stroke="none" isAnimationActive={false}>
              {shown.map((d, i) => (
                <Cell key={i} fill={d.color} />
              ))}
            </Pie>
            {total ? <Tooltip {...tooltipStyle} formatter={(v) => units.format(Number(v))} /> : null}
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
          <span className="text-2xl font-semibold text-foreground tabular-nums">{center}</span>
          <span className="text-xs text-muted-foreground">{centerLabel}</span>
        </div>
      </div>
      <ul className="grid w-full gap-2 text-sm">
        {data.map((d) => (
          <li key={d.label} className="flex items-center gap-2">
            <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: d.color }} aria-hidden="true" />
            <span className="flex-1 font-semibold">{d.label}</span>
            <span className="tabular-nums text-muted-foreground">{units.format(d.value)}</span>
            <span className="w-11 text-right font-semibold text-foreground tabular-nums">{total ? `${Math.round((d.value / total) * 100)}%` : "—"}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
