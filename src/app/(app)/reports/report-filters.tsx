"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { MonthYearPills } from "@/components/month-year-pills";
import { PILL, PillSelect } from "@/components/pill-select";
import { Button } from "@/components/ui/button";
import { t, type MessageKey } from "@/lib/i18n";
import { SURVEY_PROJECT_KEYS } from "@/lib/kobo";
import { groupChoices, REPORT_FILTERS, statusChoices, REPORT_PERIODS, type ReportFilters, type ReportKey } from "@/lib/reports";
import { cn } from "@/lib/utils";

type Option = { id: string; name: string; city_id?: string | null; product_id?: string };

const nameOf = (list: Option[], id: string | undefined, fallback: string) => list.find((o) => o.id === id)?.name ?? fallback;

/**
 * Report filters (FR-REP-01): a plain GET form, so a report view can be shared or bookmarked. Choices apply as soon as
 * they change; custom dates apply with the button. Lists hold only what the caller may report on. Redesign R8: shown
 * as the dashboard's filter pills, with the same names and values as before.
 */
export function ReportFilterBar({
  report,
  filters,
  current,
  today,
  options,
}: {
  report: ReportKey;
  filters: ReportFilters;
  current: string;
  today: string;
  options: { cities: Option[]; branches: Option[]; products: Option[]; plans: Option[]; people: Option[]; rules: Option[]; campaigns: Option[] };
}) {
  const form = useRef<HTMLFormElement>(null);
  const [period, setPeriod] = useState(filters.period);
  const [city, setCity] = useState(filters.city_id ?? "");
  const [product, setProduct] = useState(filters.product_id ?? "");
  const submit = () => requestAnimationFrame(() => form.current?.requestSubmit());
  const spec = REPORT_FILTERS[report];
  const has = (k: (typeof spec.dims)[number]) => spec.dims.includes(k);
  const branches = city ? options.branches.filter((b) => b.city_id === city) : options.branches;
  const plans = product ? options.plans.filter((p) => p.product_id === product) : options.plans;
  const people = city ? options.people.filter((p) => !p.city_id || p.city_id === city) : options.people;
  const all = t("reports.all");
  const status = statusChoices(report);
  const groups = groupChoices(report);
  const defaultGroup = groups.fallback;

  return (
    <form ref={form} className="relative z-20 flex flex-wrap items-center gap-2">
      <PillSelect
        id="period"
        name="period"
        label={t("reports.filters.period")}
        display={t(`reports.periods.${filters.period}`)}
        blank="month"
        value={period}
        onChange={(e) => {
          setPeriod(e.target.value as ReportFilters["period"]);
          if (e.target.value !== "custom") submit();
        }}
      >
        {REPORT_PERIODS.map((p) => (
          <option key={p} value={p}>{t(`reports.periods.${p}`)}</option>
        ))}
      </PillSelect>
      {period === "week" ? null : period === "custom" ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <label className={cn(PILL, "border-input bg-card px-2.5")}>
            <span className="text-muted-foreground">{t("reports.filters.from")}</span>
            <input name="from" type="date" required max={today} defaultValue={filters.from} className="bg-transparent font-semibold outline-none" />
          </label>
          <label className={cn(PILL, "border-input bg-card px-2.5")}>
            <span className="text-muted-foreground">{t("reports.filters.to")}</span>
            <input name="to" type="date" required max={today} defaultValue={filters.to ?? today} className="bg-transparent font-semibold outline-none" />
          </label>
          <Button type="submit" className="h-[34px] rounded-lg px-3.5 text-[13.5px] font-semibold">{t("reports.apply")}</Button>
        </div>
      ) : (
        // Month and Year (owner request, 10 Dec 2026). For Month / Year periods the Month pill offers All months:
        // choosing it shows the Year report, and choosing a month from there shows that month.
        <MonthYearPills
          key={`${filters.period}-${filters.at ?? current}`}
          name="at"
          value={period === "year" ? (filters.at ?? current).slice(0, 4) : (filters.at ?? current)}
          current={current}
          max={current}
          monthLabel={t(period === "year" ? "reports.anchor.month" : (`reports.anchor.${period}` as MessageKey))}
          allLabel={period === "month" || period === "year" ? t("picker.allMonths") : undefined}
          allAs="january"
          onPick={(picked) => {
            if (picked === "all") setPeriod("year");
            else if (picked && period === "year") setPeriod("month");
            submit();
          }}
        />
      )}
      {has("city_id") ? (
        <PillSelect
          id="city_id"
          name="city_id"
          label={t("reports.filters.city")}
          display={nameOf(options.cities, filters.city_id, all)}
          blank=""
          value={city}
          onChange={(e) => {
            setCity(e.target.value);
            submit();
          }}
        >
          <option value="">{all}</option>
          {options.cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </PillSelect>
      ) : null}
      {has("branch_id") ? (
        <PillSelect
          id="branch_id"
          name="branch_id"
          label={t("reports.filters.branch")}
          display={nameOf(branches, filters.branch_id, all)}
          blank=""
          defaultValue={filters.branch_id ?? ""}
          key={`b-${city}`}
          onChange={submit}
        >
          <option value="">{all}</option>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </PillSelect>
      ) : null}
      {has("product_id") ? (
        <PillSelect
          id="product_id"
          name="product_id"
          label={t("reports.filters.product")}
          display={nameOf(options.products, filters.product_id, all)}
          blank=""
          value={product}
          onChange={(e) => {
            setProduct(e.target.value);
            submit();
          }}
        >
          <option value="">{all}</option>
          {options.products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </PillSelect>
      ) : null}
      {has("plan_id") ? (
        <PillSelect
          id="plan_id"
          name="plan_id"
          label={t("reports.filters.plan")}
          display={nameOf(plans, filters.plan_id, all)}
          blank=""
          defaultValue={filters.plan_id ?? ""}
          key={`p-${product}`}
          onChange={submit}
        >
          <option value="">{all}</option>
          {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </PillSelect>
      ) : null}
      {has("agent_id") ? (
        <PillSelect
          id="agent_id"
          name="agent_id"
          label={t(report === "audit" ? "reports.filters.actor" : "reports.filters.agent")}
          display={nameOf(people, filters.agent_id, all)}
          blank=""
          defaultValue={filters.agent_id ?? ""}
          key={`a-${city}`}
          onChange={submit}
        >
          <option value="">{all}</option>
          {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </PillSelect>
      ) : null}
      {spec.service ? (
        <PillSelect
          id="service"
          name="service"
          label={t("reports.filters.service")}
          display={filters.service === "other" ? t("reports.leadReport.other") : nameOf(options.products, filters.service, all)}
          blank=""
          defaultValue={filters.service ?? ""}
          onChange={submit}
        >
          <option value="">{all}</option>
          {options.products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          <option value="other">{t("reports.leadReport.other")}</option>
        </PillSelect>
      ) : null}
      {spec.status ? (
        <PillSelect
          id="status"
          name="status"
          label={t(status.label)}
          display={filters.status ? t(`${status.labels}.${filters.status}` as MessageKey) : all}
          blank=""
          defaultValue={filters.status ?? ""}
          onChange={submit}
        >
          <option value="">{all}</option>
          {status.values.map((s) => <option key={s} value={s}>{t(`${status.labels}.${s}` as MessageKey)}</option>)}
        </PillSelect>
      ) : null}
      {spec.rule ? (
        <PillSelect
          id="rule"
          name="rule"
          label={t("reports.filters.rule")}
          display={nameOf(options.rules, filters.rule, all)}
          blank=""
          defaultValue={filters.rule ?? ""}
          onChange={submit}
        >
          <option value="">{all}</option>
          {options.rules.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </PillSelect>
      ) : null}
      {spec.campaign ? (
        <PillSelect
          id="campaign"
          name="campaign"
          label={t("reports.filters.campaign")}
          display={nameOf(options.campaigns, filters.campaign, t("reports.allCampaigns"))}
          blank=""
          defaultValue={filters.campaign ?? ""}
          onChange={submit}
          pillClassName="max-w-[18rem]"
        >
          <option value="">{t("reports.allCampaigns")}</option>
          {options.campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </PillSelect>
      ) : null}
      {spec.survey ? (
        <PillSelect
          id="survey"
          name="survey"
          label={t("reports.filters.survey")}
          display={filters.survey ? t(`surveys.projects.${filters.survey}` as MessageKey) : t("reports.allSurveys")}
          blank=""
          defaultValue={filters.survey ?? ""}
          onChange={submit}
        >
          <option value="">{t("reports.allSurveys")}</option>
          {SURVEY_PROJECT_KEYS.map((k) => <option key={k} value={k}>{t(`surveys.projects.${k}`)}</option>)}
        </PillSelect>
      ) : null}
      {spec.group ? (
        <PillSelect
          id="group"
          name="group"
          label={t("reports.filters.group")}
          display={t(`reports.groups.${filters.group ?? defaultGroup}` as MessageKey)}
          blank={defaultGroup}
          defaultValue={filters.group}
          onChange={submit}
        >
          {groups.values.map((g) => <option key={g} value={g}>{t(`reports.groups.${g}` as MessageKey)}</option>)}
        </PillSelect>
      ) : null}
      <noscript>
        <Button type="submit" variant="outline" className="h-[34px]">{t("reports.apply")}</Button>
      </noscript>
      <Link href={`/reports/${report}`} className="flex h-[34px] shrink-0 items-center rounded-lg px-2.5 text-[13.5px] font-semibold text-brand-link transition-colors hover:bg-muted">
        {t("reports.reset")}
      </Link>
    </form>
  );
}
