"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { Panel } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { t } from "@/lib/i18n";
import { saveVoucherType, type VoucherResult } from "@/server/vouchers/actions";

type Offer = { id: string; code: string; name: string; is_active: boolean };

const BOX = "flex h-11 cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm transition-colors hover:border-input has-checked:border-brand-highlight/55 has-checked:bg-brand-highlight/6 md:h-9";

/** "Pay 2 Months, Get 1 Month Free" → "pay_2_months_get_1_month_free" (the fixed code of a new offer). */
const codeOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(\d)/, "o_$1").slice(0, 40) || "offer";

function OfferRow({ offer }: { offer: Offer }) {
  const router = useRouter();
  const [name, setName] = useState(offer.name);
  const [active, setActive] = useState(offer.is_active);
  const [result, setResult] = useState<VoucherResult>();
  const [pending, start] = useTransition();
  return (
    <div className="grid gap-2 border-b border-border/60 py-3 first:pt-0 last:border-b-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-end sm:gap-4">
      <div className="space-y-1.5">
        <Label htmlFor={`offer-${offer.id}`}>{t("vouchers.offerName")}</Label>
        <Input id={`offer-${offer.id}`} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className="h-11 md:h-9" />
        <FormMessage error={result?.error} notice={result?.ok ? result.message : undefined} />
      </div>
      <label className={BOX}>
        <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="size-4 accent-[#047B95]" />
        {t("settings.active")}
      </label>
      <Button type="button" variant="outline" disabled={pending || name.trim().length < 2} className="h-11 md:h-9"
        onClick={() => start(async () => { const r = await saveVoucherType(offer.id, offer.code, name, active); setResult(r); if (r.ok) router.refresh(); })}>
        {pending ? t("settings.saving") : t("settings.save")}
      </Button>
    </div>
  );
}

/** Settings → Lists: the voucher offers campaigns choose from (Voucher Management V1, D-58). */
export function VoucherOffers({ offers }: { offers: Offer[] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [result, setResult] = useState<VoucherResult>();
  const [pending, start] = useTransition();
  return (
    <Panel title={t("vouchers.offersTitle")} description={t("vouchers.offersBody")}>
      <div>
        {offers.map((o) => <OfferRow key={o.id} offer={o} />)}
      </div>
      <div className="grid gap-2 border-t border-border/60 pt-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end sm:gap-4">
        <div className="space-y-1.5">
          <Label htmlFor="offer-new">{t("vouchers.newOffer")}</Label>
          <Input id="offer-new" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder={t("vouchers.newOfferHint")} className="h-11 md:h-9" />
          <FormMessage error={result?.error} notice={result?.ok ? result.message : undefined} />
        </div>
        <Button type="button" disabled={pending || name.trim().length < 2} className="h-11 md:h-9"
          onClick={() => start(async () => { const r = await saveVoucherType(null, codeOf(name), name, true); setResult(r); if (r.ok) { setName(""); router.refresh(); } })}>
          <Plus aria-hidden="true" />{t("vouchers.addOffer")}
        </Button>
      </div>
    </Panel>
  );
}
