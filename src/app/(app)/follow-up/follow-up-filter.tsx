"use client";

import { useRef } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { formatMonthLabel } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";

/** Follow-up month (or All months) and Show — a plain GET form that applies as soon as a choice changes (D-44). */
export function FollowUpFilter({ months, month, shows, show }: { months: string[]; month: string; shows: readonly string[]; show: string }) {
  const form = useRef<HTMLFormElement>(null);
  const submit = () => requestAnimationFrame(() => form.current?.requestSubmit());
  return (
    <form ref={form} className="flex flex-wrap items-end gap-3">
      <div className="w-full space-y-1.5 sm:w-48">
        <Label htmlFor="month">{t("followUp.dueMonth")}</Label>
        <NativeSelect id="month" name="month" defaultValue={month} onChange={submit}>
          <option value="all">{t("followUp.allMonths")}</option>
          {months.map((mo) => (
            <option key={mo} value={mo}>{formatMonthLabel(mo)}</option>
          ))}
        </NativeSelect>
      </div>
      <div className="w-full space-y-1.5 sm:w-44">
        <Label htmlFor="show">{t("followUp.show")}</Label>
        <NativeSelect id="show" name="show" defaultValue={show} onChange={submit}>
          {shows.map((s) => (
            <option key={s} value={s}>{t(`followUp.shows.${s}` as MessageKey)}</option>
          ))}
        </NativeSelect>
      </div>
      <noscript>
        <Button type="submit" variant="outline" className="h-11 md:h-9">{t("stock.show")}</Button>
      </noscript>
    </form>
  );
}
