"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PhoneCall } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { InfoStrip } from "@/components/info-strip";
import { CARD, PAD, Panel } from "@/components/panel";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { formatDateOnly } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { FOLLOW_UP_METHODS, followUpLimit, LEAD_STATUS_BADGE, LEAD_STATUSES, type LeadStatus } from "@/lib/leads";
import { cn } from "@/lib/utils";
import { recordFollowUp, type FollowUpInput } from "@/server/leads/actions";

/** An option card (New Sale customer type, R5). */
const CARD_OPTION =
  "flex cursor-pointer items-start gap-2.5 rounded-[10px] border border-border bg-card p-3 text-sm transition-colors hover:border-input has-checked:border-brand-highlight/55 has-checked:bg-brand-highlight/6 has-focus-visible:ring-3 has-focus-visible:ring-ring/50";
const CHOICE =
  "flex h-11 cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-border bg-card px-3 text-sm font-semibold transition-colors hover:border-input has-checked:border-brand-highlight/55 has-checked:bg-brand-highlight/6 has-checked:text-brand-link has-focus-visible:ring-3 has-focus-visible:ring-ring/50 md:h-10";

type Lead = { id: string; lead_no: string; name: string; status: LeadStatus; service: string };

/**
 * Record Follow-up (Lead Management L2, D-59): a full page like New Sale — how the customer was contacted, whether they
 * were reached, what they said, then either keep following up (status + next date) or close the lead as Lost (reason).
 * The database checks everything again.
 */
export function FollowUpForm({ lead, reasons, today, days }: {
  lead: Lead; reasons: { id: string; name: string }[]; today: string; days: { hot: number; potential: number };
}) {
  const router = useRouter();
  const [v, setV] = useState<FollowUpInput>({
    method: "call", reached: true, comment: "", action: "continue", status: lead.status, next_follow_up: "", lost_reason_id: "",
  });
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const set = (patch: Partial<FollowUpInput>) => setV((x) => ({ ...x, ...patch }));
  const limit = followUpLimit(v.status, today, days);
  const lost = v.action === "lost";

  const submit = () => {
    setError(undefined);
    start(async () => {
      const r = await recordFollowUp(lead.id, v);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      router.push(`/leads/${lead.id}?saved=${lost ? "lost" : "followUp"}`);
    });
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
        <InfoStrip icon={PhoneCall}>{t("leads.followUp.intro")}</InfoStrip>

        <Panel title={t("leads.followUp.contactSection")}>
          <div className="grid gap-4">
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm leading-none font-semibold">{t("leads.followUp.method")}</legend>
              <div className="grid grid-cols-3 gap-2">
                {FOLLOW_UP_METHODS.map((m) => (
                  <label key={m} className={CHOICE}>
                    <input type="radio" name="method" value={m} checked={v.method === m} onChange={() => set({ method: m })} className="sr-only" />
                    {t(`leads.methods.${m}`)}
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm leading-none font-semibold">{t("leads.followUp.reached")}</legend>
              <div className="grid grid-cols-2 gap-2">
                {[true, false].map((r) => (
                  <label key={String(r)} className={CHOICE}>
                    <input type="radio" name="reached" checked={v.reached === r} onChange={() => set({ reached: r })} className="sr-only" />
                    {t(r ? "leads.followUp.reachedYes" : "leads.followUp.reachedNo")}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="space-y-1.5">
              <Label htmlFor="comment">{t("leads.followUp.comment")}</Label>
              <textarea
                id="comment"
                required
                rows={4}
                minLength={2}
                maxLength={1000}
                value={v.comment}
                onChange={(e) => set({ comment: e.target.value })}
                placeholder={t("leads.followUp.commentHint")}
                className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-base shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm"
              />
            </div>
          </div>
        </Panel>

        <Panel title={t("leads.followUp.nextSection")}>
          <div className="grid gap-4">
            <div className="grid gap-2 sm:grid-cols-2">
              {(["continue", "lost"] as const).map((a) => (
                <label key={a} className={CARD_OPTION}>
                  <input type="radio" name="action" value={a} checked={v.action === a} onChange={() => set({ action: a })} className="mt-0.5 size-5 shrink-0 accent-[#047B95]" />
                  <span>
                    <span className="font-semibold">{t(`leads.followUp.actions.${a}`)}</span>
                    <span className="block text-xs text-muted-foreground">{t(`leads.followUp.actionHints.${a}`)}</span>
                  </span>
                </label>
              ))}
            </div>
            {lost ? (
              <div className="space-y-1.5">
                <Label htmlFor="lost_reason_id">{t("leads.followUp.lostReason")}</Label>
                <NativeSelect id="lost_reason_id" required value={v.lost_reason_id} onChange={(e) => set({ lost_reason_id: e.target.value })}>
                  <option value="">{t("sales.choose")}</option>
                  {reasons.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </NativeSelect>
              </div>
            ) : (
              <>
                <fieldset className="grid gap-2">
                  <legend className="mb-2 text-sm leading-none font-semibold">{t("leads.form.status")}</legend>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {LEAD_STATUSES.map((s) => (
                      <label key={s} className={CARD_OPTION}>
                        <input type="radio" name="status" value={s} checked={v.status === s} onChange={() => set({ status: s })} className="mt-0.5 size-5 shrink-0 accent-[#047B95]" />
                        <span>
                          <span className="font-semibold">{t(`leads.statuses.${s}`)}</span>
                          <span className="block text-xs text-muted-foreground">{t(`leads.statusHints.${s}`)}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <div className="space-y-1.5">
                  <Label htmlFor="next_follow_up">{t(v.status === "cold" ? "leads.form.reengage" : "leads.form.nextFollowUp")}</Label>
                  <Input id="next_follow_up" type="date" required={v.status !== "cold"} min={today} max={limit ?? undefined} value={v.next_follow_up}
                    onChange={(e) => set({ next_follow_up: e.target.value })} className="h-11 w-full tabular-nums sm:w-60 md:h-9" aria-describedby="nf-hint" />
                  <p id="nf-hint" className="text-xs text-muted-foreground">
                    {v.status === "cold" ? t("leads.form.coldHint") : t("leads.form.followUpHint", { days: v.status === "hot" ? days.hot : days.potential, date: formatDateOnly(limit ?? today) })}
                  </p>
                </div>
              </>
            )}
          </div>
        </Panel>
      </div>

      <div className="flex flex-col gap-3 xl:sticky xl:top-[calc(var(--env-banner-h,0px)+80px)]">
        <section className={cn(CARD, PAD, "flex flex-col gap-4")}>
          <div className="flex flex-col gap-2">
            <p className="text-sm font-semibold text-muted-foreground">{t("leads.followUp.summary")}</p>
            <p className="text-[22px] leading-tight font-semibold break-words text-foreground">{lead.name}</p>
            <p className="text-[12.5px] text-muted-foreground tabular-nums">{lead.lead_no} · {lead.service}</p>
            <div className="flex flex-wrap items-center gap-2">
              {lost ? (
                <StatusBadge status="reversed" label={t("leads.outcomes.lost")} />
              ) : (
                <StatusBadge status={LEAD_STATUS_BADGE[v.status]} label={t(`leads.statuses.${v.status}`)} />
              )}
              <span className="text-[13px] text-foreground">{t(`leads.methods.${v.method}`)} · {t(v.reached ? "leads.followUp.reachedYes" : "leads.followUp.reachedNo")}</span>
            </div>
            {!lost ? (
              <p className="text-[12.5px] text-muted-foreground">
                {v.next_follow_up ? t("leads.form.summaryFollowUp", { date: formatDateOnly(v.next_follow_up) }) : t(v.status === "cold" ? "leads.form.summaryNoFollowUp" : "leads.form.summaryPickDate")}
              </p>
            ) : null}
          </div>
          <div className="flex flex-col gap-2 border-t border-border/60 pt-4">
            <Button type="submit" disabled={pending} variant={lost ? "destructive" : "default"} className="h-11 w-full md:h-10">
              {pending ? t("leads.form.saving") : t(lost ? "leads.followUp.saveLost" : "leads.followUp.save")}
            </Button>
            <Button asChild variant="outline" className="h-11 w-full md:h-10"><Link href={`/leads/${lead.id}`}>{t("leads.form.cancel")}</Link></Button>
          </div>
        </section>
        <FormMessage error={error} />
      </div>
    </form>
  );
}
