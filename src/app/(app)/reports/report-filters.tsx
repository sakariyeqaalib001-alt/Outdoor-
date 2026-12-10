"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { MonthYearFields } from "@/components/month-year-pills";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { t, type MessageKey } from "@/lib/i18n";
import { REPORT_FILTERS, statusChoices, REPORT_PERIODS, SALES_GROUPS, type ReportFilters, type ReportKey } from "@/lib/reports";

type Option = { id: string; name: string; city_id?: string | null; product_id?: string };

/**
 * Report filters (FR-REP-01): a plain GET form, so a report view can be shared or bookmarked. Choices apply as soon as
 * they change; custom dates apply with the button. Lists hold only what the caller may report on.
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
  options: { cities: Option[]; branches: Option[]; products: Option[]; plans: Option[]; people: Option[]; rules: Option[] };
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

  return (
    <form ref={form} className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap">
      <div className="space-y-1.5 sm:w-40">
        <Label htmlFor="period">{t("reports.filters.period")}</Label>
        <NativeSelect
          id="period"
          name="period"
          value={period}
          onChange={(e) => {
            setPeriod(e.target.value as ReportFilters["period"]);
            if (e.target.value !== "custom") submit();
          }}
        >
          {REPORT_PERIODS.map((p) => (
            <option key={p} value={p}>{t(`reports.periods.${p}`)}</option>
          ))}
        </NativeSelect>
      </div>
      {period === "week" ? null : period === "custom" ? (
        <>
          <div className="space-y-1.5 sm:w-40">
            <Label htmlFor="from">{t("reports.filters.from")}</Label>
            <Input id="from" name="from" type="date" required max={today} defaultValue={filters.from} className="h-11 md:h-9" />
          </div>
          <div className="space-y-1.5 sm:w-40">
            <Label htmlFor="to">{t("reports.filters.to")}</Label>
            <Input id="to" name="to" type="date" required max={today} defaultValue={filters.to ?? today} className="h-11 md:h-9" />
          </div>
          <Button type="submit" variant="outline" className="h-11 md:h-9">{t("reports.apply")}</Button>
        </>
      ) : (
        // Month and Year boxes (owner request, 10 Dec 2026). For Month / Year periods the Month box offers All months:
        // choosing it shows the Year report, and choosing a month from there shows that month.
        <MonthYearFields
          key={`${filters.period}-${filters.at ?? current}`}
          name="at"
          value={period === "year" ? (filters.at ?? current).slice(0, 4) : (filters.at ?? current)}
          current={current}
          max={current}
          monthLabel={t(period === "year" ? "reports.anchor.month" : (`reports.anchor.${period}` as MessageKey))}
          allLabel={period === "month" || period === "year" ? t("picker.allMonths") : undefined}
          allAs="january"
          fieldClassName="sm:w-40"
          onPick={(picked) => {
            if (picked === "all") setPeriod("year");
            else if (picked && period === "year") setPeriod("month");
            submit();
          }}
        />
      )}
      {has("city_id") ? (
        <div className="space-y-1.5 sm:w-40">
          <Label htmlFor="city_id">{t("reports.filters.city")}</Label>
          <NativeSelect id="city_id" name="city_id" value={city} onChange={(e) => { setCity(e.target.value); submit(); }}>
            <option value="">{t("reports.all")}</option>
            {options.cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </NativeSelect>
        </div>
      ) : null}
      {has("branch_id") ? (
        <div className="space-y-1.5 sm:w-44">
          <Label htmlFor="branch_id">{t("reports.filters.branch")}</Label>
          <NativeSelect id="branch_id" name="branch_id" defaultValue={filters.branch_id ?? ""} key={`b-${city}`} onChange={submit}>
            <option value="">{t("reports.all")}</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </NativeSelect>
        </div>
      ) : null}
      {has("product_id") ? (
        <div className="space-y-1.5 sm:w-36">
          <Label htmlFor="product_id">{t("reports.filters.product")}</Label>
          <NativeSelect id="product_id" name="product_id" value={product} onChange={(e) => { setProduct(e.target.value); submit(); }}>
            <option value="">{t("reports.all")}</option>
            {options.products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </NativeSelect>
        </div>
      ) : null}
      {has("plan_id") ? (
        <div className="space-y-1.5 sm:w-48">
          <Label htmlFor="plan_id">{t("reports.filters.plan")}</Label>
          <NativeSelect id="plan_id" name="plan_id" defaultValue={filters.plan_id ?? ""} key={`p-${product}`} onChange={submit}>
            <option value="">{t("reports.all")}</option>
            {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </NativeSelect>
        </div>
      ) : null}
      {has("agent_id") ? (
        <div className="space-y-1.5 sm:w-48">
          <Label htmlFor="agent_id">{t(report === "audit" ? "reports.filters.actor" : "reports.filters.agent")}</Label>
          <NativeSelect id="agent_id" name="agent_id" defaultValue={filters.agent_id ?? ""} key={`a-${city}`} onChange={submit}>
            <option value="">{t("reports.all")}</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </NativeSelect>
        </div>
      ) : null}
      {spec.status ? (
        <div className="space-y-1.5 sm:w-36">
          <Label htmlFor="status">{t("reports.filters.status")}</Label>
          <NativeSelect id="status" name="status" defaultValue={filters.status ?? ""} onChange={submit}>
            <option value="">{t("reports.all")}</option>
            {statusChoices(report).values.map((s) => <option key={s} value={s}>{t(`${statusChoices(report).labels}.${s}` as MessageKey)}</option>)}
          </NativeSelect>
        </div>
      ) : null}
      {spec.rule ? (
        <div className="space-y-1.5 sm:w-52">
          <Label htmlFor="rule">{t("reports.filters.rule")}</Label>
          <NativeSelect id="rule" name="rule" defaultValue={filters.rule ?? ""} onChange={submit}>
            <option value="">{t("reports.all")}</option>
            {options.rules.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </NativeSelect>
        </div>
      ) : null}
      {spec.group ? (
        <div className="space-y-1.5 sm:w-40">
          <Label htmlFor="group">{t("reports.filters.group")}</Label>
          <NativeSelect id="group" name="group" defaultValue={filters.group} onChange={submit}>
            {SALES_GROUPS.map((g) => <option key={g} value={g}>{t(`reports.groups.${g}`)}</option>)}
          </NativeSelect>
        </div>
      ) : null}
      <noscript>
        <Button type="submit" variant="outline">{t("reports.apply")}</Button>
      </noscript>
      <Button asChild variant="ghost" className="h-11 md:h-9">
        <Link href={`/reports/${report}`}>{t("reports.reset")}</Link>
      </Button>
    </form>
  );
}
