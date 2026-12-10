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
 * Month pill offers "All months" first, which means every month of the chosen year (sent as "YYYY"). Give the
 * component key={value} so it resets when the page's value changes.
 */
export function MonthYearPills({
  value,
  current,
  monthLabel,
  allLabel,
  name = "month",
  onPick,
}: {
  value: string;
  current: string;
  monthLabel: string;
  allLabel?: string;
  name?: string;
  onPick: () => void;
}) {
  const s = useMonthYear(value);
  return (
    <>
      <input type="hidden" name={name} value={s.sent} />
      <PillSelect
        id="month"
        label={monthLabel}
        display={s.month === "all" ? (allLabel ?? "") : monthName(s.month)}
        blank={current.slice(5, 7)}
        value={s.month}
        onChange={(e) => {
          s.setMonth(e.target.value);
          onPick();
        }}
      >
        {allLabel ? <option value="all">{allLabel}</option> : null}
        {MONTH_NAMES.map((m) => (
          <option key={m.value} value={m.value}>{m.name}</option>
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
          <option key={y} value={y}>{y}</option>
        ))}
      </PillSelect>
    </>
  );
}

/**
 * The same Month and Year choice as labelled boxes, for pages not restyled yet (Payroll, Reports). With hideMonth
 * only the Year box shows and the hidden field sends January of that year (a report's "Year of" anchor). With max
 * ("YYYY-MM"), later months and years stay listed but cannot be picked (reports cannot cover a future period).
 */
export function MonthYearFields({
  value,
  current,
  monthLabel,
  yearLabel = t("picker.year"),
  hideMonth = false,
  name = "month",
  fieldClassName,
  max,
  onPick,
}: {
  value: string;
  current: string;
  monthLabel: string;
  yearLabel?: string;
  hideMonth?: boolean;
  name?: string;
  fieldClassName?: string;
  max?: string;
  onPick: () => void;
}) {
  const s = useMonthYear(value, max);
  return (
    <>
      <input type="hidden" name={name} value={hideMonth ? `${s.year}-01` : s.sent} />
      {hideMonth ? null : (
        <div className={cn("space-y-1.5", fieldClassName)}>
          <Label htmlFor={`${name}-month`}>{monthLabel}</Label>
          <NativeSelect
            id={`${name}-month`}
            value={s.month}
            onChange={(e) => {
              s.setMonth(e.target.value);
              onPick();
            }}
          >
            {MONTH_NAMES.map((m) => (
              <option key={m.value} value={m.value} disabled={Boolean(max && `${s.year}-${m.value}` > max)}>{m.name}</option>
            ))}
          </NativeSelect>
        </div>
      )}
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
