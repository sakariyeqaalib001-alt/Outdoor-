"use client";

import Link from "next/link";
import { useRef } from "react";
import { PillSelect } from "@/components/pill-select";
import { t } from "@/lib/i18n";
import { AUDIENCE_GROUPS } from "@/lib/whatsapp-audiences";
import { CAMPAIGN_STATUSES } from "@/lib/whatsapp-campaigns";

/** Status and group pills (R9). A plain GET form, so the view can be shared. */
export function CampaignFilters({ status, audience }: { status: string; audience: string }) {
  const form = useRef<HTMLFormElement>(null);
  const submit = () => requestAnimationFrame(() => form.current?.requestSubmit());
  return (
    <form ref={form} action="/whatsapp/campaigns" className="relative z-20 flex flex-wrap items-center gap-2">
      <PillSelect id="status" name="status" label={t("whatsapp.campaigns.filters.status")}
        display={status ? t(`whatsapp.campaigns.statuses.${status as "draft"}`) : t("whatsapp.campaigns.filters.allStatuses")} blank="" defaultValue={status} onChange={submit}>
        <option value="">{t("whatsapp.campaigns.filters.allStatuses")}</option>
        {CAMPAIGN_STATUSES.map((s) => <option key={s} value={s}>{t(`whatsapp.campaigns.statuses.${s}`)}</option>)}
      </PillSelect>
      <PillSelect id="audience" name="audience" label={t("whatsapp.campaigns.filters.group")}
        display={audience ? t(`whatsapp.templates.audiences.${audience as "expired"}`) : t("whatsapp.templates.allGroups")} blank="" defaultValue={audience} onChange={submit}>
        <option value="">{t("whatsapp.templates.allGroups")}</option>
        {AUDIENCE_GROUPS.map((a) => <option key={a} value={a}>{t(`whatsapp.templates.audiences.${a}`)}</option>)}
      </PillSelect>
      {status || audience ? (
        <Link href="/whatsapp/campaigns" className="flex h-[34px] shrink-0 items-center rounded-lg px-2.5 text-[13.5px] font-semibold text-brand-link transition-colors hover:bg-muted">
          {t("sales.clearFilters")}
        </Link>
      ) : null}
    </form>
  );
}
