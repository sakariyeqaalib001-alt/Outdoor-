"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PERIODS, PERIOD_LABEL, type Filters } from "@/lib/dashboard";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type Option = { id: string; name: string; city_id?: string | null };

const PILL =
  "relative flex h-[34px] shrink-0 items-center gap-1.5 rounded-lg border pr-2.5 pl-3 text-[13.5px] whitespace-nowrap transition-colors hover:border-input focus-within:border-brand-highlight focus-within:ring-3 focus-within:ring-brand-highlight/18";

/**
 * One filter as a compact "Label  Value ⌄" button. The real <select> sits invisibly on top, so it keeps the
 * same name, value and change handling as before (and the phone's own picker opens). On computers its list is
 * styled like the app's menus through `.pill-select` in globals.css.
 */
function PillSelect({
  id,
  label,
  display,
  blank,
  onChange,
  children,
  ...props
}: React.ComponentProps<"select"> & { id: string; label: string; display: string; blank: string }) {
  const [text, setText] = useState(display);
  const [changed, setChanged] = useState(String(props.value ?? props.defaultValue ?? "") !== blank);
  return (
    <div className={cn(PILL, changed ? "border-brand-highlight/55 bg-brand-highlight/6" : "border-border bg-card")}>
      <label htmlFor={id} className="text-muted-foreground">{label}</label>
      <span aria-hidden="true" className={cn("font-semibold", changed ? "text-brand-link" : "text-foreground")}>{text}</span>
      <ChevronDown aria-hidden="true" className="size-3.5 stroke-2 text-muted-foreground" />
      <select
        id={id}
        {...props}
        onChange={(e) => {
          setText(e.target.selectedOptions[0]?.text ?? "");
          setChanged(e.target.value !== blank);
          onChange?.(e);
        }}
        className="pill-select absolute inset-0 size-full cursor-pointer appearance-none text-base opacity-0"
      >
        {children}
      </select>
    </div>
  );
}

const nameOf = (list: Option[], id: string | null | undefined, fallback: string) => list.find((o) => o.id === id)?.name ?? fallback;

/**
 * Period and filter selector — a plain GET form, so every view can be shared or bookmarked. Choosing a value
 * reloads the view; a custom range is applied with the button. Lists only hold what the user may see.
 */
export function FilterBar({
  path,
  filters,
  cities,
  branches,
  products,
  agents,
  showAgents,
  today,
}: {
  path: string;
  filters: Filters;
  cities: Option[];
  branches: Option[];
  products: Option[];
  agents: Option[];
  showAgents: boolean;
  today: string;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [period, setPeriod] = useState(filters.period);
  const [city, setCity] = useState(filters.city_id ?? "");
  const submit = () => form.current?.requestSubmit();
  const cityBranches = city ? branches.filter((b) => b.city_id === city) : branches;
  const cityAgents = city ? agents.filter((a) => a.city_id === city) : agents;
  const changed = filters.period !== "month" || Boolean(filters.city_id || filters.branch_id || filters.product_id || filters.agent_id);

  return (
    <form ref={form} action={path} className="relative z-20 flex flex-wrap items-center gap-2">
      <PillSelect
        id="period"
        name="period"
        label={t("dashboard.filter.period")}
        display={t(PERIOD_LABEL[filters.period])}
        blank="month"
        value={period}
        onChange={(e) => {
          setPeriod(e.target.value as Filters["period"]);
          if (e.target.value !== "custom") requestAnimationFrame(submit);
        }}
      >
        {PERIODS.map((p) => (
          <option key={p} value={p}>{t(PERIOD_LABEL[p])}</option>
        ))}
      </PillSelect>
      {period === "custom" ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <label className={cn(PILL, "border-input bg-card px-2.5")}>
            <span className="text-muted-foreground">{t("dashboard.filter.from")}</span>
            <input name="from" type="date" required max={today} defaultValue={filters.from} className="bg-transparent font-semibold outline-none" />
          </label>
          <label className={cn(PILL, "border-input bg-card px-2.5")}>
            <span className="text-muted-foreground">{t("dashboard.filter.to")}</span>
            <input name="to" type="date" required max={today} defaultValue={filters.to ?? today} className="bg-transparent font-semibold outline-none" />
          </label>
          <Button type="submit" className="h-[34px] rounded-lg px-3.5 text-[13.5px] font-semibold">{t("dashboard.filter.apply")}</Button>
        </div>
      ) : null}
      <PillSelect
        id="city_id"
        name="city_id"
        label={t("dashboard.filter.city")}
        display={nameOf(cities, filters.city_id, t("dashboard.filter.allCities"))}
        blank=""
        value={city}
        onChange={(e) => {
          setCity(e.target.value);
          requestAnimationFrame(submit);
        }}
      >
        <option value="">{t("dashboard.filter.allCities")}</option>
        {cities.map((c) => (
          <option key={c.id} value={c.id}>{c.name}</option>
        ))}
      </PillSelect>
      <PillSelect
        id="branch_id"
        name="branch_id"
        label={t("dashboard.filter.branch")}
        display={nameOf(cityBranches, filters.branch_id, t("dashboard.filter.allBranches"))}
        blank=""
        defaultValue={filters.branch_id ?? ""}
        key={`b-${city}`}
        onChange={submit}
      >
        <option value="">{t("dashboard.filter.allBranches")}</option>
        {cityBranches.map((b) => (
          <option key={b.id} value={b.id}>{b.name}</option>
        ))}
      </PillSelect>
      <PillSelect
        id="product_id"
        name="product_id"
        label={t("dashboard.filter.product")}
        display={nameOf(products, filters.product_id, t("dashboard.filter.allProducts"))}
        blank=""
        defaultValue={filters.product_id ?? ""}
        onChange={submit}
      >
        <option value="">{t("dashboard.filter.allProducts")}</option>
        {products.map((p) => (
          <option key={p.id} value={p.id}>{p.name}</option>
        ))}
      </PillSelect>
      {showAgents ? (
        <PillSelect
          id="agent_id"
          name="agent_id"
          label={t("dashboard.filter.agent")}
          display={nameOf(cityAgents, filters.agent_id, t("dashboard.filter.allAgents"))}
          blank=""
          defaultValue={filters.agent_id ?? ""}
          key={`a-${city}`}
          onChange={submit}
        >
          <option value="">{t("dashboard.filter.allAgents")}</option>
          {cityAgents.map((a) => (
            <option key={a.id} value={a.id}>{a.name}</option>
          ))}
        </PillSelect>
      ) : null}
      <noscript>
        <Button type="submit" variant="outline">{t("dashboard.filter.apply")}</Button>
      </noscript>
      {changed ? (
        <Link href={path} className="flex h-[34px] shrink-0 items-center rounded-lg px-2.5 text-[13.5px] font-semibold text-brand-link transition-colors hover:bg-muted">
          {t("dashboard.filter.reset")}
        </Link>
      ) : null}
    </form>
  );
}
