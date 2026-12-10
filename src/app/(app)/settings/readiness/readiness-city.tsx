"use client";

import { useRef } from "react";
import { PillSelect } from "@/components/pill-select";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";

/**
 * The city to check — a filter pill (redesign R11). A plain GET form with the same `?city=` address as the old Check
 * button, which stays for browsers without JavaScript. `pilot` is the city the page opens on.
 */
export function ReadinessCity({ cities, value, pilot }: { cities: { id: string; name: string }[]; value: string; pilot: string }) {
  const form = useRef<HTMLFormElement>(null);
  return (
    <form ref={form} className="relative z-20 flex flex-wrap items-center gap-2">
      <PillSelect
        key={value}
        id="city"
        name="city"
        label={t("readiness.city")}
        display={cities.find((c) => c.id === value)?.name ?? ""}
        blank={pilot}
        defaultValue={value}
        onChange={() => requestAnimationFrame(() => form.current?.requestSubmit())}
      >
        {cities.map((c) => (
          <option key={c.id} value={c.id}>{c.name}</option>
        ))}
      </PillSelect>
      <noscript>
        <Button type="submit" variant="outline" className="h-[34px]">{t("readiness.check")}</Button>
      </noscript>
    </form>
  );
}
