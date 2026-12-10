"use client";

import { useState } from "react";
import { PillSelect } from "@/components/pill-select";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { MONTH_NAMES, pickerYears } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const monthName = (mm: string) => MONTH_NAMES.find((m) => m.value === mm)?.name ?? mm;

/**
 * Month and year state behind both looks. The hidden field sends "YYYY-MM", or "YYYY" when All months is chosen.
 * With max ("YYYY-MM"), picking a year pulls the month back to max when the pair would be later.
 */
function useMonthYear(value: string, max?: string) {
  const whole = value.length === 4;
  const [month, setMonth] = useState(whole ? "all" : value.slice(5, 7));
  const [year, setYearState] = useState(value.slice(0, 4));
  const setYear = (y: string) => {
    setYearState(y);
    if (max && month !== "all" && `${y}-${month}` > max) setMonth(max.slice(5, 7));
  };
  return { month, setMonth, year, setYear, sent: month === "all" ? year : `${year}-${month}` };
}

/**
 * Month and Year as two separate filter pills (owner request, 10 Dec 2026; years 2026–2036). They still send one
 * value through a hidden field (default name "month"), so the page address keeps its shape. With allLabel the
 * Month pill offers "All months" first, which means every month of the chosen year (sent as "YYYY", or January of
 * the year when allAs is "january" — a report's Year anchor). onPick gets the new month part ("all", "01"…"12"), or
 * nothing when the year changed. With max ("YYYY-MM"), later months and years stay listed but cannot be picked.
 * Give the component key={value} so it resets when the page's value changes.
 */
export function MonthYearPills({
  value,
  current,
  monthLabel,
  allLabel,
  allAs = "year",
  name = "month",
  max,
  onPick,
}: {
  value: string;
  current: string;
  monthLabel: string;
  allLabel?: string;
  allAs?: "year" | "january";
  name?: string;
  max?: string;
  onPick: (month?: string) => void;
}) {
  const s = useMonthYear(value, max);
  const sent = s.month === "all" && allAs === "january" ? `${s.year}-01` : s.sent;
  return (
    <>
      <input type="hidden" name={name} value={sent} />
      <PillSelect
        id="month"
        label={monthLabel}
        display={s.month === "all" ? (allLabel ?? "") : monthName(s.month)}
        blank={current.slice(5, 7)}
        value={s.month}
        onChange={(e) => {
          s.setMonth(e.target.value);
          onPick(e.target.value);
        }}
      >
        {allLabel ? <option value="all">{allLabel}</option> : null}
        {MONTH_NAMES.map((m) => (
          <option key={m.value} value={m.value} disabled={Boolean(max && `${s.year}-${m.value}` > max)}>{m.name}</option>
        ))}
      </PillSelect>
      <PillSelect
        id="year"
        label={t("picker.year")}
        display={s.year}
        blank={current.slice(0, 4)}
        value={s.year}
        onChange={(e) => {
          s.setYear(e.target.value);
          onPick();
        }}
      >
        {pickerYears(current).map((y) => (
          <option key={y} value={y} disabled={Boolean(max && y > max.slice(0, 4))}>{y}</option>
        ))}
      </PillSelect>
    </>
  );
}

/**
 * The same Month and Year choice as labelled boxes, for pages not restyled yet (Payroll, Reports, Leave). With
 * allLabel the Month box offers "All months" first: the hidden field then sends "YYYY", or January of the year when
 * allAs is "january" (a report's Year anchor). onPick gets the new month part ("all", "01"…"12"), or nothing when
 * the year changed. With max ("YYYY-MM"), later months and years stay listed but cannot be picked.
 */
export function MonthYearFields({
  value,
  current,
  monthLabel,
  yearLabel = t("picker.year"),
  allLabel,
  allAs = "year",
  name = "month",
  fieldClassName,
  max,
  onPick,
}: {
  value: string;
  current: string;
  monthLabel: string;
  yearLabel?: string;
  allLabel?: string;
  allAs?: "year" | "january";
  name?: string;
  fieldClassName?: string;
  max?: string;
  onPick: (month?: string) => void;
}) {
  const s = useMonthYear(value, max);
  const sent = s.month === "all" && allAs === "january" ? `${s.year}-01` : s.sent;
  return (
    <>
      <input type="hidden" name={name} value={sent} />
      <div className={cn("space-y-1.5", fieldClassName)}>
        <Label htmlFor={`${name}-month`}>{monthLabel}</Label>
        <NativeSelect
          id={`${name}-month`}
          value={s.month}
          onChange={(e) => {
            s.setMonth(e.target.value);
            onPick(e.target.value);
          }}
        >
          {allLabel ? <option value="all">{allLabel}</option> : null}
          {MONTH_NAMES.map((m) => (
            <option key={m.value} value={m.value} disabled={Boolean(max && `${s.year}-${m.value}` > max)}>{m.name}</option>
          ))}
        </NativeSelect>
      </div>
      <div className={cn("space-y-1.5", fieldClassName)}>
        <Label htmlFor={`${name}-year`}>{yearLabel}</Label>
        <NativeSelect
          id={`${name}-year`}
          value={s.year}
          onChange={(e) => {
            s.setYear(e.target.value);
            onPick();
          }}
        >
          {pickerYears(current).map((y) => (
            <option key={y} value={y} disabled={Boolean(max && y > max.slice(0, 4))}>{y}</option>
          ))}
        </NativeSelect>
      </div>
    </>
  );
}

/** Years for a form box: the picker's years plus the value's own year if it is outside them, oldest first. */
function formYears(current: string, value: string): string[] {
  const years = pickerYears(current);
  const own = value.slice(0, 4);
  return years.includes(own) ? years : [...years, own].sort();
}

/**
 * One month inside a form ("YYYY-MM"), as a Month box and a Year box side by side (owner request, 10 Dec 2026;
 * years 2026–2036). A form always needs one month, so there is no All months here.
 */
export function MonthYearSelect({
  id,
  label,
  value,
  current,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  current: string;
  onChange: (value: string) => void;
}) {
  const [year, month] = [value.slice(0, 4), value.slice(5, 7)];
  return (
    <div className="space-y-1.5">
      <Label htmlFor={`${id}-month`}>{label}</Label>
      <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-2">
        <NativeSelect id={`${id}-month`} value={month} onChange={(e) => onChange(`${year}-${e.target.value}`)}>
          {MONTH_NAMES.map((m) => (
            <option key={m.value} value={m.value}>{m.name}</option>
          ))}
        </NativeSelect>
        <NativeSelect id={`${id}-year`} value={year} aria-label={`${label} — ${t("picker.year")}`} onChange={(e) => onChange(`${e.target.value}-${month}`)}>
          {formYears(current, value).map((y) => (
            <option key={y} value={y}>{y}</option>
          ))}
        </NativeSelect>
      </div>
    </div>
  );
}
