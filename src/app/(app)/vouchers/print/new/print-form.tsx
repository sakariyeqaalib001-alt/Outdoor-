"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ExternalLink, Eye, ImagePlus, Printer, TriangleAlert } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { InfoStrip } from "@/components/info-strip";
import { CARD, PAD, Panel } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { palette } from "@/lib/brand";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  CARD_COLORS, CARD_FIELDS, LIMITS, sheetGrid, sheetsFor, TEMPLATES,
  type CardColor, type CardDesign, type CardField, type CardSize, type PrintLayout, type Template,
} from "@/lib/voucher-print";
import type { BatchInput } from "@/lib/voucher-print-input";
import { clearArtwork, countPrintCards, createPrintBatch } from "@/server/vouchers/actions";
import type { PrintCampaign, PrintSettings } from "@/server/vouchers/print-queries";

const CHOICE =
  "flex cursor-pointer items-start gap-2.5 rounded-[10px] border border-border bg-card p-3 text-sm transition-colors hover:border-input has-checked:border-brand-highlight/55 has-checked:bg-brand-highlight/6 has-focus-visible:ring-3 has-focus-visible:ring-ring/50 has-disabled:cursor-not-allowed has-disabled:opacity-60";
const RADIO = "mt-0.5 size-5 shrink-0 accent-[#047B95]";
const fmt = (n: number) => n.toLocaleString("en-US");
const MAX_BATCH = 2000;

/** A small drawing of each design, so the choice is visual (display only). */
function TemplateSketch({ template, color }: { template: Template; color: CardColor }) {
  const c = palette[color];
  return (
    <svg viewBox="0 0 85 55" aria-hidden="true" className="h-[46px] w-[71px] shrink-0 rounded-[3px] border border-border bg-white">
      {template === "ticket" ? (
        <>
          <rect x="0" y="0" width="18" height="55" fill={c} />
          <circle cx="18" cy="0" r="2.6" fill="#fff" />
          <circle cx="18" cy="55" r="2.6" fill="#fff" />
          <rect x="7.5" y="16" width="3" height="23" rx="1" fill="#fff" opacity="0.9" />
        </>
      ) : template === "form" ? (
        <>
          <rect x="0" y="0" width="31" height="55" fill={palette.black} />
          <rect x="4" y="5" width="14" height="8" rx="1" fill={palette.white} opacity="0.85" />
          <path d="M0 42 L0 45 L10 55 L13 55 Z" fill={c} />
          {[24, 30, 36, 42].map((y) => (
            <g key={y}><rect x="35" y={y} width="12" height="4" fill={c} /><rect x="48" y={y} width="33" height="4" fill={palette.gray100} /></g>
          ))}
        </>
      ) : (
        <>
          <defs>
            <linearGradient id={`art-${color}`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor={palette.purple500} /><stop offset="0.5" stopColor={palette.orange500} /><stop offset="1" stopColor={palette.pink500} />
            </linearGradient>
          </defs>
          <rect x="0" y="0" width="34" height="55" fill={`url(#art-${color})`} />
          <rect x="34" y="0" width="1" height="55" fill={c} />
        </>
      )}
      {template !== "form" ? (
        <>
          <rect x={template === "ticket" ? 22 : 38} y="5" width="14" height="8" rx="1" fill={palette.gray200} />
          <rect x={template === "ticket" ? 22 : 38} y="18" width="40" height="4.5" rx="1" fill={c} />
          <rect x={template === "ticket" ? 22 : 38} y="25" width="30" height="2.5" rx="1" fill={palette.gray300} />
          <rect x={template === "ticket" ? 22 : 38} y="44" width={template === "ticket" ? 58 : 43} height="0.8" fill={palette.gray300} />
        </>
      ) : (
        <rect x="35" y="7" width="40" height="5" rx="1" fill={c} />
      )}
    </svg>
  );
}

function NumberField({ id, label, value, onChange, min, max }: { id: string; label: string; value: number; onChange: (n: number) => void; min: number; max: number }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type="number" inputMode="decimal" step="0.5" min={min} max={max} value={Number.isFinite(value) ? value : ""}
        onChange={(e) => onChange(e.target.value === "" ? Number.NaN : Number(e.target.value))} className="h-11 tabular-nums md:h-9" />
    </div>
  );
}

const defaultDesign = (c?: PrintCampaign): CardDesign =>
  c?.last_design ?? { template: "ticket", color: "green900", fields: ["name", "phone", "city", "agent"], headline: c?.offer.slice(0, LIMITS.headline[1]) ?? "", description: "", back: true };

/**
 * New print batch (V3, D-58, T-56), laid out like New Sale: sections on the left, a sticky summary with the buttons on the
 * right. The preview (first sheet, marked PREVIEW) must match the current choices before the final batch can be made.
 */
export function PrintForm({ campaigns, settings, initialCampaign }: { campaigns: PrintCampaign[]; settings: PrintSettings; initialCampaign?: string }) {
  const router = useRouter();
  const first = campaigns.find((c) => c.campaign_id === initialCampaign) ?? campaigns[0];
  const [campaignId, setCampaignId] = useState(first?.campaign_id ?? "");
  const campaign = campaigns.find((c) => c.campaign_id === campaignId);
  const [personalised, setPersonalised] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [design, setDesign] = useState<CardDesign>(defaultDesign(first));
  const [layout, setLayout] = useState<PrintLayout>({ size: "iso", bleed_mm: settings.bleed_mm, safe_mm: settings.safe_mm, gap_mm: settings.gap_mm, crop_marks: settings.crop_marks });
  const [count, setCount] = useState<number | null>(null);
  const [preview, setPreview] = useState<{ url: string; key: string } | null>(null);
  const [message, setMessage] = useState<{ error?: string; notice?: string }>({});
  const [busy, setBusy] = useState<"" | "preview" | "upload">("");
  const [pending, start] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);

  const setD = (p: Partial<CardDesign>) => setDesign((d) => ({ ...d, ...p }));
  const setL = (p: Partial<PrintLayout>) => setLayout((l) => ({ ...l, ...p }));
  const fromN = from ? Number(from) : null;
  const toN = to ? Number(to) : null;

  const input: BatchInput = useMemo(
    () => ({ campaign_id: campaignId, personalised, from_seq: fromN, to_seq: toN, design: { ...design, headline: design.headline.trim(), description: design.description.trim() }, layout }),
    [campaignId, personalised, fromN, toN, design, layout],
  );
  const key = JSON.stringify(input);

  // how many cards the choice gives (asked from the database, a moment after the last change)
  useEffect(() => {
    if (!campaignId) return;
    let live = true;
    const timer = setTimeout(async () => {
      const r = await countPrintCards(campaignId, personalised, fromN, toN);
      if (live) setCount("total" in r ? r.total : null);
    }, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [campaignId, personalised, fromN, toN]);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);

  const grid = sheetGrid(layout);
  const layoutOk = [layout.bleed_mm, layout.safe_mm, layout.gap_mm].every(Number.isFinite)
    && layout.bleed_mm >= LIMITS.bleed[0] && layout.bleed_mm <= LIMITS.bleed[1] && layout.safe_mm >= LIMITS.safe[0] && layout.safe_mm <= LIMITS.safe[1]
    && layout.gap_mm >= LIMITS.gap[0] && layout.gap_mm <= LIMITS.gap[1] && grid.perSheet > 0;
  const designOk = design.headline.trim().length >= LIMITS.headline[0] && design.headline.trim().length <= LIMITS.headline[1] && design.description.trim().length <= LIMITS.description;
  const rangeOk = !(fromN && toN && fromN > toN);
  const n = count ?? 0;
  const ready = Boolean(campaign) && designOk && layoutOk && rangeOk && n > 0 && n <= MAX_BATCH;
  const previewFresh = preview?.key === key;
  const sheets = sheetsFor(Math.min(n, MAX_BATCH), grid.perSheet);

  const pickCampaign = (id: string) => {
    setCampaignId(id);
    setDesign(defaultDesign(campaigns.find((c) => c.campaign_id === id)));
    setFrom("");
    setTo("");
    setPreview(null);
    setMessage({});
  };

  const makePreview = async () => {
    setBusy("preview");
    setMessage({});
    try {
      const res = await fetch("/api/vouchers/print/preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: key });
      if (!res.ok) {
        setMessage({ error: ((await res.json().catch(() => ({}))) as { error?: string }).error ?? t("vouchers.print.form.previewFailed") });
        return;
      }
      const url = URL.createObjectURL(await res.blob());
      setPreview({ url, key });
      requestAnimationFrame(() => document.getElementById("print-preview")?.scrollIntoView({ behavior: "smooth", block: "start" }));
    } catch {
      setMessage({ error: t("vouchers.print.form.previewFailed") });
    } finally {
      setBusy("");
    }
  };

  const upload = async (file: File) => {
    if (!campaign) return;
    setBusy("upload");
    setMessage({});
    const body = new FormData();
    body.set("file", file);
    try {
      const res = await fetch(`/api/vouchers/artwork/${campaign.campaign_id}`, { method: "POST", body });
      const r = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      setMessage(res.ok ? { notice: r.message } : { error: r.error ?? t("vouchers.print.errors.upload") });
      if (res.ok) router.refresh();
    } finally {
      setBusy("");
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const generate = () =>
    start(async () => {
      const r = await createPrintBatch(input);
      if (r.ok && r.id) router.push(`/vouchers/print/${r.id}`);
      else setMessage({ error: r.error });
    });

  if (!campaigns.length) {
    return <InfoStrip icon={Printer}>{t("vouchers.print.form.noCampaigns")}</InfoStrip>;
  }

  return (
    <form
      className="mx-auto grid w-full max-w-2xl items-start gap-4 md:gap-[18px] xl:max-w-[1120px] xl:grid-cols-[minmax(0,1fr)_300px] xl:gap-5"
      onSubmit={(e) => { e.preventDefault(); if (ready && previewFresh && settings.qr_base_url) generate(); }}
    >
      <div className="flex min-w-0 flex-col gap-4 md:gap-[18px] xl:gap-5">
        <InfoStrip icon={Printer}>{t("vouchers.print.form.intro")}</InfoStrip>
        {!settings.qr_base_url ? (
          <InfoStrip icon={TriangleAlert} tone="warning">
            {t("vouchers.print.noAddress")}{" "}
            <Link href="/vouchers/print/settings" className="font-semibold text-brand-link underline-offset-4 hover:underline">{t("vouchers.print.setAddress")}</Link>
          </InfoStrip>
        ) : null}

        <Panel title={t("vouchers.print.form.campaignSection")} description={t("vouchers.print.form.campaignBody")}>
          <fieldset className="grid gap-2 sm:grid-cols-2">
            <legend className="sr-only">{t("vouchers.print.form.campaignSection")}</legend>
            {campaigns.map((c) => (
              <label key={c.campaign_id} className={CHOICE}>
                <input type="radio" name="campaign" checked={campaignId === c.campaign_id} onChange={() => pickCampaign(c.campaign_id)} className={RADIO} />
                <span className="min-w-0">
                  <span className="block font-semibold">{c.name}</span>
                  <span className="block text-xs text-muted-foreground">{t("vouchers.print.form.campaignLine", { offer: c.offer, printed: fmt(c.printed), total: fmt(c.generated) })}</span>
                </span>
              </label>
            ))}
          </fieldset>
        </Panel>

        <Panel title={t("vouchers.print.form.cardsSection")}>
          <div className="grid gap-4">
            <fieldset className="grid gap-2 sm:grid-cols-2">
              <legend className="sr-only">{t("vouchers.print.col.type")}</legend>
              {([false, true] as const).map((p) => (
                <label key={String(p)} className={CHOICE}>
                  <input type="radio" name="personalised" checked={personalised === p} onChange={() => setPersonalised(p)} className={RADIO} />
                  <span>
                    <span className="font-semibold">{t(p ? "vouchers.print.form.personal" : "vouchers.print.form.blank")}</span>
                    <span className="block text-xs text-muted-foreground">{t(p ? "vouchers.print.form.personalHint" : "vouchers.print.form.blankHint")}</span>
                    <span className="mt-1 block text-xs font-semibold text-foreground tabular-nums">
                      {t(p ? "vouchers.print.form.personalReady" : "vouchers.print.form.blankReady", { n: fmt((p ? campaign?.personal_ready : campaign?.blank_ready) ?? 0) })}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="pb-from">{t("vouchers.print.form.from")}</Label>
                <Input id="pb-from" inputMode="numeric" value={from} onChange={(e) => setFrom(e.target.value.replace(/\D/g, "").slice(0, 5))} placeholder="1" className="h-11 tabular-nums md:h-9" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pb-to">{t("vouchers.print.form.to")}</Label>
                <Input id="pb-to" inputMode="numeric" value={to} onChange={(e) => setTo(e.target.value.replace(/\D/g, "").slice(0, 5))} placeholder={campaign ? String(campaign.generated) : ""} className="h-11 tabular-nums md:h-9" />
              </div>
            </div>
            <p className={cn("text-xs", !rangeOk || n === 0 || n > MAX_BATCH ? "text-destructive" : "text-muted-foreground")} aria-live="polite">
              {!rangeOk ? t("vouchers.print.errors.range")
                : count === null ? "\u00a0"
                : n > MAX_BATCH ? t("vouchers.print.form.tooMany")
                : n === 0 ? t("vouchers.print.form.matchingNone")
                : n === 1 ? t("vouchers.print.form.matchingOne")
                : t("vouchers.print.form.matching", { n: fmt(n) })}
            </p>
            <p className="-mt-2 text-xs text-muted-foreground">{t("vouchers.print.form.rangeHint")}</p>
          </div>
        </Panel>

        <Panel title={t("vouchers.print.form.designSection")} description={t("vouchers.print.form.designBody")}>
          <div className="grid gap-5">
            <fieldset className="grid gap-2 md:grid-cols-3">
              <legend className="sr-only">{t("vouchers.print.form.designSection")}</legend>
              {TEMPLATES.map((tp) => (
                <label key={tp} className={cn(CHOICE, "flex-col")}>
                  <span className="flex w-full items-center gap-2.5">
                    <input type="radio" name="template" checked={design.template === tp} onChange={() => setD({ template: tp })} className={RADIO} />
                    <span className="font-semibold">{t(`vouchers.print.templates.${tp}`)}</span>
                    <span className="ml-auto"><TemplateSketch template={tp} color={design.color} /></span>
                  </span>
                  <span className="block text-xs text-muted-foreground">{t(`vouchers.print.templateHints.${tp}`)}</span>
                </label>
              ))}
            </fieldset>
            <fieldset className="space-y-2">
              <legend className="mb-1.5 text-sm font-semibold">{t("vouchers.print.form.colorLabel")}</legend>
              <div className="flex flex-wrap gap-2">
                {CARD_COLORS.map((c) => (
                  <label key={c} className={cn(CHOICE, "items-center p-2 pr-3")}>
                    <input type="radio" name="color" checked={design.color === c} onChange={() => setD({ color: c })} className="sr-only" />
                    <span aria-hidden="true" className="size-6 rounded-full border border-black/10" style={{ background: palette[c] }} />
                    <span className="text-[13px] font-semibold">{t(`vouchers.print.colors.${c}`)}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="pb-headline">{t("vouchers.print.form.headline")}</Label>
                <Input id="pb-headline" value={design.headline} maxLength={LIMITS.headline[1]} onChange={(e) => setD({ headline: e.target.value })} aria-describedby="pb-headline-hint" className="h-11 md:h-9" />
                <p id="pb-headline-hint" className="text-xs text-muted-foreground">{t("vouchers.print.form.headlineHint")}</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pb-desc">{t("vouchers.print.form.description")}</Label>
                <textarea id="pb-desc" rows={2} value={design.description} maxLength={LIMITS.description} onChange={(e) => setD({ description: e.target.value })}
                  aria-describedby="pb-desc-hint"
                  className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50" />
                <p id="pb-desc-hint" className="text-xs text-muted-foreground">{t("vouchers.print.form.descriptionHint")} {design.description.length}/{LIMITS.description}</p>
              </div>
            </div>
            {design.template === "artwork" && campaign ? (
              <div className="flex flex-col gap-2 rounded-[10px] border border-dashed border-border p-3">
                <p className="text-sm font-semibold">{t("vouchers.print.form.artwork")}</p>
                <p className="text-xs text-muted-foreground">{t(campaign.artwork_path ? "vouchers.print.form.artworkSet" : "vouchers.print.form.artworkNone")} {t("vouchers.print.form.artworkHint")}</p>
                <div className="flex flex-wrap gap-2">
                  <input ref={fileRef} type="file" accept="image/png,image/jpeg" className="sr-only" id="pb-artwork"
                    onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); }} />
                  <Button type="button" variant="outline" className="h-11 md:h-9" disabled={busy !== ""} onClick={() => fileRef.current?.click()}>
                    <ImagePlus aria-hidden="true" />{busy === "upload" ? t("vouchers.print.form.uploading") : t(campaign.artwork_path ? "vouchers.print.form.replace" : "vouchers.print.form.upload")}
                  </Button>
                  {campaign.artwork_path ? (
                    <Button type="button" variant="ghost" className="h-11 md:h-9" disabled={busy !== "" || pending}
                      onClick={() => start(async () => { const r = await clearArtwork(campaign.campaign_id); setMessage(r.ok ? { notice: r.message } : { error: r.error }); router.refresh(); })}>
                      {t("vouchers.print.form.removeArtwork")}
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        </Panel>

        <Panel title={t("vouchers.print.form.fieldsSection")} description={t("vouchers.print.form.fieldsBody")}>
          <fieldset className="grid gap-2 sm:grid-cols-2">
            <legend className="sr-only">{t("vouchers.print.form.fieldsSection")}</legend>
            {CARD_FIELDS.map((f: CardField) => (
              <label key={f} className={CHOICE}>
                <input type="checkbox" checked={design.fields.includes(f)} className={RADIO}
                  onChange={(e) => setD({ fields: e.target.checked ? CARD_FIELDS.filter((x) => x === f || design.fields.includes(x)) : design.fields.filter((x) => x !== f) })} />
                <span className="font-semibold">{t(`vouchers.print.fields.${f}`)}</span>
              </label>
            ))}
          </fieldset>
        </Panel>

        <Panel title={t("vouchers.print.form.sizeSection")} description={t("vouchers.print.form.sizeBody")}>
          <div className="grid gap-4">
            <fieldset className="grid gap-2 sm:grid-cols-2">
              <legend className="sr-only">{t("vouchers.print.form.size")}</legend>
              {(["iso", "us"] as CardSize[]).map((s) => (
                <label key={s} className={CHOICE}>
                  <input type="radio" name="size" checked={layout.size === s} onChange={() => setL({ size: s })} className={RADIO} />
                  <span>
                    <span className="font-semibold">{t(`vouchers.print.sizeNames.${s}`)}</span>
                    <span className="block text-xs text-muted-foreground">{t(`vouchers.print.sizeHints.${s}`)}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <div className="grid gap-4 sm:grid-cols-3">
              <NumberField id="pb-bleed" label={t("vouchers.print.form.bleed")} value={layout.bleed_mm} min={LIMITS.bleed[0]} max={LIMITS.bleed[1]} onChange={(v) => setL({ bleed_mm: v })} />
              <NumberField id="pb-safe" label={t("vouchers.print.form.safe")} value={layout.safe_mm} min={LIMITS.safe[0]} max={LIMITS.safe[1]} onChange={(v) => setL({ safe_mm: v })} />
              <NumberField id="pb-gap" label={t("vouchers.print.form.gap")} value={layout.gap_mm} min={LIMITS.gap[0]} max={LIMITS.gap[1]} onChange={(v) => setL({ gap_mm: v })} />
            </div>
            <p className={cn("-mt-2 text-xs", layoutOk ? "text-muted-foreground" : "text-destructive")}>{layoutOk ? t("vouchers.print.form.layoutHint") : t("vouchers.print.errors.layout")}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className={CHOICE}>
                <input type="checkbox" checked={layout.crop_marks} onChange={(e) => setL({ crop_marks: e.target.checked })} className={RADIO} />
                <span className="font-semibold">{t("vouchers.print.form.cropMarks")}</span>
              </label>
              <label className={CHOICE}>
                <input type="checkbox" checked={design.back} onChange={(e) => setD({ back: e.target.checked })} className={RADIO} />
                <span className="font-semibold">{t("vouchers.print.form.back")}</span>
              </label>
            </div>
          </div>
        </Panel>

        {preview ? (
          <Panel title={t("vouchers.print.form.previewTitle")} description={t("vouchers.print.form.previewBody")}
            action={<a href={preview.url} target="_blank" rel="noopener" className="flex items-center gap-1 text-[13px] font-semibold text-brand-link underline-offset-4 hover:underline"><ExternalLink aria-hidden="true" className="size-3.5" />{t("vouchers.print.form.openPreview")}</a>}>
            <div id="print-preview" className="scroll-mt-24">
              {!settings.qr_base_url ? <p className="mb-2 text-xs text-muted-foreground">{t("vouchers.print.form.previewNoAddress")}</p> : null}
              {!previewFresh ? <p className="mb-2 text-xs font-semibold text-destructive">{t("vouchers.print.form.needPreview")}</p> : null}
              <iframe title={t("vouchers.print.form.previewTitle")} src={preview.url} className="h-[640px] w-full rounded-[10px] border border-border bg-muted md:h-[760px]" />
            </div>
          </Panel>
        ) : null}
      </div>

      <div className="flex flex-col gap-3 xl:sticky xl:top-[calc(var(--env-banner-h,0px)+80px)]">
        <section className={cn(CARD, PAD, "flex flex-col gap-4")}>
          <div className="flex flex-col gap-1">
            <p className="text-sm font-semibold text-muted-foreground">{t("vouchers.print.form.summary")}</p>
            <p className="text-[30px] leading-[1.1] font-semibold tracking-[-0.01em] text-foreground tabular-nums" style={n ? undefined : { color: palette.gray500 }}>
              {count === null ? "—" : fmt(n)}
            </p>
            {campaign ? <p className="text-[13px] text-muted-foreground">{campaign.name}</p> : null}
          </div>
          <dl className="grid gap-2 border-t border-border/60 pt-4 text-[13px]">
            {([
              ["vouchers.print.col.type", t(personalised ? "vouchers.print.types.personalised" : "vouchers.print.types.blank")],
              ["vouchers.print.form.design", `${t(`vouchers.print.templates.${design.template}`)} · ${t(`vouchers.print.colors.${design.color}`)}`],
              ["vouchers.print.form.size", t(`vouchers.print.sizes.${layout.size}`)],
              ["vouchers.print.form.perSheet", layoutOk ? fmt(grid.perSheet) : "—"],
              ["vouchers.print.form.sheets", layoutOk && n ? fmt(sheets) : "—"],
              ["vouchers.print.form.pages", layoutOk && n ? fmt(sheets * (design.back ? 2 : 1)) : "—"],
            ] as const).map(([label, value]) => (
              <div key={label} className="flex justify-between gap-3">
                <dt className="text-muted-foreground">{t(label)}</dt>
                <dd className="text-right font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-col gap-2 border-t border-border/60 pt-4">
            <Button type="button" variant={previewFresh ? "outline" : "default"} disabled={!ready || busy !== "" || pending} onClick={makePreview} className="h-11 w-full md:h-10">
              <Eye aria-hidden="true" />{busy === "preview" ? t("vouchers.print.form.previewing") : t("vouchers.print.form.preview")}
            </Button>
            <Button type="submit" disabled={!ready || !previewFresh || !settings.qr_base_url || pending || busy !== ""} className="h-11 w-full md:h-10">
              <Printer aria-hidden="true" />{pending ? t("vouchers.print.form.generating") : t("vouchers.print.form.generate")}
            </Button>
            <Button type="button" variant="outline" disabled={pending} onClick={() => router.push("/vouchers/print")} className="h-11 w-full md:h-10">
              {t("vouchers.cancel")}
            </Button>
          </div>
          {ready && !previewFresh ? <p className="text-xs text-muted-foreground">{t("vouchers.print.form.needPreview")}</p> : null}
          {ready && previewFresh && !settings.qr_base_url ? <p className="text-xs text-destructive">{t("vouchers.print.form.noAddress")}</p> : null}
        </section>
        <FormMessage error={message.error} notice={message.notice} />
        <p className="text-center text-xs text-muted-foreground">{t("vouchers.print.form.note")}</p>
      </div>
    </form>
  );
}
