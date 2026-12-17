import { Empty } from "@/components/dashboard/parts";
import { palette } from "@/lib/brand";
import { t } from "@/lib/i18n";
import type { RoleInfo } from "@/lib/kobo-model";

/** Building blocks of the survey dashboards (Phase 18b). Server components; brand-kit colours only, figures always shown as text. */

const numberFormat = new Intl.NumberFormat("en-US");
export const n = (v: number) => numberFormat.format(v);
export const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "—");

export const DONUT_COLORS = [palette.green700, palette.orange500, palette.purple500, palette.blue500, palette.pink500, palette.green300];

export type Share = { value: string; label: string; n: number };

/** Answers of a role with their counts: in the form's choice order for prices / spend, else most given first. */
export function shares(info: RoleInfo, counts: Map<string, number>, byChoiceOrder = false): Share[] {
  const rows: Share[] = [];
  const seen = new Set<string>();
  for (const [value, label] of info.choices) {
    seen.add(value);
    const c = counts.get(value) ?? 0;
    if (c > 0) rows.push({ value, label, n: c });
  }
  for (const [value, c] of counts) {
    if (seen.has(value) || c === 0) continue;
    rows.push({ value, label: value === "" ? t("surveys.noAnswer") : value, n: c });
  }
  return byChoiceOrder ? rows : rows.sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
}

/** Horizontal bars with count and share — readable with long answer labels. */
export function ShareBars({ rows, label, href }: { rows: Share[]; label: string; href?: (value: string) => string }) {
  const total = rows.reduce((s, r) => s + r.n, 0);
  const max = Math.max(1, ...rows.map((r) => r.n));
  if (total === 0) return <Empty text={t("surveys.noAnswersYet")} />;
  return (
    <ul className="grid gap-2.5" aria-label={label}>
      {rows.map((r) => (
        <li key={r.value} className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3 text-[13.5px]">
          {href && r.n > 0 ? (
            <a href={href(r.value)} className="block truncate leading-6 font-semibold text-brand-link underline-offset-4 hover:underline" title={r.label}>{r.label}</a>
          ) : (
            <span className="truncate font-semibold text-foreground" title={r.label}>{r.label}</span>
          )}
          <span className="h-2 overflow-hidden rounded-[3px] bg-muted" aria-hidden="true">
            <span className="block h-2 rounded-[3px]" style={{ width: `${(r.n / max) * 100}%`, backgroundColor: palette.green700 }} />
          </span>
          <span className="w-24 text-right font-semibold text-foreground tabular-nums">
            {n(r.n)} <span className="font-normal text-muted-foreground">· {pct(r.n, total)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
