"use client";

import Link from "next/link";
import { useRef } from "react";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { t } from "@/lib/i18n";
import { SURVEY_PERIODS } from "@/lib/kobo-period";

export type FilterSelect = { name: string; label: string; value: string; options: { value: string; label: string }[] };

/**
 * Filters of the survey pages — a plain GET form, so every view can be bookmarked and exported as shown. Choosing a
 * value reloads the page; search applies with Enter or the button.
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
  return (
    <form ref={form} action={path} className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap">
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <div className="col-span-2 space-y-1.5 sm:w-40">
        <Label htmlFor="period">{t("surveys.filter.period")}</Label>
        <NativeSelect id="period" name="period" defaultValue={period} onChange={submit}>
          {SURVEY_PERIODS.map((p) => <option key={p} value={p}>{t(`surveys.periods.${p}`)}</option>)}
        </NativeSelect>
      </div>
      {grain !== undefined ? (
        <div className="space-y-1.5 sm:w-32">
          <Label htmlFor="grain">{t("surveys.filter.grain")}</Label>
          <NativeSelect id="grain" name="grain" defaultValue={grain} onChange={submit}>
            {(["day", "week", "month"] as const).map((g) => <option key={g} value={g}>{t(`surveys.grains.${g}`)}</option>)}
          </NativeSelect>
        </div>
      ) : null}
      {selects.map((s) => (
        <div key={s.name} className="space-y-1.5 sm:w-44">
          <Label htmlFor={s.name}>{s.label}</Label>
          <NativeSelect id={s.name} name={s.name} defaultValue={s.value} onChange={submit}>
            <option value="">{t("surveys.filter.all")}</option>
            {s.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </NativeSelect>
        </div>
      ))}
      {search !== undefined ? (
        <div className="col-span-2 space-y-1.5 sm:w-64">
          <Label htmlFor="q">{t("surveys.filter.search")}</Label>
          <div className="flex gap-2">
            <Input id="q" name="q" defaultValue={search} maxLength={100} placeholder={t("surveys.filter.searchHint")} className="h-11 md:h-9" />
            <Button type="submit" variant="outline" size="icon" className="size-11 shrink-0 md:size-9" aria-label={t("surveys.filter.searchButton")}>
              <Search aria-hidden="true" />
            </Button>
          </div>
        </div>
      ) : null}
      {toggles ? (
        <div className="col-span-2 flex flex-wrap gap-4 pb-2 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" name="test" value="1" defaultChecked={toggles.test} onChange={submit} className="size-4 accent-primary" />
            {t("surveys.filter.includeTest")}
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="deleted" value="1" defaultChecked={toggles.deleted} onChange={submit} className="size-4 accent-primary" />
            {t("surveys.filter.includeDeleted")}
          </label>
        </div>
      ) : null}
      {reset ? (
        <Button asChild variant="ghost" className="h-11 md:h-9">
          <Link href={path + (hidden.list ? `?list=${hidden.list}` : "")}>{t("surveys.filter.reset")}</Link>
        </Button>
      ) : null}
    </form>
  );
}
