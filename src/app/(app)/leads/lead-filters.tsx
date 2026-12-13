"use client";

import Link from "next/link";
import { useRef } from "react";
import { Search } from "lucide-react";
import { PILL, PillSelect } from "@/components/pill-select";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import { LEAD_STATUSES } from "@/lib/leads";
import { cn } from "@/lib/utils";

type Option = { id: string; name: string };
export type LeadFilterValues = { status: string; service: string; branch_id: string; agent_id: string; city_id: string; q: string; outcome: string; stale: string };

/** A checkbox shown as a filter pill, tinted when ticked (survey filters, R9). */
const TOGGLE = cn(PILL, "cursor-pointer border-border bg-card has-checked:border-brand-highlight/55 has-checked:bg-brand-highlight/6 has-checked:font-semibold has-checked:text-brand-link");

/**
 * Leads filters (L1–L2, D-59): outcome (Open by default), status, service, branch, agent (Team Leader / Super Admin),
 * city (Super Admin), "No activity" only, and the search pill of the survey filters (R9). A plain GET form.
 */
export function LeadFilters({
  values, services, branches, people, cities,
}: { values: LeadFilterValues; services: Option[]; branches: Option[]; people?: Option[]; cities?: Option[] }) {
  const form = useRef<HTMLFormElement>(null);
  const submit = () => requestAnimationFrame(() => form.current?.requestSubmit());
  const all = t("leads.filters.all");
  const changed = Object.values(values).some(Boolean);
  const pill = (id: keyof LeadFilterValues, label: string, options: Option[]) => (
    <PillSelect id={id} name={id} label={label} display={options.find((o) => o.id === values[id])?.name ?? all} blank=""
      defaultValue={values[id]} onChange={submit} pillClassName="max-w-full shrink">
      <option value="">{all}</option>
      {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
    </PillSelect>
  );
  return (
    <form ref={form} action="/leads" className="relative z-20 flex flex-wrap items-center gap-2">
      <PillSelect id="outcome" name="outcome" label={t("leads.filters.outcome")}
        display={values.outcome ? t(values.outcome === "all" ? "leads.filters.allOutcomes" : (`leads.outcomes.${values.outcome}` as "leads.outcomes.open")) : t("leads.outcomes.open")}
        blank="" defaultValue={values.outcome} onChange={submit}>
        <option value="">{t("leads.outcomes.open")}</option>
        <option value="converted">{t("leads.outcomes.converted")}</option>
        <option value="lost">{t("leads.outcomes.lost")}</option>
        <option value="all">{t("leads.filters.allOutcomes")}</option>
      </PillSelect>
      {pill("status", t("leads.filters.status"), LEAD_STATUSES.map((s) => ({ id: s, name: t(`leads.statuses.${s}`) })))}
      {pill("service", t("leads.filters.service"), services)}
      {pill("branch_id", t("leads.filters.branch"), branches)}
      {people ? pill("agent_id", t("leads.filters.agent"), people) : null}
      {cities ? pill("city_id", t("leads.filters.city"), cities) : null}
      <label className={TOGGLE}>
        <input type="checkbox" name="stale" value="1" defaultChecked={values.stale === "1"} onChange={submit} className="size-3.5 accent-primary" />
        {t("leads.filters.staleOnly")}
      </label>
      <div className={cn(PILL, "w-full pr-1 sm:w-72", values.q ? "border-brand-highlight/55 bg-brand-highlight/6" : "border-border bg-card")}>
        <label htmlFor="q" className="text-muted-foreground">{t("surveys.filter.search")}</label>
        <input id="q" name="q" defaultValue={values.q} maxLength={60} placeholder={t("leads.filters.searchHint")}
          className="h-full min-w-0 flex-1 bg-transparent text-base font-semibold text-foreground outline-none placeholder:font-normal placeholder:text-muted-foreground md:text-[13.5px]" />
        <button type="submit" aria-label={t("surveys.filter.searchButton")}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
          <Search aria-hidden="true" className="size-4 stroke-2" />
        </button>
      </div>
      <noscript>
        <Button type="submit" variant="outline" className="h-[34px]">{t("stock.show")}</Button>
      </noscript>
      {changed ? (
        <Link href="/leads" className="flex h-[34px] shrink-0 items-center rounded-lg px-2.5 text-[13.5px] font-semibold text-brand-link transition-colors hover:bg-muted">
          {t("sales.clearFilters")}
        </Link>
      ) : null}
    </form>
  );
}
