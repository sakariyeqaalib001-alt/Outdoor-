"use client";

import Link from "next/link";
import { useRef } from "react";
import { PillSelect } from "@/components/pill-select";
import { Button } from "@/components/ui/button";
import { formatMonthLabel } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";

/**
 * Follow-up month (or All months) and Show — a plain GET form that applies as soon as a choice changes (D-44).
 * Shown as the dashboard's filter pills (redesign R6); same `month` / `show` address as before.
 */
export function FollowUpFilter({ months, month, shows, show }: { months: string[]; month: string; shows: readonly string[]; show: string }) {
  const form = useRef<HTMLFormElement>(null);
  const submit = () => requestAnimationFrame(() => form.current?.requestSubmit());
  const current = months[0];
  const changed = month !== current || show !== shows[0];
  return (
    <form ref={form} className="relative z-20 flex flex-wrap items-center gap-2">
      <PillSelect
        id="month"
        name="month"
        label={t("followUp.dueMonth")}
        display={month === "all" ? t("followUp.allMonths") : formatMonthLabel(month)}
        blank={current}
        defaultValue={month}
        onChange={submit}
      >
        <option value="all">{t("followUp.allMonths")}</option>
        {months.map((mo) => (
          <option key={mo} value={mo}>{formatMonthLabel(mo)}</option>
        ))}
      </PillSelect>
      <PillSelect id="show" name="show" label={t("followUp.show")} display={t(`followUp.shows.${show}` as MessageKey)} blank={shows[0]} defaultValue={show} onChange={submit}>
        {shows.map((s) => (
          <option key={s} value={s}>{t(`followUp.shows.${s}` as MessageKey)}</option>
        ))}
      </PillSelect>
      <noscript>
        <Button type="submit" variant="outline" className="h-[34px]">{t("stock.show")}</Button>
      </noscript>
      {changed ? (
        <Link href="/follow-up" className="flex h-[34px] shrink-0 items-center rounded-lg px-2.5 text-[13.5px] font-semibold text-brand-link transition-colors hover:bg-muted">
          {t("followUp.clearFilters")}
        </Link>
      ) : null}
    </form>
  );
}
