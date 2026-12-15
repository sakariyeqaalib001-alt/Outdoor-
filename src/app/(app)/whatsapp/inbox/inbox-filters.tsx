"use client";

import Link from "next/link";
import { useRef } from "react";
import { Search } from "lucide-react";
import { PILL, PillSelect } from "@/components/pill-select";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { CONVERSATION_STATUSES } from "@/lib/whatsapp-inbox";

/** Status pill and the name / number search (R9). A plain GET form keeping the tab. */
export function InboxFilters({ tab, status, q }: { tab: string; status: string; q: string }) {
  const form = useRef<HTMLFormElement>(null);
  const submit = () => requestAnimationFrame(() => form.current?.requestSubmit());
  return (
    <form ref={form} action="/whatsapp/inbox" className="relative z-20 flex flex-wrap items-center gap-2">
      <input type="hidden" name="tab" value={tab} />
      <PillSelect id="status" name="status" label={t("whatsapp.inbox.filters.status")}
        display={status ? t(`whatsapp.inbox.statuses.${status as "new"}`) : t("whatsapp.inbox.filters.allStatuses")} blank="" defaultValue={status} onChange={submit}>
        <option value="">{t("whatsapp.inbox.filters.allStatuses")}</option>
        {CONVERSATION_STATUSES.map((s) => <option key={s} value={s}>{t(`whatsapp.inbox.statuses.${s}`)}</option>)}
      </PillSelect>
      <div className={cn(PILL, "w-full pr-1", q ? "border-brand-highlight/55 bg-brand-highlight/6" : "border-border bg-card")}>
        <label htmlFor="q" className="text-muted-foreground">{t("surveys.filter.search")}</label>
        <input id="q" name="q" defaultValue={q} maxLength={60} placeholder={t("whatsapp.inbox.filters.search")}
          className="h-full min-w-0 flex-1 bg-transparent text-base font-semibold text-foreground outline-none placeholder:font-normal placeholder:text-muted-foreground md:text-[13.5px]" />
        <button type="submit" aria-label={t("surveys.filter.searchButton")}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
          <Search aria-hidden="true" className="size-4 stroke-2" />
        </button>
      </div>
      {status || q ? (
        <Link href={`/whatsapp/inbox?tab=${tab}`} className="flex h-[34px] shrink-0 items-center rounded-lg px-2.5 text-[13.5px] font-semibold text-brand-link transition-colors hover:bg-muted">
          {t("sales.clearFilters")}
        </Link>
      ) : null}
    </form>
  );
}
