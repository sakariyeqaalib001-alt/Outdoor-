"use client";

import Link from "next/link";
import { useRef } from "react";
import { Search } from "lucide-react";
import { PILL, PillSelect } from "@/components/pill-select";
import { t } from "@/lib/i18n";
import { SURVEY_PERIODS } from "@/lib/kobo-period";
import { cn } from "@/lib/utils";

export type FilterSelect = { name: string; label: string; value: string; options: { value: string; label: string }[] };

/** A checkbox shown as a filter pill, tinted when ticked (redesign R9). */
const TOGGLE = cn(PILL, "cursor-pointer border-border bg-card has-checked:border-brand-highlight/55 has-checked:bg-brand-highlight/6 has-checked:font-semibold has-checked:text-brand-link");

/**
 * Filters of the survey pages — a plain GET form, so every view can be bookmarked and exported as shown. Choosing a
 * value reloads the page; search applies with Enter or the button. Shown as dashboard-style pills (redesign R9); the
 * names, values and reloads are the same as before.
 */
export function SurveyFilters({ path, period, grain, search, selects = [], toggles, hidden = {}, reset }: {
  path: string;
  period: string;
  grain?: string;
  search?: string;
  selects?: FilterSelect[];
  toggles?: { test: boolean; deleted: boolean };
  hidden?: Record<string, string>;
  reset?: boolean;
}) {
  const form = useRef<HTMLFormElement>(null);
  const submit = () => requestAnimationFrame(() => form.current?.requestSubmit());
  // A new address redraws the pills from the values it carries (e.g. after "Clear filters").
  const shown = JSON.stringify([period, grain, search, selects.map((s) => s.value), toggles, hidden]);
  return (
    <form key={shown} ref={form} action={path} className="relative z-20 flex flex-wrap items-center gap-2">
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <PillSelect id="period" name="period" label={t("surveys.filter.period")} display={t(`surveys.periods.${period}` as "surveys.periods.all")} blank="all" defaultValue={period} onChange={submit}>
        {SURVEY_PERIODS.map((p) => <option key={p} value={p}>{t(`surveys.periods.${p}`)}</option>)}
      </PillSelect>
      {grain !== undefined ? (
        <PillSelect id="grain" name="grain" label={t("surveys.filter.grain")} display={t(`surveys.grains.${grain}` as "surveys.grains.day")} blank={grain} defaultValue={grain} onChange={submit}>
          {(["day", "week", "month"] as const).map((g) => <option key={g} value={g}>{t(`surveys.grains.${g}`)}</option>)}
        </PillSelect>
      ) : null}
      {selects.map((s) => (
        <PillSelect key={s.name} id={s.name} name={s.name} label={s.label} pillClassName="max-w-full shrink" display={s.options.find((o) => o.value === s.value)?.label ?? t("surveys.filter.all")}
          blank="" defaultValue={s.value} onChange={submit}>
          <option value="">{t("surveys.filter.all")}</option>
          {s.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </PillSelect>
      ))}
      {search !== undefined ? (
        <div className={cn(PILL, "w-full pr-1 sm:w-72", search ? "border-brand-highlight/55 bg-brand-highlight/6" : "border-border bg-card")}>
          <label htmlFor="q" className="text-muted-foreground">{t("surveys.filter.search")}</label>
          <input id="q" name="q" defaultValue={search} maxLength={100} placeholder={t("surveys.filter.searchHint")}
            className="h-full min-w-0 flex-1 bg-transparent text-base font-semibold text-foreground outline-none placeholder:font-normal placeholder:text-muted-foreground md:text-[13.5px]" />
          <button type="submit" aria-label={t("surveys.filter.searchButton")}
            className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
            <Search aria-hidden="true" className="size-4 stroke-2" />
          </button>
        </div>
      ) : null}
      {toggles ? (
        <>
          <label className={TOGGLE}>
            <input type="checkbox" name="test" value="1" defaultChecked={toggles.test} onChange={submit} className="size-3.5 accent-primary" />
            {t("surveys.filter.includeTest")}
          </label>
          <label className={TOGGLE}>
            <input type="checkbox" name="deleted" value="1" defaultChecked={toggles.deleted} onChange={submit} className="size-3.5 accent-primary" />
            {t("surveys.filter.includeDeleted")}
          </label>
        </>
      ) : null}
      {reset ? (
        <Link href={path + (hidden.list ? `?list=${hidden.list}` : "")} className="flex h-[34px] shrink-0 items-center rounded-lg px-2.5 text-[13.5px] font-semibold text-brand-link transition-colors hover:bg-muted">
          {t("surveys.filter.reset")}
        </Link>
      ) : null}
    </form>
  );
}
