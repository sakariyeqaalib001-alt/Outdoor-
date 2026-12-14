"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Ticket } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { InfoStrip } from "@/components/info-strip";
import { CARD, PAD, Panel } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { palette } from "@/lib/brand";
import { formatDateOnly } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { giveVoucher, type VoucherResult } from "@/server/vouchers/actions";
import { WhatsAppConsentBox } from "@/components/whatsapp-consent";

export type HeldCard = { code: string; seq: number; campaign: string; offer: string; customerType: string; expiry: string };
type City = { id: string; name: string };

/** "sg7kq4mx2phd" → "SG-7KQ4M-X2PHD" while typing, so it matches the printed card. */
function formatCode(input: string) {
  const s = input.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
  return [s.slice(0, 2), s.slice(2, 7), s.slice(7, 12)].filter(Boolean).join("-");
}

/** Hand one of my cards to a customer (V2, D-58). Laid out like New Sale. */
export function GiveForm({ cards, cities, myCity }: { cards: HeldCard[]; cities: City[]; myCity: string | null }) {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [city, setCity] = useState(myCity ?? "");
  const [consent, setConsent] = useState(false);
  const [result, setResult] = useState<VoucherResult>({});
  const [pending, start] = useTransition();

  const card = cards.find((c) => c.code === code);
  const complete = code.length === 14;
  const ready = Boolean(card) && name.trim().length >= 2 && phone.replace(/\D/g, "").length >= 7 && Boolean(city);

  const submit = () =>
    start(async () => {
      const r = await giveVoucher(code, name, phone, city, consent);
      setResult(r);
      if (r.ok) {
        setCode("");
        setName("");
        setPhone("");
        setConsent(false);
        router.refresh();
      }
    });

  return (
    <form
      className="mx-auto grid w-full max-w-2xl items-start gap-4 md:gap-[18px] xl:max-w-[1040px] xl:grid-cols-[minmax(0,1fr)_300px] xl:gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) submit();
      }}
    >
      <div className="flex min-w-0 flex-col gap-4 md:gap-[18px] xl:gap-5">
        <InfoStrip icon={Ticket}>{t("vouchers.give.intro")}</InfoStrip>

        <Panel title={t("vouchers.give.cardSection")} description={t("vouchers.give.cardBody", { n: cards.length })}>
          <div className="space-y-1.5">
            <Label htmlFor="vg-code">{t("vouchers.col.code")}</Label>
            <Input id="vg-code" list="vg-codes" autoComplete="off" spellCheck={false} value={code} placeholder="SG-XXXXX-XXXXX"
              onChange={(e) => setCode(formatCode(e.target.value))} aria-describedby="vg-code-hint"
              className="h-11 font-mono font-semibold tracking-wide uppercase md:h-9" />
            <datalist id="vg-codes">
              {cards.map((c) => <option key={c.code} value={c.code}>{`#${c.seq} · ${c.campaign}`}</option>)}
            </datalist>
            <p id="vg-code-hint" className={cn("text-xs", complete && !card ? "text-destructive" : "text-muted-foreground")}>
              {complete && !card ? t("vouchers.give.notYours") : card ? t("vouchers.give.cardFound", { n: card.seq, campaign: card.campaign }) : t("vouchers.give.codeHint")}
            </p>
          </div>
        </Panel>

        <Panel title={t("vouchers.give.customerSection")} description={t("vouchers.give.customerBody")}>
          <div className="grid gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="vg-name">{t("vouchers.give.name")}</Label>
              <Input id="vg-name" autoComplete="off" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} className="h-11 md:h-9" />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="vg-phone">{t("vouchers.give.phone")}</Label>
                <Input id="vg-phone" inputMode="tel" autoComplete="off" value={phone} onChange={(e) => setPhone(e.target.value)}
                  aria-describedby="vg-phone-hint" className="h-11 tabular-nums md:h-9" />
                <p id="vg-phone-hint" className="text-xs text-muted-foreground">{t("vouchers.give.phoneHint")}</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="vg-city">{t("vouchers.give.city")}</Label>
                <NativeSelect id="vg-city" value={city} onChange={(e) => setCity(e.target.value)}>
                  <option value="">{t("sales.choose")}</option>
                  {cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </NativeSelect>
              </div>
            </div>
            <WhatsAppConsentBox id="vg-whatsapp" checked={consent} onChange={setConsent} />
          </div>
        </Panel>
      </div>

      <div className="flex flex-col gap-3 xl:sticky xl:top-[calc(var(--env-banner-h,0px)+80px)]">
        <section className={cn(CARD, PAD, "flex flex-col gap-4")}>
          <div className="flex flex-col gap-1">
            <p className="text-sm font-semibold text-muted-foreground">{t("vouchers.give.summary")}</p>
            <p className="font-mono text-[22px] leading-[1.15] font-semibold tracking-wide text-foreground" style={card ? undefined : { color: palette.gray500 }}>
              {card ? card.code : "SG-·····-·····"}
            </p>
          </div>
          <dl className="grid gap-2 border-t border-border/60 pt-4 text-[13px]">
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{t("vouchers.give.campaign")}</dt>
              <dd className="text-right font-semibold">{card?.campaign ?? "—"}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{t("vouchers.form.offerLabel")}</dt>
              <dd className="text-right font-semibold">{card?.offer ?? "—"}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{t("vouchers.form.forLabel")}</dt>
              <dd className="text-right font-semibold">{card ? t(`vouchers.customerTypes.${card.customerType as "all"}`) : "—"}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{t("vouchers.alloc.validUntil")}</dt>
              <dd className="text-right font-semibold tabular-nums">{card ? formatDateOnly(card.expiry) : "—"}</dd>
            </div>
          </dl>
          <div className="flex flex-col gap-2 border-t border-border/60 pt-4">
            <Button type="submit" disabled={pending || !ready} className="h-11 w-full md:h-10">{pending ? t("vouchers.saving") : t("vouchers.give.submit")}</Button>
            <Button type="button" variant="outline" disabled={pending} onClick={() => router.push("/vouchers/mine")} className="h-11 w-full md:h-10">
              {t("vouchers.give.toMine")}
            </Button>
          </div>
        </section>
        <FormMessage error={result.error} notice={result.ok ? result.message : undefined} />
        <p className="text-center text-xs text-muted-foreground">{t("vouchers.give.note")}</p>
      </div>
    </form>
  );
}
