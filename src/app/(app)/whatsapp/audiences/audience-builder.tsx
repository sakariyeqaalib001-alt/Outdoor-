"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Power, PowerOff, Users } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { InfoStrip } from "@/components/info-strip";
import { CARD, PAD, Panel } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { formatCount } from "@/components/dashboard/parts";
import { t, type MessageKey } from "@/lib/i18n";
import { displayPhone } from "@/lib/leads";
import { cn } from "@/lib/utils";
import { AUDIENCE_GROUPS, EXCLUSION_REASONS, SURVEY_FILTER_ROLES, type AudienceFilters, type AudienceGroup, type AudiencePreview } from "@/lib/whatsapp-audiences";
import { countAudience, saveAudience, setAudienceActive, surveyChoices } from "@/server/whatsapp/audience-actions";
import type { AudienceOptions, SavedAudience, SurveyChoices } from "@/server/whatsapp/audiences";

const OPTION =
  "flex cursor-pointer items-start gap-2.5 rounded-[10px] border border-border bg-card p-3 text-sm transition-colors hover:border-input has-checked:border-brand-highlight/55 has-checked:bg-brand-highlight/6 has-focus-visible:ring-3 has-focus-visible:ring-ring/50";
const BOX = "flex h-11 cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm transition-colors hover:border-input has-checked:border-brand-highlight/55 has-checked:bg-brand-highlight/6 md:h-9";

type Opt = { id: string; name: string };

function Select({ id, label, value, onChange, options, any }: { id: string; label: string; value?: string; onChange: (v: string) => void; options: Opt[]; any: string }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect id={id} value={value ?? ""} onChange={(e) => onChange(e.target.value)}>
        <option value="">{any}</option>
        {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </NativeSelect>
    </div>
  );
}

function Field({ id, label, type = "text", value, onChange, hint }: { id: string; label: string; type?: string; value?: string; onChange: (v: string) => void; hint?: string }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type={type} inputMode={type === "number" ? "numeric" : undefined} min={type === "number" ? 0 : undefined} value={value ?? ""}
        onChange={(e) => onChange(e.target.value)} className="h-11 md:h-9" />
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

/** New Audience / an audience (W3, D-60): a full page — the group and its filters on the left, the live count on the right. */
export function AudienceBuilder({ options, audience }: { options: AudienceOptions; audience?: SavedAudience }) {
  const router = useRouter();
  const [group, setGroup] = useState<AudienceGroup>(audience?.audience ?? "expired");
  const [f, setF] = useState<AudienceFilters>(audience?.filters ?? {});
  const [name, setName] = useState(audience?.name ?? "");
  const [preview, setPreview] = useState<AudiencePreview>();
  const [countError, setCountError] = useState<string>();
  const [loaded, setLoaded] = useState<{ project: string; data: SurveyChoices | null }>();
  const [result, setResult] = useState<{ error?: string; notice?: string }>({});
  const [counting, startCount] = useTransition();
  const [saving, startSave] = useTransition();
  const set = (patch: Partial<AudienceFilters>) => setF((s) => ({ ...s, ...patch }));
  const any = t("whatsapp.audiences.any");
  const needsSurvey = group === "survey" && !f.project;

  // Live count: a moment after the last change.
  useEffect(() => {
    if (needsSurvey) return;
    const timer = setTimeout(() => startCount(async () => {
      const r = await countAudience(group, f);
      setPreview(r.preview);
      setCountError(r.error);
    }), 350);
    return () => clearTimeout(timer);
  }, [group, f, needsSurvey]);

  // A survey's own questions and answers (loaded once per chosen survey).
  const project = group === "survey" ? f.project ?? "" : "";
  const choices = project && loaded?.project === project ? loaded.data : null;
  useEffect(() => {
    if (!project) return;
    let live = true;
    surveyChoices(project).then((data) => {
      if (live) setLoaded({ project, data });
    });
    return () => {
      live = false;
    };
  }, [project]);

  const branches = f.city_id ? options.branches.filter((b) => b.city_id === f.city_id) : options.branches;
  const districts = f.city_id ? options.districts.filter((d) => d.city_id === f.city_id) : options.districts;
  const save = () =>
    startSave(async () => {
      const r = await saveAudience(audience?.id ?? null, name, group, f);
      if (!r.ok) {
        setResult({ error: r.error });
        return;
      }
      if (!audience) router.push(`/whatsapp/audiences/${r.id}?saved=1`);
      else {
        setResult({ notice: t("whatsapp.audiences.saved") });
        router.refresh();
      }
    });

  return (
    <div className="mx-auto grid w-full max-w-2xl items-start gap-4 md:gap-[18px] xl:max-w-[1040px] xl:grid-cols-[minmax(0,1fr)_320px] xl:gap-5">
      <div className="flex min-w-0 flex-col gap-4 md:gap-[18px] xl:gap-5">
        <InfoStrip icon={Users}>{t("whatsapp.audiences.builderIntro")}</InfoStrip>
        <Panel title={t("whatsapp.audiences.who")}>
          <div className="grid gap-2 sm:grid-cols-2">
            {AUDIENCE_GROUPS.map((g) => (
              <label key={g} className={OPTION}>
                <input type="radio" name="wa-group" value={g} checked={group === g} className="mt-0.5 size-5 shrink-0 accent-[#047B95]"
                  onChange={() => { setGroup(g); setF({}); }} />
                <span>
                  <span className="font-semibold">{t(`whatsapp.templates.audiences.${g}`)}</span>
                  <span className="block text-xs text-muted-foreground">{t(`whatsapp.audiences.groupHints.${g}`)}</span>
                </span>
              </label>
            ))}
          </div>
        </Panel>

        <Panel title={t("whatsapp.audiences.filters")} description={t("whatsapp.audiences.filtersBody")}>
          <div className="grid gap-4 sm:grid-cols-2">
            {group === "expired" ? (
              <>
                <Select id="af-city" label={t("whatsapp.audiences.f.city")} value={f.city_id} onChange={(v) => set({ city_id: v, branch_id: "" })} options={options.cities} any={any} />
                <Select id="af-branch" label={t("whatsapp.audiences.f.branch")} value={f.branch_id} onChange={(v) => set({ branch_id: v })} options={branches} any={any} />
                <Select id="af-product" label={t("whatsapp.audiences.f.product")} value={f.product_id} onChange={(v) => set({ product_id: v })} options={options.products} any={any} />
                <Select id="af-type" label={t("whatsapp.audiences.f.customerType")} value={f.customer_type} onChange={(v) => set({ customer_type: v })} any={any}
                  options={[{ id: "new", name: t("sales.types.new") }, { id: "retention", name: t("sales.types.retention") }]} />
                <Select id="af-reason" label={t("whatsapp.audiences.f.reason")} value={f.reason} onChange={(v) => set({ reason: v })} any={any}
                  options={[{ id: "follow_up", name: t("whatsapp.audiences.reasons.follow_up") }, { id: "estimated", name: t("whatsapp.audiences.reasons.estimated") }]} />
                <div className="grid grid-cols-2 gap-3">
                  <Field id="af-dmin" type="number" label={t("whatsapp.audiences.f.daysMin")} value={f.days_min} onChange={(v) => set({ days_min: v })} />
                  <Field id="af-dmax" type="number" label={t("whatsapp.audiences.f.daysMax")} value={f.days_max} onChange={(v) => set({ days_max: v })} />
                </div>
              </>
            ) : null}
            {group === "survey" ? (
              <>
                <Select id="af-survey" label={t("whatsapp.audiences.f.survey")} value={f.project} onChange={(v) => setF({ project: v })} any={t("whatsapp.audiences.chooseSurvey")}
                  options={options.surveys.map((s) => ({ id: s.key, name: s.name }))} />
                <Select id="af-crm" label={t("whatsapp.audiences.f.crm")} value={f.crm} onChange={(v) => set({ crm: v })} any={any}
                  options={["verified_active", "verified_expired", "not_found", "pending"].map((c) => ({ id: c, name: t(`whatsapp.audiences.crm.${c}` as MessageKey) }))} />
                <Field id="af-from" type="date" label={t("whatsapp.audiences.f.from")} value={f.from} onChange={(v) => set({ from: v })} />
                <Field id="af-to" type="date" label={t("whatsapp.audiences.f.to")} value={f.to} onChange={(v) => set({ to: v })} />
                {SURVEY_FILTER_ROLES.map((role) => {
                  const info = choices?.roles[role];
                  if (!info) return null;
                  return (
                    <Select key={role} id={`af-${role}`} label={t(`whatsapp.audiences.roles.${role}`)} value={f.roles?.[role]} any={any}
                      onChange={(v) => set({ roles: { ...f.roles, [role]: v } })} options={info.choices.map((c) => ({ id: c.name, name: c.label }))} />
                  );
                })}
                {choices && !choices.hasPhone ? <p className="text-[13px] text-destructive sm:col-span-2">{t("whatsapp.audiences.errors.survey")}</p> : null}
              </>
            ) : null}
            {group === "lead" ? (
              <>
                <Select id="af-agent" label={t("whatsapp.audiences.f.agent")} value={f.agent_id} onChange={(v) => set({ agent_id: v })} options={options.agents} any={any} />
                <Select id="af-city" label={t("whatsapp.audiences.f.city")} value={f.city_id} onChange={(v) => set({ city_id: v, branch_id: "", district_id: "" })} options={options.cities} any={any} />
                <Select id="af-branch" label={t("whatsapp.audiences.f.branch")} value={f.branch_id} onChange={(v) => set({ branch_id: v })} options={branches} any={any} />
                <Select id="af-district" label={t("whatsapp.audiences.f.district")} value={f.district_id} onChange={(v) => set({ district_id: v })} options={districts} any={any} />
                <Select id="af-service" label={t("whatsapp.audiences.f.service")} value={f.service} onChange={(v) => set({ service: v })} any={any}
                  options={[...options.products, { id: "other", name: t("leads.service.other") }]} />
                <Select id="af-status" label={t("whatsapp.audiences.f.status")} value={f.status} onChange={(v) => set({ status: v })} any={any}
                  options={(["hot", "potential", "cold"] as const).map((s) => ({ id: s, name: t(`leads.statuses.${s}`) }))} />
                <Field id="af-from" type="date" label={t("whatsapp.audiences.f.registeredFrom")} value={f.from} onChange={(v) => set({ from: v })} />
                <Field id="af-to" type="date" label={t("whatsapp.audiences.f.registeredTo")} value={f.to} onChange={(v) => set({ to: v })} />
                <label className={BOX}>
                  <input type="checkbox" checked={Boolean(f.include_lost)} onChange={(e) => set({ include_lost: e.target.checked })} className="size-4 accent-[#047B95]" />
                  {t("whatsapp.audiences.f.includeLost")}
                </label>
                <label className={BOX}>
                  <input type="checkbox" checked={Boolean(f.overdue_only)} onChange={(e) => set({ overdue_only: e.target.checked })} className="size-4 accent-[#047B95]" />
                  {t("whatsapp.audiences.f.overdueOnly")}
                </label>
              </>
            ) : null}
            {group === "voucher" ? (
              <>
                <Select id="af-campaign" label={t("whatsapp.audiences.f.campaign")} value={f.campaign_id} onChange={(v) => set({ campaign_id: v })} options={options.campaigns} any={any} />
                <Select id="af-agent" label={t("whatsapp.audiences.f.givenBy")} value={f.agent_id} onChange={(v) => set({ agent_id: v })} options={options.agents} any={any} />
                <Select id="af-city" label={t("whatsapp.audiences.f.city")} value={f.city_id} onChange={(v) => set({ city_id: v })} options={options.cities} any={any} />
                <Field id="af-within" type="number" label={t("whatsapp.audiences.f.expiresWithin")} value={f.expires_within} onChange={(v) => set({ expires_within: v })}
                  hint={t("whatsapp.audiences.f.expiresWithinHint")} />
              </>
            ) : null}
          </div>
        </Panel>
      </div>

      <div className="flex flex-col gap-3 xl:sticky xl:top-[calc(var(--env-banner-h,0px)+80px)]">
        <section className={cn(CARD, PAD, "flex flex-col gap-4")}>
          <div className="flex flex-col gap-1">
            <p className="text-sm font-semibold text-muted-foreground">{t("whatsapp.audiences.canMessage")}</p>
            <p className={cn("text-[32px] leading-none font-semibold tabular-nums", counting ? "text-muted-foreground" : "text-foreground")}>
              {needsSurvey || !preview ? "—" : formatCount(preview.eligible)}
            </p>
            <p className="text-[13px] text-muted-foreground">
              {needsSurvey ? t("whatsapp.audiences.chooseSurveyFirst") : counting ? t("whatsapp.audiences.counting")
                : preview ? t("whatsapp.audiences.ofTotal", { n: formatCount(preview.total) }) : ""}
            </p>
          </div>
          {preview && !needsSurvey ? (
            <div className="grid gap-1.5 border-t border-border/60 pt-3 text-[13px]">
              <p className="font-semibold text-muted-foreground">{t("whatsapp.audiences.leftOut")}</p>
              <dl className="grid gap-1.5">
                {EXCLUSION_REASONS.map((r) => (
                  <div key={r} className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">{t(`whatsapp.audiences.excluded.${r}`)}</dt>
                    <dd className="font-semibold tabular-nums">{formatCount(preview.excluded[r])}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : null}
          {preview && preview.sample.length > 0 ? (
            <div className="grid gap-1.5 border-t border-border/60 pt-3">
              <p className="text-[13px] font-semibold text-muted-foreground">{t("whatsapp.audiences.sample")}</p>
              <ul className="grid gap-1.5 text-[13px]">
                {preview.sample.map((s, i) => (
                  <li key={`${s.phone}-${i}`} className="leading-snug">
                    <span className="font-semibold">{s.name}</span> <span className="text-muted-foreground tabular-nums">{displayPhone(s.phone)}</span>
                    <span className="block text-xs text-muted-foreground">{s.detail}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <FormMessage error={countError} />
          <div className="flex flex-col gap-2 border-t border-border/60 pt-4">
            <div className="space-y-1.5">
              <Label htmlFor="aud-name">{t("whatsapp.audiences.name")}</Label>
              <Input id="aud-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder={t("whatsapp.audiences.nameHint")} className="h-11 md:h-9" />
            </div>
            <Button type="button" disabled={saving || name.trim().length < 3 || needsSurvey} className="h-11 w-full md:h-10" onClick={save}>
              {saving ? t("whatsapp.working") : t(audience ? "whatsapp.audiences.saveChanges" : "whatsapp.audiences.save")}
            </Button>
            {audience ? (
              <Button type="button" variant="outline" disabled={saving} className="h-11 w-full md:h-10"
                onClick={() => startSave(async () => { const r = await setAudienceActive(audience.id, !audience.is_active); setResult(r.error ? { error: r.error } : {}); router.refresh(); })}>
                {audience.is_active ? <PowerOff aria-hidden="true" /> : <Power aria-hidden="true" />}
                {t(audience.is_active ? "whatsapp.audiences.switchOff" : "whatsapp.audiences.switchOn")}
              </Button>
            ) : null}
          </div>
        </section>
        <FormMessage error={result.error} notice={result.notice} />
        <p className="text-center text-xs text-muted-foreground">{t("whatsapp.audiences.consentNote")}</p>
      </div>
    </div>
  );
}
