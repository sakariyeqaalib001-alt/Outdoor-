import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { ArrowRight, ArrowUpRight, BarChart3 } from "lucide-react";
import { palette } from "@/lib/brand";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { BasisTag } from "./parts";

/**
 * Sales Overview building blocks (redesign round 2, T-38). Display only: every figure, label and link comes
 * from the page exactly as before. Server components; hover details use CSS only.
 */

/** Zero figures are shown in gray-500 so a page with no sales reads as "nothing yet" at a glance. */
const zeroStyle = (zero: boolean) => (zero ? { color: palette.gray500 } : undefined);
const tint = (hex: string, pct: number) => `color-mix(in srgb, ${hex} ${pct}%, transparent)`;

const CARD = "rounded-[12px] border border-border bg-card";
const PAD = "p-4 md:p-[18px] xl:p-5";

/** A white section card with a Title Case heading, a short description and an optional action. */
export function Panel({
  title,
  description,
  action,
  marker,
  children,
  className,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  /** Colour square before the title (a product's or city's chart colour). */
  marker?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn(CARD, PAD, "flex min-w-0 flex-col gap-[18px]", className)}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="flex items-center gap-2 text-base leading-snug text-foreground normal-case">
            {marker ? <span aria-hidden="true" className="size-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: marker }} /> : null}
            {title}
          </h2>
          {description ? <p className="text-[13px] text-muted-foreground">{description}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** "View sales →" style link for a panel header. */
export function PanelLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="flex shrink-0 items-center gap-1 text-[13.5px] font-semibold text-brand-link underline-offset-4 hover:underline">
      {children}
      <ArrowRight aria-hidden="true" className="size-3.5 stroke-2" />
    </Link>
  );
}

/**
 * A big figure: icon, label, number, one line of context. With a link the whole card opens the sales behind it.
 * "md" is the smaller tile used inside a panel (Operations).
 */
export function OverviewKpi({
  icon: Icon,
  label,
  value,
  zero,
  note,
  href,
  tag,
  size = "lg",
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  zero: boolean;
  note?: string;
  href?: string;
  /** Shown at the right of the label, e.g. the Submitted tag. */
  tag?: React.ReactNode;
  size?: "lg" | "md";
}) {
  const lg = size === "lg";
  const body = (
    <>
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="flex size-[30px] shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Icon aria-hidden="true" className="size-4 stroke-[1.9]" />
        </span>
        <span className={cn("min-w-0 flex-1 font-semibold text-muted-foreground", lg ? "truncate text-sm" : "text-[13px] leading-snug")}>{label}</span>
        {tag}
        {href ? <ArrowUpRight aria-hidden="true" className="size-4 shrink-0 stroke-2 text-border transition-colors group-hover/kpi:text-primary" /> : null}
      </div>
      <p
        className={cn(
          "leading-[1.05] font-semibold tracking-[-0.01em] text-foreground tabular-nums",
          lg ? "text-2xl md:text-[30px] xl:text-[32px]" : "text-2xl"
        )}
        style={zeroStyle(zero)}
      >
        {value}
      </p>
      {note ? <p className="mt-auto border-t border-border/60 pt-2.5 text-[12.5px] text-muted-foreground">{note}</p> : null}
    </>
  );
  const cls = cn(
    "flex min-w-0 flex-col gap-3",
    lg ? cn(CARD, PAD, "shadow-[0_1px_2px_rgb(41_48_51/0.04)]") : "rounded-[10px] border border-border bg-card p-3.5"
  );
  if (!href) return <div className={cls}>{body}</div>;
  return (
    <Link
      href={href}
      aria-label={`${label}: ${value}`}
      className={cn(
        cls,
        "group/kpi transition-[box-shadow,border-color] duration-150 hover:border-brand-highlight/60 hover:shadow-[0_8px_20px_rgb(41_48_51/0.08)] focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      )}
    >
      {body}
    </Link>
  );
}

/** Label-over-value figures in a grid (the Selected Period panel, city and product cards). */
export function FigureList({ items, size = "lg", className }: { items: [string, string][]; size?: "lg" | "md"; className?: string }) {
  return (
    <dl className={cn("grid gap-x-4 gap-y-3.5", className)}>
      {items.map(([k, v]) => (
        <div key={k} className="flex min-w-0 flex-col gap-0.5">
          <dt className="text-[13px] text-muted-foreground">{k}</dt>
          <dd className={cn("font-semibold text-foreground tabular-nums", size === "lg" ? "text-xl" : "text-base")}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export type SplitStat = { icon: LucideIcon; label: string; value: string; zero: boolean; pct: number | null; color: string; note: string; href: string };

/** New / Retention figures joined in one panel, each with a thin share bar. */
export function SplitStats({ items }: { items: SplitStat[] }) {
  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-[12px] border border-border bg-border md:grid-cols-4">
      {items.map((s) => (
        <Link
          key={s.label}
          href={s.href}
          aria-label={`${s.label}: ${s.value}`}
          className="flex min-w-0 flex-col gap-2 bg-card px-[18px] pt-3.5 pb-4 transition-colors hover:bg-[color-mix(in_srgb,var(--muted)_35%,var(--card))] focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset"
        >
          <span className="flex min-w-0 items-center gap-[7px] text-[13px] font-semibold text-muted-foreground">
            <s.icon aria-hidden="true" className="size-[15px] shrink-0 stroke-[1.9]" />
            <span className="truncate">{s.label}</span>
          </span>
          <span className="text-[22px] leading-[1.1] font-semibold text-foreground tabular-nums" style={zeroStyle(s.zero)}>{s.value}</span>
          <span aria-hidden="true" className="h-1 overflow-hidden rounded-[2px] bg-muted">
            <span className="block h-full rounded-[2px]" style={{ width: `${Math.min(s.pct ?? 0, 100)}%`, backgroundColor: s.color }} />
          </span>
          <span className="text-xs text-muted-foreground">{s.note}</span>
        </Link>
      ))}
    </div>
  );
}

export type MonthBar = { short: string; full: string; units: number; current: boolean };

/** Axis top and step as in the design: small numbers count in ones, bigger ones in fives. */
function scale(peak: number): { max: number; step: number } {
  const max = peak <= 4 ? 4 : Math.ceil(peak / 10) * 10;
  const step = max <= 4 ? 1 : Math.ceil(max / 5 / 5) * 5;
  return { max, step };
}

/** Eligible sales per month as bars; hover (or keyboard focus) shows the month and the count. */
export function MonthBars({ data, label }: { data: MonthBar[]; label: string }) {
  const { max, step } = scale(Math.max(0, ...data.map((d) => d.units)));
  const ticks: number[] = [];
  for (let v = 0; v <= max; v += step) ticks.push(v);
  const empty = data.every((d) => d.units === 0);
  const at = (v: number) => `${(v / max) * 100}%`;
  return (
      <div className="flex gap-2.5" role="group" aria-label={label}>
        <div aria-hidden="true" className="relative h-[200px] w-6 shrink-0">
          {ticks.map((v) => (
            <span key={v} className="absolute right-0 translate-y-1/2 text-[11.5px] text-muted-foreground tabular-nums" style={{ bottom: at(v) }}>
              {v}
            </span>
          ))}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="relative h-[200px]">
            {ticks.map((v) => (
              <div key={v} aria-hidden="true" className={cn("absolute inset-x-0 border-t", v === 0 ? "border-border" : "border-border/55")} style={{ bottom: at(v) }} />
            ))}
            <div className="absolute inset-0 z-[3] flex">
              {data.map((d) => (
                <div
                  key={d.full}
                  tabIndex={0}
                  aria-label={`${d.full}: ${t("dashboard.unitsCount", { n: d.units })}`}
                  className="group/col relative flex flex-1 items-end justify-center rounded-md outline-none hover:bg-primary/6 focus-visible:bg-primary/6 focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  <div className="w-[58%] max-w-9 rounded-t bg-primary transition-colors group-hover/col:bg-brand-link group-focus-visible/col:bg-brand-link" style={{ height: at(d.units) }} />
                  <div
                    className="pointer-events-none absolute left-1/2 z-[5] hidden -translate-x-1/2 flex-col gap-px rounded-lg bg-foreground px-2.5 py-[7px] text-[12.5px] whitespace-nowrap text-white shadow-[0_6px_16px_rgb(41_48_51/0.25)] group-hover/col:flex group-focus-visible/col:flex"
                    style={{ bottom: `calc(${at(d.units)} + 10px)` }}
                  >
                    <span className="text-[11.5px] text-white/75">{d.full}</span>
                    <span className="font-semibold">{t("dashboard.unitsCount", { n: d.units })}</span>
                  </div>
                </div>
              ))}
            </div>
            {empty ? (
              <div className="pointer-events-none absolute inset-0 z-[4] flex items-center justify-center">
                <span className="flex items-center gap-2 rounded-[10px] border border-dashed border-border bg-card px-3.5 py-2.5 text-[13px] text-muted-foreground">
                  <BarChart3 aria-hidden="true" className="size-4 stroke-[1.9] text-primary" />
                  {t("dashboard.noSalesYet")}
                </span>
              </div>
            ) : null}
          </div>
          <div aria-hidden="true" className="flex">
            {data.map((d) => (
              <span key={d.full} className={cn("flex-1 text-center text-[11.5px]", d.current ? "font-semibold text-foreground" : "text-muted-foreground")}>
                {d.short}
              </span>
            ))}
          </div>
        </div>
      </div>
  );
}

/** Chart legend swatch for the panel header (primary colour unless another is given). */
export function Legend({ label, color }: { label: string; color?: string }) {
  return (
    <span className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
      <span aria-hidden="true" className={cn("size-2.5 shrink-0 rounded-[3px]", color ? null : "bg-primary")} style={color ? { backgroundColor: color } : undefined} />
      {label}
    </span>
  );
}

/** Several legend swatches in a row, for charts with more than one series. */
export function Legends({ items }: { items: { label: string; color: string }[] }) {
  return (
    <span className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5">
      {items.map((i) => (
        <Legend key={i.label} label={i.label} color={i.color} />
      ))}
    </span>
  );
}

/** Donut (CSS only) with the total in the middle and the legend underneath. */
export function Composition({
  segments,
  total,
  totalLabel,
  label,
  layout = "stack",
}: {
  segments: { label: string; value: number; display: string; pct: number | null; color: string }[];
  total: string;
  totalLabel: string;
  label: string;
  /** "row" puts the legend beside the ring from small screens up (wide panels). */
  layout?: "stack" | "row";
}) {
  const sum = segments.reduce((s, d) => s + d.value, 0);
  let from = 0;
  const stops = segments.map((d) => {
    const to = from + (sum ? (d.value / sum) * 100 : 0);
    const stop = `${d.color} ${from}% ${to}%`;
    from = to;
    return stop;
  });
  const background = sum ? `conic-gradient(${stops.join(", ")})` : palette.gray100;
  return (
    <div className={cn("flex flex-1 flex-col items-center justify-center gap-5", layout === "row" && "sm:flex-row sm:gap-9")} role="img" aria-label={label}>
      <div className="flex size-40 shrink-0 items-center justify-center rounded-full" style={{ background }}>
        <div className="flex size-[118px] flex-col items-center justify-center gap-0.5 rounded-full bg-card">
          <span className="text-[28px] font-semibold text-foreground tabular-nums" style={zeroStyle(sum === 0)}>{total}</span>
          <span className="text-xs text-muted-foreground">{totalLabel}</span>
        </div>
      </div>
      <ul className={cn("flex w-full flex-col gap-2.5", layout === "row" && "sm:max-w-[360px]")}>
        {segments.map((d) => (
          <li key={d.label} className="flex items-center gap-2 text-[13.5px]">
            <span aria-hidden="true" className="size-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: d.color }} />
            <span className="flex-1 font-semibold">{d.label}</span>
            <span className="w-11 text-right text-muted-foreground tabular-nums">{d.display}</span>
            <span className="w-[52px] text-right font-semibold text-foreground tabular-nums">{d.pct === null ? "—" : `${d.pct}%`}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One highlight row (top branch, top product). Grey icon and value when there is nothing yet. */
export function InsightRow({ icon: Icon, label, value, note, empty, swatch }: { icon: LucideIcon; label: string; value: string; note: string; empty: boolean; swatch?: string }) {
  return (
    <div className="flex items-center gap-3 border-b border-border/60 py-3">
      <span className={cn("flex size-[34px] shrink-0 items-center justify-center rounded-[9px]", empty ? "bg-muted text-muted-foreground" : "bg-primary/10 text-primary")}>
        <Icon aria-hidden="true" className="size-[17px] stroke-[1.8]" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-px">
        <span className="text-[12.5px] text-muted-foreground">{label}</span>
        <span className="flex min-w-0 items-center gap-1.5 text-[15px] font-semibold text-foreground" style={zeroStyle(empty)}>
          {swatch && !empty ? <span aria-hidden="true" className="size-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: swatch }} /> : null}
          <span className="truncate">{value}</span>
        </span>
      </div>
      <span className="text-[12.5px] whitespace-nowrap text-muted-foreground tabular-nums">{note}</span>
    </div>
  );
}

/** Target progress for the month, coloured by the performance band (Phase 14). */
export function TargetProgress({ label, value, pct, color, note }: { label: string; value: string; pct: number | null; color: string; note: string }) {
  return (
    <div className="flex flex-col gap-2 pt-3.5">
      <div className="flex items-baseline justify-between">
        <span className="text-[12.5px] text-muted-foreground">{label}</span>
        <span className="text-[15px] font-semibold text-foreground tabular-nums">{value}</span>
      </div>
      <div aria-hidden="true" className="h-2 overflow-hidden rounded bg-muted">
        <div className="h-full rounded" style={{ width: `${Math.min(pct ?? 0, 100)}%`, backgroundColor: color }} />
      </div>
      <span className="text-[12.5px] text-muted-foreground tabular-nums">{note}</span>
    </div>
  );
}

/** Submitted / waiting / on-hold cards along the bottom. */
export function StatusCard({
  icon: Icon,
  iconColor,
  iconText,
  label,
  value,
  zero,
  note,
  submitted,
  href,
}: {
  icon: LucideIcon;
  iconColor: string;
  iconText?: string;
  label: string;
  value: string;
  zero: boolean;
  note: string;
  submitted?: boolean;
  href?: string;
}) {
  const body = (
    <>
      <span
        className="flex size-9 shrink-0 items-center justify-center rounded-[9px]"
        style={{ backgroundColor: tint(iconColor, iconText ? 22 : 10), color: iconText ?? iconColor }}
      >
        <Icon aria-hidden="true" className="size-[18px] stroke-[1.8]" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-semibold text-muted-foreground">{label}</span>
          {submitted ? <BasisTag basis="submitted" /> : null}
        </div>
        <span className="text-[26px] leading-[1.15] font-semibold text-foreground tabular-nums" style={zeroStyle(zero)}>{value}</span>
        <span className="text-[12.5px] text-muted-foreground">{note}</span>
      </div>
    </>
  );
  const cls = cn(CARD, "flex min-w-0 items-start gap-3.5 px-[18px] py-4");
  if (!href) return <div className={cls}>{body}</div>;
  return (
    <Link
      href={href}
      aria-label={`${label}: ${value}`}
      className={cn(cls, "transition-[box-shadow,border-color] duration-150 hover:border-brand-highlight/60 hover:shadow-[0_8px_20px_rgb(41_48_51/0.08)] focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none")}
    >
      {body}
    </Link>
  );
}
