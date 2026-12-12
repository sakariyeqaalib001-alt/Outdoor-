"use client";

import Link from "next/link";
import { useRef } from "react";
import { Search } from "lucide-react";
import { MonthYearPills } from "@/components/month-year-pills";
import { PILL, PillSelect } from "@/components/pill-select";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * Redemptions filters (V5): month / year, a branch for Super Admin, and a search on code, customer or phone digits.
 * A plain GET form, so the view can be shared; pills apply at once, the search with Enter.
 */
export function RedemptionFilters({
  current, month, branches, branch, q,
}: { current: string; month: string; branches?: { id: string; name: string }[]; branch: string; q: string }) {
  const form = useRef<HTMLFormElement>(null);
  const submit = () => requestAnimationFrame(() => form.current?.requestSubmit());
  const changed = month !== current || Boolean(branch) || Boolean(q);
  return (
    <form ref={form} action="/vouchers/redemptions" className="relative z-20 flex flex-wrap items-center gap-2">
      <MonthYearPills key={month} value={month} current={current} monthLabel={t("sales.month")} allLabel={t("picker.allMonths")} onPick={submit} />
      {branches ? (
        <PillSelect
          id="branch"
          name="branch"
          label={t("vouchers.verify.branch")}
          display={branches.find((b) => b.id === branch)?.name ?? t("vouchers.board.allBranches")}
          blank=""
          defaultValue={branch}
          onChange={submit}
        >
          <option value="">{t("vouchers.board.allBranches")}</option>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </PillSelect>
      ) : null}
      {/* The search pill of the survey filters (redesign R9). */}
      <div className={cn(PILL, "w-full pr-1 sm:w-72", q ? "border-brand-highlight/55 bg-brand-highlight/6" : "border-border bg-card")}>
        <label htmlFor="q" className="text-muted-foreground">{t("surveys.filter.search")}</label>
        <input id="q" name="q" defaultValue={q} maxLength={60} placeholder={t("vouchers.board.search")}
          className="h-full min-w-0 flex-1 bg-transparent text-base font-semibold text-foreground outline-none placeholder:font-normal placeholder:text-muted-foreground md:text-[13.5px]" />
        <button type="submit" aria-label={t("surveys.filter.searchButton")}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
          <Search aria-hidden="true" className="size-4 stroke-2" />
        </button>
      </div>
      <noscript>
        <Button type="submit" variant="outline" className="h-[34px]">{t("stock.show")}</Button>
      </noscript>
      {changed ? (
        <Link href="/vouchers/redemptions" className="flex h-[34px] shrink-0 items-center rounded-lg px-2.5 text-[13.5px] font-semibold text-brand-link transition-colors hover:bg-muted">
          {t("sales.clearFilters")}
        </Link>
      ) : null}
    </form>
  );
}
