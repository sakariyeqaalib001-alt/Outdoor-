"use client";

import Link from "next/link";
import { useRef } from "react";
import { MonthYearPills } from "@/components/month-year-pills";
import { PillSelect } from "@/components/pill-select";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";

type Option = { id: string; name: string };
export type BoardFilterValues = { period: string; city_id: string; branch_id: string; agent_id: string; service: string };

/** Lead Dashboard filters (L3, D-59): Month / Year (All months = the whole year), city, branch, agent, service. */
export function DashboardFilters({ values, current, cities, branches, people, services }: {
  values: BoardFilterValues; current: string; cities?: Option[]; branches: Option[]; people: Option[]; services: Option[];
}) {
  const form = useRef<HTMLFormElement>(null);
  const submit = () => requestAnimationFrame(() => form.current?.requestSubmit());
  const all = t("leads.filters.all");
  const changed = values.period !== current || Boolean(values.city_id || values.branch_id || values.agent_id || values.service);
  const pill = (id: Exclude<keyof BoardFilterValues, "period">, label: string, options: Option[]) => (
    <PillSelect id={id} name={id} label={label} display={options.find((o) => o.id === values[id])?.name ?? all} blank=""
      defaultValue={values[id]} onChange={submit} pillClassName="max-w-full shrink">
      <option value="">{all}</option>
      {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
    </PillSelect>
  );
  return (
    <form ref={form} action="/leads/dashboard" className="relative z-20 flex flex-wrap items-center gap-2">
      <MonthYearPills key={values.period} name="period" value={values.period} current={current} max={current}
        monthLabel={t("sales.month")} allLabel={t("picker.allMonths")} onPick={submit} />
      {cities ? pill("city_id", t("leads.filters.city"), cities) : null}
      {pill("branch_id", t("leads.filters.branch"), branches)}
      {people.length ? pill("agent_id", t("leads.filters.agent"), people) : null}
      {pill("service", t("leads.filters.service"), services)}
      <noscript>
        <Button type="submit" variant="outline" className="h-[34px]">{t("stock.show")}</Button>
      </noscript>
      {changed ? (
        <Link href="/leads/dashboard" className="flex h-[34px] shrink-0 items-center rounded-lg px-2.5 text-[13.5px] font-semibold text-brand-link transition-colors hover:bg-muted">
          {t("sales.clearFilters")}
        </Link>
      ) : null}
    </form>
  );
}
