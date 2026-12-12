"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Copy } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { InfoStrip } from "@/components/info-strip";
import { CARD, PAD, Panel } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { palette } from "@/lib/brand";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { cardRanges, parseCardList } from "@/lib/voucher-print";
import { reprintCards, type VoucherResult } from "@/server/vouchers/actions";

/**
 * Reprint chosen cards of a batch (V3, T-56), laid out like New Sale. Same codes, QR codes and design; a reason is required.
 * The card numbers are checked here for a quick answer and again by the database.
 */
export function ReprintForm({ batchId, batchNo, campaign, seqs }: { batchId: string; batchNo: number; campaign: string; seqs: number[] }) {
  const router = useRouter();
  const [cards, setCards] = useState("");
  const [reason, setReason] = useState("");
  const [result, setResult] = useState<VoucherResult>({});
  const [pending, start] = useTransition();
  const inBatch = new Set(seqs);
  const list = cards.trim() ? parseCardList(cards) : null;
  const outside = list ? list.filter((s) => !inBatch.has(s)) : [];
  const ready = Boolean(list?.length) && outside.length === 0 && list!.length <= 2000 && reason.trim().length >= 5;

  return (
    <form
      className="mx-auto grid w-full max-w-2xl items-start gap-4 md:gap-[18px] xl:max-w-[1040px] xl:grid-cols-[minmax(0,1fr)_300px] xl:gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        start(async () => {
          const r = await reprintCards(batchId, cards, reason);
          setResult(r);
          if (r.ok && r.id) router.push(`/vouchers/print/${r.id}`);
        });
      }}
    >
      <div className="flex min-w-0 flex-col gap-4 md:gap-[18px] xl:gap-5">
        <InfoStrip icon={Copy}>{t("vouchers.print.reprint.intro", { n: batchNo })}</InfoStrip>
        <Panel title={t("vouchers.print.reprint.cardsSection")} description={t("vouchers.print.reprint.cardsBody")}>
          <div className="space-y-1.5">
            <Label htmlFor="rp-cards">{t("vouchers.print.reprint.cards")}</Label>
            <Input id="rp-cards" value={cards} onChange={(e) => setCards(e.target.value)} placeholder="5, 12-15" aria-describedby="rp-cards-hint" className="h-11 tabular-nums md:h-9" />
            <p id="rp-cards-hint" className={cn("text-xs", (cards.trim() && !list) || outside.length ? "text-destructive" : "text-muted-foreground")}>
              {cards.trim() && !list ? t("vouchers.print.errors.cardList")
                : outside.length ? t("vouchers.print.reprint.notInBatch", { list: cardRanges(outside) })
                : t("vouchers.print.reprint.inBatch", { n: batchNo }) + `: ${cardRanges(seqs)}`}
            </p>
          </div>
        </Panel>
        <Panel title={t("vouchers.print.reprint.reasonSection")} description={t("vouchers.print.reprint.reasonBody")}>
          <div className="space-y-1.5">
            <Label htmlFor="rp-reason">{t("vouchers.reason")}</Label>
            <Input id="rp-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder={t("vouchers.print.reprint.reasonHint")} className="h-11 md:h-9" />
          </div>
        </Panel>
      </div>

      <div className="flex flex-col gap-3 xl:sticky xl:top-[calc(var(--env-banner-h,0px)+80px)]">
        <section className={cn(CARD, PAD, "flex flex-col gap-4")}>
          <div className="flex flex-col gap-1">
            <p className="text-sm font-semibold text-muted-foreground">{t("vouchers.print.reprint.summary")}</p>
            <p className="text-[30px] leading-[1.1] font-semibold tracking-[-0.01em] text-foreground tabular-nums" style={list?.length && !outside.length ? undefined : { color: palette.gray500 }}>
              {list?.length && !outside.length ? list.length.toLocaleString("en-US") : "—"}
            </p>
            <p className="text-[13px] text-muted-foreground">{campaign}</p>
          </div>
          <dl className="grid gap-2 border-t border-border/60 pt-4 text-[13px]">
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{t("vouchers.print.col.batch")}</dt>
              <dd className="text-right font-semibold tabular-nums">#{batchNo}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{t("vouchers.print.reprint.cards")}</dt>
              <dd className="text-right font-semibold tabular-nums">{list?.length && !outside.length ? cardRanges(list) : "—"}</dd>
            </div>
          </dl>
          <div className="flex flex-col gap-2 border-t border-border/60 pt-4">
            <Button type="submit" disabled={pending || !ready} className="h-11 w-full md:h-10">
              <Copy aria-hidden="true" />{pending ? t("vouchers.print.form.generating") : t("vouchers.print.reprint.submit")}
            </Button>
            <Button type="button" variant="outline" disabled={pending} onClick={() => router.push(`/vouchers/print/${batchId}`)} className="h-11 w-full md:h-10">
              {t("vouchers.cancel")}
            </Button>
          </div>
        </section>
        <FormMessage error={result.error} />
        <p className="text-center text-xs text-muted-foreground">{t("vouchers.print.reprint.note")}</p>
      </div>
    </form>
  );
}
