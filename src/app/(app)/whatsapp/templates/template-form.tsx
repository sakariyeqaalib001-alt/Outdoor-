"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { MessageSquareText, Plus } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { InfoStrip } from "@/components/info-strip";
import { CARD, PAD, Panel } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { WhatsAppPreview } from "@/components/whatsapp-preview";
import { t, type MessageKey } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { whatsappErrorKey } from "@/lib/whatsapp";
import { AUDIENCES, STOP_FOOTER, TEMPLATE_CATEGORIES, TEMPLATE_LANGUAGES, TEMPLATE_VARIABLES, templateProblem, type Audience } from "@/lib/whatsapp-templates";
import { saveTemplate, type TemplateInput } from "@/server/whatsapp/template-actions";
import type { TemplateFormOptions, TemplateRow } from "@/server/whatsapp/templates";

const OPTION =
  "flex cursor-pointer items-start gap-2.5 rounded-[10px] border border-border bg-card p-3 text-sm transition-colors hover:border-input has-checked:border-brand-highlight/55 has-checked:bg-brand-highlight/6 has-focus-visible:ring-3 has-focus-visible:ring-ring/50";
const TEXTAREA =
  "w-full rounded-lg border border-input bg-transparent px-3 py-2 text-base shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm";

function blank(): TemplateInput {
  return { name: "", audience: "expired", city_id: "", survey_project: "", language: "en", category: "marketing", header: "", body: "", footer: STOP_FOOTER };
}
function fromRow(r: TemplateRow): TemplateInput {
  return {
    name: r.name, audience: r.audience, city_id: r.city_id ?? "", survey_project: r.survey_project ?? "", language: r.language, category: r.category,
    header: r.header ?? "", body: r.body, footer: r.footer ?? "",
  };
}

const Count = ({ n, max }: { n: number; max: number }) => (
  <span className={cn("text-xs tabular-nums", n > max ? "text-destructive" : "text-muted-foreground")}>{t("whatsapp.templates.form.chars", { n, max })}</span>
);

/** New Template / Edit Template (W2, D-60): a full page like New Sale — panels on the left, the live preview card on the right. */
export function TemplateForm({ options, template }: { options: TemplateFormOptions; template?: TemplateRow }) {
  const router = useRouter();
  const [v, setV] = useState<TemplateInput>(() => (template ? fromRow(template) : blank()));
  const [result, setResult] = useState<{ error?: string }>({});
  const [pending, start] = useTransition();
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const set = (patch: Partial<TemplateInput>) => setV((s) => ({ ...s, ...patch }));
  const problem = v.body.trim() ? templateProblem(v) : null;
  const vars = TEMPLATE_VARIABLES[v.audience];

  const insert = (name: string) => {
    const el = bodyRef.current;
    const token = `{{${name}}}`;
    const at = el?.selectionStart ?? v.body.length;
    const end = el?.selectionEnd ?? at;
    const next = `${v.body.slice(0, at)}${token}${v.body.slice(end)}`.slice(0, 1024);
    set({ body: next });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + token.length, at + token.length);
    });
  };

  const submit = () =>
    start(async () => {
      setResult({});
      const r = await saveTemplate(template?.id ?? null, v);
      if (!r.ok || !r.id) {
        setResult({ error: r.error });
        return;
      }
      router.push(`/whatsapp/templates/${r.id}?saved=1`);
    });

  return (
    <form
      className="mx-auto grid w-full max-w-2xl items-start gap-4 md:gap-[18px] xl:max-w-[1040px] xl:grid-cols-[minmax(0,1fr)_320px] xl:gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="flex min-w-0 flex-col gap-4 md:gap-[18px] xl:gap-5">
        <InfoStrip icon={MessageSquareText}>{t("whatsapp.templates.form.intro")}</InfoStrip>

        <Panel title={t("whatsapp.templates.form.basics")}>
          <div className="grid gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="wt-name">{t("whatsapp.templates.form.name")}</Label>
              <Input id="wt-name" required minLength={3} maxLength={120} value={v.name} onChange={(e) => set({ name: e.target.value })} className="h-11 md:h-9" aria-describedby="wt-name-hint" />
              <p id="wt-name-hint" className="text-xs text-muted-foreground">{t("whatsapp.templates.form.nameHint")}</p>
            </div>
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm leading-none font-semibold">{t("whatsapp.templates.form.audience")}</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {AUDIENCES.map((a) => (
                  <label key={a} className={OPTION}>
                    <input type="radio" name="wt-audience" value={a} checked={v.audience === a} className="mt-0.5 size-5 shrink-0 accent-[#047B95]"
                      onChange={() => set({ audience: a as Audience, survey_project: a === "survey" ? v.survey_project : "", city_id: a === "all" ? "" : v.city_id })} />
                    <span>
                      <span className="font-semibold">{t(`whatsapp.templates.audiences.${a}`)}</span>
                      <span className="block text-xs text-muted-foreground">{t(`whatsapp.templates.audienceHints.${a}`)}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid gap-4 sm:grid-cols-2">
              {v.audience === "survey" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="wt-survey">{t("whatsapp.templates.form.survey")}</Label>
                  <NativeSelect id="wt-survey" value={v.survey_project} onChange={(e) => set({ survey_project: e.target.value })}>
                    <option value="">{t("whatsapp.templates.anySurvey")}</option>
                    {options.surveys.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
                  </NativeSelect>
                </div>
              ) : null}
              {v.audience !== "all" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="wt-city">{t("whatsapp.templates.form.city")}</Label>
                  <NativeSelect id="wt-city" value={v.city_id} onChange={(e) => set({ city_id: e.target.value })}>
                    <option value="">{t("whatsapp.templates.anyCity")}</option>
                    {options.cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </NativeSelect>
                </div>
              ) : null}
              <div className="space-y-1.5">
                <Label htmlFor="wt-language">{t("whatsapp.templates.form.language")}</Label>
                <NativeSelect id="wt-language" value={v.language} onChange={(e) => set({ language: e.target.value as "en" | "ar" })} aria-describedby="wt-language-hint">
                  {TEMPLATE_LANGUAGES.map((l) => <option key={l} value={l}>{t(`whatsapp.templates.languages.${l}`)}</option>)}
                </NativeSelect>
                <p id="wt-language-hint" className="text-xs text-muted-foreground">{t("whatsapp.templates.languageHint")}</p>
              </div>
            </div>
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm leading-none font-semibold">{t("whatsapp.templates.form.category")}</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {TEMPLATE_CATEGORIES.map((c) => (
                  <label key={c} className={OPTION}>
                    <input type="radio" name="wt-category" value={c} checked={v.category === c} className="mt-0.5 size-5 shrink-0 accent-[#047B95]"
                      onChange={() => set({ category: c, footer: c === "marketing" && !/stop/i.test(v.footer) ? STOP_FOOTER : v.footer })} />
                    <span>
                      <span className="font-semibold">{t(`whatsapp.templates.categories.${c}`)}</span>
                      <span className="block text-xs text-muted-foreground">{t(`whatsapp.templates.categoryHints.${c}`)}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
        </Panel>

        <Panel title={t("whatsapp.templates.form.message")}>
          <div className="grid gap-4">
            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-3">
                <Label htmlFor="wt-header">{t("whatsapp.templates.form.header")}</Label>
                <Count n={v.header.length} max={60} />
              </div>
              <Input id="wt-header" maxLength={60} value={v.header} onChange={(e) => set({ header: e.target.value })} className="h-11 md:h-9" aria-describedby="wt-header-hint" />
              <p id="wt-header-hint" className="text-xs text-muted-foreground">{t("whatsapp.templates.form.headerHint")}</p>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-3">
                <Label htmlFor="wt-body">{t("whatsapp.templates.form.body")}</Label>
                <Count n={v.body.length} max={1024} />
              </div>
              <textarea id="wt-body" ref={bodyRef} rows={7} maxLength={1024} required value={v.body} onChange={(e) => set({ body: e.target.value })}
                className={TEXTAREA} aria-describedby="wt-body-hint" />
              <p id="wt-body-hint" className="text-xs text-muted-foreground">{t("whatsapp.templates.form.bodyHint")}</p>
              <div className="flex flex-col gap-2 pt-1">
                <span className="text-[13px] font-semibold text-muted-foreground">{t("whatsapp.templates.form.insert")}</span>
                <div className="flex flex-wrap gap-1.5">
                  {vars.map((name) => (
                    <Button key={name} type="button" variant="outline" className="h-9 gap-1 rounded-full px-3 text-[13px] md:h-8" onClick={() => insert(name)}>
                      <Plus aria-hidden="true" className="size-3.5" />{t(`whatsapp.templates.vars.${name}` as MessageKey)}
                    </Button>
                  ))}
                </div>
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-3">
                <Label htmlFor="wt-footer">{t(v.category === "marketing" ? "whatsapp.templates.form.footer" : "whatsapp.templates.form.footerOptional")}</Label>
                <Count n={v.footer.length} max={60} />
              </div>
              <Input id="wt-footer" maxLength={60} value={v.footer} onChange={(e) => set({ footer: e.target.value })} className="h-11 md:h-9" aria-describedby="wt-footer-hint" />
              <p id="wt-footer-hint" className="text-xs text-muted-foreground">{t("whatsapp.templates.form.footerHint")}</p>
            </div>
            {problem ? <FormMessage error={t(whatsappErrorKey(problem))} /> : null}
          </div>
        </Panel>
      </div>

      <div className="flex flex-col gap-3 xl:sticky xl:top-[calc(var(--env-banner-h,0px)+80px)]">
        <section className={cn(CARD, PAD, "flex flex-col gap-4")}>
          <div className="flex flex-col gap-1">
            <p className="text-sm font-semibold text-muted-foreground">{t("whatsapp.templates.form.preview")}</p>
            <p className="text-[17px] leading-tight font-semibold break-words text-foreground">{v.name.trim() || "—"}</p>
            <p className="text-[13px] text-muted-foreground">
              {`${t(`whatsapp.templates.audiences.${v.audience}`)} · ${t(`whatsapp.templates.categories.${v.category}`)}`}
            </p>
          </div>
          <WhatsAppPreview header={v.header.trim() || null} body={v.body} footer={v.footer.trim() || null} />
          <p className="text-xs text-muted-foreground">{t("whatsapp.templates.form.previewNote")}</p>
          <div className="flex flex-col gap-2 border-t border-border/60 pt-4">
            <Button type="submit" disabled={pending || Boolean(problem) || v.name.trim().length < 3 || !v.body.trim()} className="h-11 w-full md:h-10">
              {pending ? t("whatsapp.templates.form.saving") : t("whatsapp.templates.form.save")}
            </Button>
            <Button type="button" variant="outline" disabled={pending} className="h-11 w-full md:h-10"
              onClick={() => { setV(template ? fromRow(template) : blank()); setResult({}); }}>
              {t("whatsapp.templates.form.reset")}
            </Button>
          </div>
        </section>
        <FormMessage error={result.error} />
      </div>
    </form>
  );
}
