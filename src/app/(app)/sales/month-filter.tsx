"use client";

import Link from "next/link";
import { useRef } from "react";
import { PillSelect } from "@/components/pill-select";
import { Button } from "@/components/ui/button";
import { formatMonthLabel } from "@/lib/dates";
import { t } from "@/lib/i18n";
import type { Option } from "@/server/sales/queries";

/**
 * Month (and, for Team Leaders / Super Admin, agent) selector — a plain GET form, so the URL can be shared.
 * Shown as the dashboard's filter pills (redesign R4): choosing a value reloads the page with the same
 * `month` / `agent` address as the old Show button (kept for browsers without JavaScript).
 */
export function MonthFilter({ path, months, month, sellers, agent }: { path: string; months: string[]; month: string; sellers?: Option[]; agent?: string }) {
  const form = useRef<HTMLFormElement>(null);
  const submit = () => requestAnimationFrame(() => form.current?.requestSubmit());
  const current = months[0];
  const changed = month !== current || Boolean(agent);
  return (
    <form ref={form} action={path} className="relative z-20 flex flex-wrap items-center gap-2">
      <PillSelect id="month" name="month" label={t("sales.month")} display={formatMonthLabel(month)} blank={current} defaultValue={month} onChange={submit}>
        {months.map((m) => (
          <option key={m} value={m}>{formatMonthLabel(m)}</option>
        ))}
      </PillSelect>
      {sellers ? (
        <PillSelect
          id="agent"
          name="agent"
          label={t("sales.agent")}
          display={sellers.find((s) => s.id === agent)?.name ?? t("sales.allAgents")}
          blank=""
          defaultValue={agent ?? ""}
          onChange={submit}
        >
          <option value="">{t("sales.allAgents")}</option>
          {sellers.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </PillSelect>
      ) : null}
      <noscript>
        <Button type="submit" variant="outline" className="h-[34px]">{t("stock.show")}</Button>
      </noscript>
      {changed ? (
        <Link href={path} className="flex h-[34px] shrink-0 items-center rounded-lg px-2.5 text-[13.5px] font-semibold text-brand-link transition-colors hover:bg-muted">
          {t("sales.clearFilters")}
        </Link>
      ) : null}
    </form>
  );
}
