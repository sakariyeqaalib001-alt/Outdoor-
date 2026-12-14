"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Magnet } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { InfoStrip } from "@/components/info-strip";
import { CARD, PAD, Panel } from "@/components/panel";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { palette } from "@/lib/brand";
import { formatDateOnly } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { CUSTOMER_KINDS, followUpLimit, LEAD_STATUS_BADGE, LEAD_STATUSES, type LeadStatus } from "@/lib/leads";
import { cn } from "@/lib/utils";
import { createLead, updateLead, type LeadInput } from "@/server/leads/actions";
import type { LeadDetail, LeadFormData } from "@/server/leads/queries";
import { WhatsAppConsentBox } from "@/components/whatsapp-consent";

/** An option card (New Sale customer type, R5). */
const CARD_OPTION =
  "flex cursor-pointer items-start gap-2.5 rounded-[10px] border border-border bg-card p-3 text-sm transition-colors hover:border-input has-checked:border-brand-highlight/55 has-checked:bg-brand-highlight/6 has-focus-visible:ring-3 has-focus-visible:ring-ring/50";
/** A compact choice box (service). */
const CHOICE =
  "flex h-11 cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-border bg-card px-3 text-sm font-semibold transition-colors hover:border-input has-checked:border-brand-highlight/55 has-checked:bg-brand-highlight/6 has-checked:text-brand-link has-focus-visible:ring-3 has-focus-visible:ring-ring/50 md:h-10";

type Values = Omit<LeadInput, "client_request_id">;
type Draft = { requestId: string; values: Values };

const draftKey = (userId: string) => `sogasho.outdoor.leadDraft.v1.${userId}`;
const localPhone = (e164: string) => (e164.startsWith("+252") ? `0${e164.slice(4)}` : e164);

function blank(): Values {
  return {
    customer_kind: "individual", full_name: "", business_name: "", phone: "", service: "", service_other: "", branch_id: "", district_id: "",
    area: "", status: "hot", next_follow_up: "", notes: "", whatsapp_consent: false,
  };
}

function fromLead(l: LeadDetail, consent: boolean): Values {
  return {
    customer_kind: l.customer_kind, full_name: l.full_name, business_name: l.business_name ?? "", phone: localPhone(l.phone),
    service: l.product_id ?? "other", service_other: l.service_other ?? "", branch_id: l.branch_id, district_id: l.district_id, area: l.area,
    status: l.status, next_follow_up: l.next_follow_up ?? "", notes: l.notes ?? "", whatsapp_consent: consent,
  };
}

function loadDraft(userId: string): Draft {
  try {
    const raw = window.localStorage.getItem(draftKey(userId));
    if (raw) {
      const d = JSON.parse(raw) as Draft;
      if (d?.requestId && d.values) return { requestId: d.requestId, values: { ...blank(), ...d.values } };
    }
  } catch {
    // Storage unavailable: start a fresh form.
  }
  return { requestId: crypto.randomUUID(), values: blank() };
}

/**
 * New Lead and Edit Lead (Lead Management L1, D-59): a full page like New Sale (R5) — panels on the left, the summary
 * card with the main button on the right. A new lead's draft stays on this device until it is saved; the request id
 * makes a retry return the same lead. The database checks everything again.
 */
export function LeadForm({ data, lead, consent = false }: { data: LeadFormData; lead?: LeadDetail; consent?: boolean }) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft>(() => (lead ? { requestId: crypto.randomUUID(), values: fromLead(lead, consent) } : loadDraft(data.userId)));
  const [result, setResult] = useState<{ error?: string; own?: { id: string; no: string } }>({});
  const [pending, start] = useTransition();
  const v = draft.values;
  const set = (patch: Partial<Values>) => setDraft((d) => ({ ...d, values: { ...d.values, ...patch } }));

  useEffect(() => {
    if (lead) return;
    try {
      window.localStorage.setItem(draftKey(data.userId), JSON.stringify(draft));
    } catch {
      // Not kept on this device; the form still works.
    }
  }, [draft, data.userId, lead]);

  const limit = followUpLimit(v.status, data.today, data.days);
  const serviceName = v.service === "other" ? v.service_other || t("leads.service.other") : data.products.find((p) => p.id === v.service)?.code;
  const branches = [...data.branches].sort((a, b) => Number(b.city_id === data.city?.id) - Number(a.city_id === data.city?.id) || a.name.localeCompare(b.name));

  const submit = () => {
    setResult({});
    start(async () => {
      const input: LeadInput = { client_request_id: draft.requestId, ...v };
      const r = lead ? await updateLead(lead.id, input) : await createLead(input);
      if (!r.ok) {
        setResult({ error: r.error, own: r.ownLead });
        return;
      }
      if (!lead) {
        try {
          window.localStorage.removeItem(draftKey(data.userId));
        } catch {
          // ignore
        }
      }
      router.push(`/leads/${r.leadId}?saved=${lead ? "updated" : r.existingCustomer ? "existing" : "new"}`);
    });
  };

  const reset = () => {
    setDraft(lead ? { requestId: crypto.randomUUID(), values: fromLead(lead, consent) } : { requestId: crypto.randomUUID(), values: blank() });
    setResult({});
  };

  return (
    <form
      className="mx-auto grid w-full max-w-2xl items-start gap-4 md:gap-[18px] xl:max-w-[1040px] xl:grid-cols-[minmax(0,1fr)_300px] xl:gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="flex min-w-0 flex-col gap-4 md:gap-[18px] xl:gap-5">
        <InfoStrip icon={Magnet}>{t(lead ? "leads.form.editIntro" : "leads.form.intro")}</InfoStrip>

        <Panel title={t("leads.form.customerSection")}>
          <div className="grid gap-4">
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm leading-none font-semibold">{t("leads.form.customerKind")}</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {CUSTOMER_KINDS.map((k) => (
                  <label key={k} className={CARD_OPTION}>
                    <input type="radio" name="customer_kind" value={k} checked={v.customer_kind === k} onChange={() => set({ customer_kind: k })} className="mt-0.5 size-5 shrink-0 accent-[#047B95]" />
                    <span>
                      <span className="font-semibold">{t(`leads.kinds.${k}`)}</span>
                      <span className="block text-xs text-muted-foreground">{t(`leads.kindHints.${k}`)}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="full_name">{t(v.customer_kind === "business" ? "leads.form.contactName" : "leads.form.fullName")}</Label>
                <Input id="full_name" required minLength={2} maxLength={120} autoComplete="off" value={v.full_name} onChange={(e) => set({ full_name: e.target.value })} className="h-11 md:h-9" />
              </div>
              {v.customer_kind === "business" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="business_name">{t("leads.form.businessName")}</Label>
                  <Input id="business_name" maxLength={120} autoComplete="off" value={v.business_name} onChange={(e) => set({ business_name: e.target.value })} className="h-11 md:h-9" aria-describedby="business-hint" />
                  <p id="business-hint" className="text-xs text-muted-foreground">{t("leads.form.optional")}</p>
                </div>
              ) : null}
              <div className="space-y-1.5">
                <Label htmlFor="phone">{t("leads.form.phone")}</Label>
                <Input id="phone" required inputMode="tel" autoComplete="off" value={v.phone} onChange={(e) => set({ phone: e.target.value })} className="h-11 md:h-9" aria-describedby="phone-hint" />
                <p id="phone-hint" className="text-xs text-muted-foreground">{t("leads.form.phoneHint")}</p>
              </div>
            </div>
            <WhatsAppConsentBox id="whatsapp_consent" checked={v.whatsapp_consent} onChange={(c) => set({ whatsapp_consent: c })} />
          </div>
        </Panel>

        <Panel title={t("leads.form.interestSection")}>
          <div className="grid gap-4">
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm leading-none font-semibold">{t("leads.form.service")}</legend>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                {data.products.map((p) => (
                  <label key={p.id} className={CHOICE}>
                    <input type="radio" name="service" value={p.id} checked={v.service === p.id} onChange={() => set({ service: p.id })} className="sr-only" />
                    {p.code}
                  </label>
                ))}
                <label className={CHOICE}>
                  <input type="radio" name="service" value="other" checked={v.service === "other"} onChange={() => set({ service: "other" })} className="sr-only" />
                  {t("leads.service.other")}
                </label>
              </div>
              {v.service === "other" ? (
                <div className="mt-2 space-y-1.5">
                  <Label htmlFor="service_other">{t("leads.form.serviceOther")}</Label>
                  <Input id="service_other" required minLength={2} maxLength={80} value={v.service_other} onChange={(e) => set({ service_other: e.target.value })} className="h-11 md:h-9" />
                </div>
              ) : null}
            </fieldset>
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm leading-none font-semibold">{t("leads.form.status")}</legend>
              <div className="grid gap-2 sm:grid-cols-3">
                {LEAD_STATUSES.map((s) => (
                  <label key={s} className={CARD_OPTION}>
                    <input type="radio" name="status" value={s} checked={v.status === s} onChange={() => set({ status: s as LeadStatus })} className="mt-0.5 size-5 shrink-0 accent-[#047B95]" />
                    <span>
                      <span className="font-semibold">{t(`leads.statuses.${s}`)}</span>
                      <span className="block text-xs text-muted-foreground">{t(`leads.statusHints.${s}`)}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
        </Panel>

        <Panel title={t("leads.form.whereSection")}>
          <div className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="city">{t("leads.form.city")}</Label>
                <Input id="city" readOnly value={data.city?.name ?? ""} className="h-11 bg-muted md:h-9" aria-describedby="city-hint" />
                <p id="city-hint" className={cn("text-xs", data.city ? "text-muted-foreground" : "text-destructive")} role={data.city ? undefined : "alert"}>
                  {t(data.city ? "leads.form.cityHint" : "leads.errors.noCity")}
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="district_id">{t("leads.form.district")}</Label>
                <NativeSelect id="district_id" required value={v.district_id} onChange={(e) => set({ district_id: e.target.value })}>
                  <option value="">{t("sales.choose")}</option>
                  {data.districts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </NativeSelect>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="area">{t("leads.form.area")}</Label>
              <Input id="area" required minLength={2} maxLength={100} value={v.area} onChange={(e) => set({ area: e.target.value })} placeholder={t("sales.areaHint")} className="h-11 md:h-9" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="branch_id">{t("leads.form.branch")}</Label>
              <NativeSelect id="branch_id" required value={v.branch_id} onChange={(e) => set({ branch_id: e.target.value })} aria-describedby="branch-hint">
                <option value="">{t("sales.choose")}</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </NativeSelect>
              <p id="branch-hint" className="text-xs text-muted-foreground">{t("leads.form.branchHint")}</p>
            </div>
          </div>
        </Panel>

        <Panel title={t("leads.form.followUpSection")}>
          <div className="grid gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="next_follow_up">{t(v.status === "cold" ? "leads.form.reengage" : "leads.form.nextFollowUp")}</Label>
              <Input
                id="next_follow_up"
                type="date"
                required={v.status !== "cold"}
                min={data.today}
                max={limit ?? undefined}
                value={v.next_follow_up}
                onChange={(e) => set({ next_follow_up: e.target.value })}
                className="h-11 w-full tabular-nums sm:w-60 md:h-9"
                aria-describedby="follow-up-hint"
              />
              <p id="follow-up-hint" className="text-xs text-muted-foreground">
                {v.status === "cold"
                  ? t("leads.form.coldHint")
                  : t("leads.form.followUpHint", { days: v.status === "hot" ? data.days.hot : data.days.potential, date: formatDateOnly(limit ?? data.today) })}
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="notes">{t("leads.form.notes")}</Label>
              <textarea
                id="notes"
                rows={3}
                maxLength={1000}
                value={v.notes}
                onChange={(e) => set({ notes: e.target.value })}
                placeholder={t("leads.form.notesHint")}
                className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-base shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm"
              />
            </div>
          </div>
        </Panel>
      </div>

      <div className="flex flex-col gap-3 xl:sticky xl:top-[calc(var(--env-banner-h,0px)+80px)]">
        <section className={cn(CARD, PAD, "flex flex-col gap-4")}>
          <div className="flex flex-col gap-2">
            <p className="text-sm font-semibold text-muted-foreground">{t(lead ? "leads.form.summaryEdit" : "leads.form.summary")}</p>
            <p className="text-[22px] leading-tight font-semibold break-words text-foreground" style={v.full_name.trim() ? undefined : { color: palette.gray500 }}>
              {v.customer_kind === "business" && v.business_name.trim() ? v.business_name : v.full_name.trim() || "—"}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={LEAD_STATUS_BADGE[v.status]} label={t(`leads.statuses.${v.status}`)} />
              {serviceName ? <span className="text-[13px] font-semibold text-foreground">{serviceName}</span> : null}
            </div>
            <p className="text-[12.5px] text-muted-foreground">
              {v.next_follow_up ? t("leads.form.summaryFollowUp", { date: formatDateOnly(v.next_follow_up) }) : t(v.status === "cold" ? "leads.form.summaryNoFollowUp" : "leads.form.summaryPickDate")}
            </p>
            {lead ? <p className="text-[12.5px] text-muted-foreground tabular-nums">{lead.lead_no}</p> : null}
          </div>
          <div className="flex flex-col gap-2 border-t border-border/60 pt-4">
            <Button type="submit" disabled={pending || !data.city} className="h-11 w-full md:h-10">
              {pending ? t("leads.form.saving") : t(lead ? "leads.form.saveChanges" : "leads.form.save")}
            </Button>
            {lead ? (
              <Button asChild variant="outline" className="h-11 w-full md:h-10"><Link href={`/leads/${lead.id}`}>{t("leads.form.cancel")}</Link></Button>
            ) : (
              <Button type="button" variant="outline" onClick={reset} disabled={pending} className="h-11 w-full md:h-10">{t("leads.form.clear")}</Button>
            )}
          </div>
        </section>
        <FormMessage error={result.error} />
        {result.own ? (
          <Link href={`/leads/${result.own.id}`} className="text-center text-[13.5px] font-semibold text-brand-link underline-offset-4 hover:underline">
            {t("leads.form.openOwn", { no: result.own.no })}
          </Link>
        ) : null}
        {!lead ? <p className="text-center text-xs text-muted-foreground">{t("leads.form.draftSaved")}</p> : null}
      </div>
    </form>
  );
}
