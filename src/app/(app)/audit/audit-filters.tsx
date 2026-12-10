"use client";

import Link from "next/link";
import { useRef } from "react";
import { PillSelect } from "@/components/pill-select";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";

/**
 * One filter as a dashboard-style pill (redesign R8): a plain GET form that reloads the same address as the old
 * filter links (?status= / ?rule=). "Clear filters" appears when the choice is not the default.
 */
export function AuditFilter({
  path,
  name,
  label,
  value,
  blank,
  options,
}: {
  path: string;
  name: string;
  label: string;
  value: string;
  blank: string;
  options: { value: string; label: string }[];
}) {
  const form = useRef<HTMLFormElement>(null);
  return (
    <form ref={form} action={path} className="relative z-20 flex flex-wrap items-center gap-2">
      <PillSelect
        key={value}
        id={name}
        name={name}
        label={label}
        display={options.find((o) => o.value === value)?.label ?? ""}
        blank={blank}
        defaultValue={value}
        onChange={() => requestAnimationFrame(() => form.current?.requestSubmit())}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </PillSelect>
      <noscript>
        <Button type="submit" variant="outline" className="h-[34px]">{t("stock.show")}</Button>
      </noscript>
      {value !== blank ? (
        <Link href={path} className="flex h-[34px] shrink-0 items-center rounded-lg px-2.5 text-[13.5px] font-semibold text-brand-link transition-colors hover:bg-muted">
          {t("audit.clearFilters")}
        </Link>
      ) : null}
    </form>
  );
}
