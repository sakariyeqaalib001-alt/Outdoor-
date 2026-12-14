import { t, type MessageKey } from "@/lib/i18n";
import type { AudienceFilters, AudienceGroup } from "@/lib/whatsapp-audiences";
import type { AudienceOptions } from "@/server/whatsapp/audiences";

/** A saved audience's filters in a few words, e.g. "Hargeisa · FTTA · 30+ days". */
export function audienceSummary(group: AudienceGroup, f: AudienceFilters, o: AudienceOptions): string {
  const name = (list: { id: string; name: string }[], id?: string) => (id ? list.find((x) => x.id === id)?.name ?? null : null);
  const parts: (string | null | undefined)[] = [];
  if (group === "survey") parts.push(o.surveys.find((s) => s.key === f.project)?.name, f.crm ? t(`whatsapp.audiences.crm.${f.crm}` as MessageKey) : null);
  parts.push(name(o.cities, f.city_id), name(o.branches, f.branch_id), name(o.districts, f.district_id), name(o.products, f.product_id));
  if (group === "lead") parts.push(f.service === "other" ? t("leads.service.other") : name(o.products, f.service), f.status ? t(`leads.statuses.${f.status as "hot"}`) : null, name(o.agents, f.agent_id));
  if (group === "voucher") parts.push(name(o.campaigns, f.campaign_id), name(o.agents, f.agent_id), f.expires_within ? t("whatsapp.audiences.summary.within", { n: f.expires_within }) : null);
  if (group === "expired") {
    if (f.reason) parts.push(t(`whatsapp.audiences.reasons.${f.reason as "follow_up"}`));
    if (f.days_min) parts.push(t("whatsapp.audiences.summary.daysMin", { n: f.days_min }));
    if (f.days_max) parts.push(t("whatsapp.audiences.summary.daysMax", { n: f.days_max }));
  }
  if (f.include_lost) parts.push(t("whatsapp.audiences.summary.withLost"));
  if (f.overdue_only) parts.push(t("whatsapp.audiences.summary.overdue"));
  const text = parts.filter(Boolean).join(" · ");
  return text || t("whatsapp.audiences.summary.everyone");
}
