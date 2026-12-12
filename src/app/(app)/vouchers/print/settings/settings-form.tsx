"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { QrCode, Save } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { InfoStrip } from "@/components/info-strip";
import { CARD, PAD, Panel } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { palette } from "@/lib/brand";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { LIMITS, qrUrl } from "@/lib/voucher-print";
import { savePrintSettings, type VoucherResult } from "@/server/vouchers/actions";
import type { PrintSettings } from "@/server/vouchers/print-queries";

const ADDRESS = /^https:\/\/[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:[0-9]{2,5})?$/;
const CHOICE =
  "flex cursor-pointer items-start gap-2.5 rounded-[10px] border border-border bg-card p-3 text-sm transition-colors hover:border-input has-checked:border-brand-highlight/55 has-checked:bg-brand-highlight/6 has-focus-visible:ring-3 has-focus-visible:ring-ring/50";

/** Print settings (V3, T-56): the QR web address in every printed QR code, and the default layout for new batches. */
export function PrintSettingsForm({ settings }: { settings: PrintSettings }) {
  const router = useRouter();
  const [url, setUrl] = useState(settings.qr_base_url ?? "");
  const [v, setV] = useState({ bleed_mm: String(settings.bleed_mm), safe_mm: String(settings.safe_mm), gap_mm: String(settings.gap_mm), crop_marks: settings.crop_marks });
  const [result, setResult] = useState<VoucherResult>({});
  const [pending, start] = useTransition();
  const clean = url.trim().toLowerCase().replace(/\/+$/, "");
  const urlOk = clean === "" || ADDRESS.test(clean);
  const nums = { bleed_mm: Number(v.bleed_mm), safe_mm: Number(v.safe_mm), gap_mm: Number(v.gap_mm) };
  const layoutOk = v.bleed_mm !== "" && v.safe_mm !== "" && v.gap_mm !== ""
    && nums.bleed_mm >= LIMITS.bleed[0] && nums.bleed_mm <= LIMITS.bleed[1] && nums.safe_mm >= LIMITS.safe[0] && nums.safe_mm <= LIMITS.safe[1]
    && nums.gap_mm >= LIMITS.gap[0] && nums.gap_mm <= LIMITS.gap[1];
  const field = (k: "bleed_mm" | "safe_mm" | "gap_mm", label: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={`ps-${k}`}>{label}</Label>
      <Input id={`ps-${k}`} type="number" step="0.5" inputMode="decimal" value={v[k]} onChange={(e) => setV((x) => ({ ...x, [k]: e.target.value }))} className="h-11 tabular-nums md:h-9" />
    </div>
  );

  return (
    <form
      className="mx-auto grid w-full max-w-2xl items-start gap-4 md:gap-[18px] xl:max-w-[1040px] xl:grid-cols-[minmax(0,1fr)_300px] xl:gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!urlOk || !layoutOk) return;
        start(async () => {
          const r = await savePrintSettings({ qr_base_url: clean, ...nums, crop_marks: v.crop_marks });
          setResult(r);
          if (r.ok) router.refresh();
        });
      }}
    >
      <div className="flex min-w-0 flex-col gap-4 md:gap-[18px] xl:gap-5">
        <InfoStrip icon={QrCode}>{t("vouchers.print.settings.intro")}</InfoStrip>
        <Panel title={t("vouchers.print.settings.addressSection")} description={t("vouchers.print.settings.addressBody", { example: qrUrl(clean && urlOk ? clean : "https://…", "…") })}>
          <div className="space-y-1.5">
            <Label htmlFor="ps-url">{t("vouchers.print.settings.address")}</Label>
            <Input id="ps-url" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" aria-describedby="ps-url-hint" className="h-11 md:h-9" />
            <p id="ps-url-hint" className={cn("text-xs", urlOk ? "text-muted-foreground" : "text-destructive")}>
              {urlOk ? t("vouchers.print.settings.addressHint") : t("vouchers.print.errors.address")}
            </p>
          </div>
        </Panel>
        <Panel title={t("vouchers.print.settings.layoutSection")} description={t("vouchers.print.settings.layoutBody")}>
          <div className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-3">
              {field("bleed_mm", t("vouchers.print.form.bleed"))}
              {field("safe_mm", t("vouchers.print.form.safe"))}
              {field("gap_mm", t("vouchers.print.form.gap"))}
            </div>
            <p className={cn("-mt-2 text-xs", layoutOk ? "text-muted-foreground" : "text-destructive")}>{layoutOk ? t("vouchers.print.form.layoutHint") : t("vouchers.print.errors.layout")}</p>
            <label className={cn(CHOICE, "sm:max-w-xs")}>
              <input type="checkbox" checked={v.crop_marks} onChange={(e) => setV((x) => ({ ...x, crop_marks: e.target.checked }))} className="mt-0.5 size-5 shrink-0 accent-[#047B95]" />
              <span className="font-semibold">{t("vouchers.print.form.cropMarks")}</span>
            </label>
          </div>
        </Panel>
      </div>
      <div className="flex flex-col gap-3 xl:sticky xl:top-[calc(var(--env-banner-h,0px)+80px)]">
        <section className={cn(CARD, PAD, "flex flex-col gap-4")}>
          <div className="flex flex-col gap-1">
            <p className="text-sm font-semibold text-muted-foreground">{t("vouchers.print.settings.summary")}</p>
            <p className="text-[17px] leading-snug font-semibold break-all text-foreground" style={clean && urlOk ? undefined : { color: palette.gray500 }}>
              {clean && urlOk ? clean : t("vouchers.print.settings.notSet")}
            </p>
          </div>
          <dl className="grid gap-2 border-t border-border/60 pt-4 text-[13px]">
            {([["vouchers.print.form.bleed", v.bleed_mm], ["vouchers.print.form.safe", v.safe_mm], ["vouchers.print.form.gap", v.gap_mm]] as const).map(([label, value]) => (
              <div key={label} className="flex justify-between gap-3">
                <dt className="text-muted-foreground">{t(label)}</dt>
                <dd className="text-right font-semibold tabular-nums">{value || "—"}</dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-col gap-2 border-t border-border/60 pt-4">
            <Button type="submit" disabled={pending || !urlOk || !layoutOk} className="h-11 w-full md:h-10"><Save aria-hidden="true" />{pending ? t("vouchers.saving") : t("vouchers.print.settings.save")}</Button>
            <Button type="button" variant="outline" disabled={pending} onClick={() => router.push("/vouchers/print")} className="h-11 w-full md:h-10">{t("vouchers.cancel")}</Button>
          </div>
        </section>
        <FormMessage error={result.error} notice={result.ok ? result.message : undefined} />
      </div>
    </form>
  );
}
