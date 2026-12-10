"use client";

import Link from "next/link";
import { useRef } from "react";
import { MonthYearPills } from "@/components/month-year-pills";
import { PillSelect } from "@/components/pill-select";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";

/**
 * Month (or All months) and Year, and City for people who see more than themselves — a plain GET form (?month=, ?city=),
 * applied as soon as a choice changes. Future months cannot be picked.
 */
export function PerformanceFilters({ month, current, cities, city }: {
  month: string;
  current: string;
  cities?: { id: string; name: string }[];
  city?: string;
}) {
  const form = useRef<HTMLFormElement>(null);
  const submit = () => requestAnimationFrame(() => form.current?.requestSubmit());
  const changed = month !== current || Boolean(city);
  return (
    <form ref={form} key={`${month}|${city ?? ""}`} action="/performance" className="relative z-20 flex flex-wrap items-center gap-2">
      <MonthYearPills value={month} current={current} max={current} monthLabel={t("performance.month")} allLabel={t("picker.allMonths")} onPick={submit} />
      {cities ? (
        <PillSelect id="city" name="city" label={t("performance.city")} display={cities.find((c) => c.id === city)?.name ?? t("performance.allCities")}
          blank="" defaultValue={city ?? ""} onChange={submit}>
          <option value="">{t("performance.allCities")}</option>
          {cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </PillSelect>
      ) : null}
      <noscript>
        <Button type="submit" variant="outline" className="h-[34px]">{t("stock.show")}</Button>
      </noscript>
      {changed ? (
        <Link href="/performance" className="flex h-[34px] shrink-0 items-center rounded-lg px-2.5 text-[13.5px] font-semibold text-brand-link transition-colors hover:bg-muted">
          {t("performance.clearFilters")}
        </Link>
      ) : null}
    </form>
  );
}
