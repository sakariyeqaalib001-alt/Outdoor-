"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Clock, Megaphone, Send } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { formatCount } from "@/components/dashboard/parts";
import { InfoStrip } from "@/components/info-strip";
import { CARD, PAD, Panel } from "@/components/panel";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { WhatsAppPreview } from "@/components/whatsapp-preview";
import { t } from "@/lib/i18n";
import { displayPhone } from "@/lib/leads";
import { cn } from "@/lib/utils";
import { CAMPAIGN_EXCLUSIONS, DAILY_LIMIT, daysToSend, insideSendingHours, isoToEatInput, type CampaignSummary } from "@/lib/whatsapp-campaigns";
import { countCampaign, saveCampaign, submitCampaign } from "@/server/whatsapp/campaign-actions";
import type { CampaignOptions } from "@/server/whatsapp/campaigns";
import { TEMPLATE_BADGE } from "../templates/template-labels";

const OPTION =
  "flex cursor-pointer items-start gap-2.5 rounded-[10px] border border-border bg-card p-3 text-sm transition-colors hover:border-input has-checked:border-brand-highlight/55 has-checked:bg-brand-highlight/6 has-focus-visible:ring-3 has-focus-visible:ring-ring/50";

export type CampaignInitial = { id: string; name: string; audience_id: string; template_id: string; send_at: string | null };

/** New Campaign / Edit Campaign (W4, D-60): a full page — name, audience, template, when; the live count and a preview with real people. */
export function CampaignForm({ options, campaign }: { options: CampaignOptions; campaign?: CampaignInitial }) {
  const router = useRouter();
  const [name, setName] = useState(campaign?.name ?? "");
  const [audienceId, setAudienceId] = useState(campaign?.audience_id ?? "");
  const [templateId, setTemplateId] = useState(campaign?.template_id ?? "");
  const [when, setWhen] = useState<"approved" | "later">(campaign?.send_at ? "later" : "approved");
  const [sendAt, setSendAt] = useState(isoToEatInput(campaign?.send_at ?? null));
  const [summary, setSummary] = useState<CampaignSummary>();
  const [countError, setCountError] = useState<string>();
  const [person, setPerson] = useState(0);
  const [result, setResult] = useState<{ error?: string }>({});
  const [counting, startCount] = useTransition();
  const [saving, startSave] = useTransition();

  const audience = options.audiences.find((a) => a.id === audienceId);
  const templates = audience ? options.templates.filter((tp) => tp.audience === audience.audience || tp.audience === "all") : [];
  const template = templates.find((tp) => tp.id === templateId);
  const ready = Boolean(audience && template);

  // Live count: a moment after the audience or template changes.
  useEffect(() => {
    if (!audienceId || !templateId) return;
    const timer = setTimeout(() => startCount(async () => {
      const r = await countCampaign(audienceId, templateId);
      setSummary(r.summary);
      setCountError(r.error);
      setPerson(0);
    }), 250);
    return () => clearTimeout(timer);
  }, [audienceId, templateId]);

  const shown = ready ? summary : undefined;
  const sample = shown?.sample ?? [];
  const current = sample[Math.min(person, Math.max(sample.length - 1, 0))];
  const timeProblem = when === "later" && sendAt !== "" && !insideSendingHours(sendAt);
  const canSave = name.trim().length >= 3 && ready && (when === "approved" || (sendAt !== "" && !timeProblem));

  const go = (submit: boolean) =>
    startSave(async () => {
      setResult({});
      const saved = await saveCampaign(campaign?.id ?? null, { name, audience_id: audienceId, template_id: templateId, when, send_at: sendAt });
      if (!saved.ok || !saved.id) {
        setResult({ error: saved.error });
        return;
      }
      if (submit) {
        const sent = await submitCampaign(saved.id);
        if (!sent.ok) {
          // Saved as a Draft; the reason it cannot be submitted is shown on its page.
          router.push(`/whatsapp/campaigns/${saved.id}?saved=1&problem=${encodeURIComponent(sent.code ?? "")}`);
          return;
        }
        router.push(`/whatsapp/campaigns/${saved.id}?submitted=1`);
        return;
      }
      router.push(`/whatsapp/campaigns/${saved.id}?saved=1`);
    });

  return (
    <div className="mx-auto grid w-full max-w-2xl items-start gap-4 md:gap-[18px] xl:max-w-[1040px] xl:grid-cols-[minmax(0,1fr)_320px] xl:gap-5">
      <div className="flex min-w-0 flex-col gap-4 md:gap-[18px] xl:gap-5">
        <InfoStrip icon={Megaphone}>{t("whatsapp.campaigns.form.intro")}</InfoStrip>

        <Panel title={t("whatsapp.campaigns.form.nameTitle")}>
          <div className="space-y-1.5">
            <Label htmlFor="cp-name">{t("whatsapp.campaigns.form.name")}</Label>
            <Input id="cp-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder={t("whatsapp.campaigns.form.nameHint")} className="h-11 md:h-9" />
          </div>
        </Panel>

        <Panel title={t("whatsapp.campaigns.form.audienceTitle")} description={t("whatsapp.campaigns.form.audienceBody")}>
          {options.audiences.length === 0 ? (
            <p className="text-[13.5px] text-muted-foreground">{t("whatsapp.campaigns.form.noAudiences")}</p>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="cp-audience">{t("whatsapp.campaigns.form.audience")}</Label>
              <NativeSelect id="cp-audience" value={audienceId} onChange={(e) => { setAudienceId(e.target.value); setTemplateId(""); }}>
                <option value="">{t("whatsapp.campaigns.form.chooseAudience")}</option>
                {options.audiences.map((a) => (
                  <option key={a.id} value={a.id}>{`${a.name} · ${t(`whatsapp.templates.audiences.${a.audience}`)}`}</option>
                ))}
              </NativeSelect>
            </div>
          )}
        </Panel>

        <Panel title={t("whatsapp.campaigns.form.templateTitle")} description={t("whatsapp.campaigns.form.templateBody")}>
          {!audience ? (
            <p className="text-[13.5px] text-muted-foreground">{t("whatsapp.campaigns.form.audienceFirst")}</p>
          ) : templates.length === 0 ? (
            <p className="text-[13.5px] text-muted-foreground">{t("whatsapp.campaigns.form.noTemplates")}</p>
          ) : (
            <div className="grid gap-2">
              {templates.map((tp) => (
                <label key={tp.id} className={OPTION}>
                  <input type="radio" name="cp-template" value={tp.id} checked={templateId === tp.id} onChange={() => setTemplateId(tp.id)}
                    className="mt-0.5 size-5 shrink-0 accent-[#047B95]" />
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold">{tp.version > 1 ? `${tp.name} · ${t("whatsapp.templates.versionShort", { n: tp.version })}` : tp.name}</span>
                      <StatusBadge status={TEMPLATE_BADGE[tp.status]} label={t(`whatsapp.templates.statuses.${tp.status}`)} />
                    </span>
                    <span className="line-clamp-2 text-xs text-muted-foreground">{tp.body}</span>
                  </span>
                </label>
              ))}
            </div>
          )}
          {template && template.status !== "approved" ? (
            <InfoStrip icon={Clock} className="mt-3">{t("whatsapp.campaigns.form.waitingMeta")}</InfoStrip>
          ) : null}
        </Panel>

        <Panel title={t("whatsapp.campaigns.form.whenTitle")} description={t("whatsapp.campaigns.form.whenBody")}>
          <div className="grid gap-2 sm:grid-cols-2">
            {(["approved", "later"] as const).map((w) => (
              <label key={w} className={OPTION}>
                <input type="radio" name="cp-when" value={w} checked={when === w} onChange={() => setWhen(w)} className="mt-0.5 size-5 shrink-0 accent-[#047B95]" />
                <span>
                  <span className="font-semibold">{t(`whatsapp.campaigns.form.when.${w}`)}</span>
                  <span className="block text-xs text-muted-foreground">{t(`whatsapp.campaigns.form.whenHint.${w}`)}</span>
                </span>
              </label>
            ))}
          </div>
          {when === "later" ? (
            <div className="mt-3 space-y-1.5 sm:max-w-xs">
              <Label htmlFor="cp-at">{t("whatsapp.campaigns.form.at")}</Label>
              <Input id="cp-at" type="datetime-local" value={sendAt} onChange={(e) => setSendAt(e.target.value)} className="h-11 md:h-9" />
              <p className={cn("text-xs", timeProblem ? "text-destructive" : "text-muted-foreground")}>{t("whatsapp.campaigns.form.atHint")}</p>
            </div>
          ) : null}
        </Panel>

        <Panel title={t("whatsapp.campaigns.form.previewTitle")} description={t("whatsapp.campaigns.form.previewBody")}>
          {template ? (
            <div className="flex flex-col gap-3">
              {current ? (
                <div className="flex items-center justify-between gap-2 text-[13px]">
                  <span>
                    <span className="font-semibold">{current.name}</span>{" "}
                    <span className="text-muted-foreground tabular-nums">{displayPhone(current.phone)}</span>
                  </span>
                  <span className="flex items-center gap-1">
                    <Button type="button" variant="outline" size="icon" className="size-9" disabled={person === 0} aria-label={t("whatsapp.campaigns.form.previous")}
                      onClick={() => setPerson((p) => Math.max(0, p - 1))}><ChevronLeft aria-hidden="true" /></Button>
                    <span className="min-w-12 text-center text-muted-foreground tabular-nums">{`${Math.min(person, sample.length - 1) + 1} / ${sample.length}`}</span>
                    <Button type="button" variant="outline" size="icon" className="size-9" disabled={person >= sample.length - 1} aria-label={t("whatsapp.campaigns.form.next")}
                      onClick={() => setPerson((p) => Math.min(sample.length - 1, p + 1))}><ChevronRight aria-hidden="true" /></Button>
                  </span>
                </div>
              ) : (
                <p className="text-[13px] text-muted-foreground">{t("whatsapp.campaigns.form.sampleValues")}</p>
              )}
              <WhatsAppPreview header={template.header} body={template.body} footer={template.footer} values={current?.vars} />
            </div>
          ) : (
            <p className="text-[13.5px] text-muted-foreground">{t("whatsapp.campaigns.form.templateFirst")}</p>
          )}
        </Panel>
      </div>

      <div className="flex flex-col gap-3 xl:sticky xl:top-[calc(var(--env-banner-h,0px)+80px)]">
        <section className={cn(CARD, PAD, "flex flex-col gap-4")}>
          <div className="flex flex-col gap-1">
            <p className="text-sm font-semibold text-muted-foreground">{t("whatsapp.audiences.canMessage")}</p>
            <p className={cn("text-[32px] leading-none font-semibold tabular-nums", counting ? "text-muted-foreground" : "text-foreground")}>
              {shown ? formatCount(shown.eligible) : "—"}
            </p>
            <p className="text-[13px] text-muted-foreground">
              {!ready ? t("whatsapp.campaigns.form.chooseBoth") : counting ? t("whatsapp.audiences.counting")
                : shown ? t("whatsapp.audiences.ofTotal", { n: formatCount(shown.total) }) : ""}
            </p>
            {shown && shown.eligible > 0 ? (
              <p className="text-[13px] text-muted-foreground">
                {t(daysToSend(shown.eligible) === 1 ? "whatsapp.campaigns.daysOne" : "whatsapp.campaigns.days", { n: daysToSend(shown.eligible), limit: DAILY_LIMIT })}
              </p>
            ) : null}
          </div>
          {shown ? (
            <dl className="grid gap-1.5 border-t border-border/60 pt-3 text-[13px]">
              <dt className="font-semibold text-muted-foreground">{t("whatsapp.audiences.leftOut")}</dt>
              {CAMPAIGN_EXCLUSIONS.map((r) => (
                <div key={r} className="flex justify-between gap-3">
                  <dd className="text-muted-foreground">{t(`whatsapp.campaigns.excluded.${r}`)}</dd>
                  <dd className="font-semibold tabular-nums">{formatCount(shown.excluded[r])}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          <FormMessage error={ready ? countError : undefined} />
          <div className="flex flex-col gap-2 border-t border-border/60 pt-4">
            <Button type="button" disabled={saving || !canSave} className="h-11 w-full md:h-10" onClick={() => go(true)}>
              <Send aria-hidden="true" />{saving ? t("whatsapp.working") : t("whatsapp.campaigns.form.submit")}
            </Button>
            <Button type="button" variant="outline" disabled={saving || !canSave} className="h-11 w-full md:h-10" onClick={() => go(false)}>
              {t("whatsapp.campaigns.form.saveDraft")}
            </Button>
          </div>
        </section>
        <FormMessage error={result.error} />
        <p className="text-center text-xs text-muted-foreground">{t("whatsapp.campaigns.form.approvalNote")}</p>
      </div>
    </div>
  );
}
