"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, TrendingUp } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { palette } from "@/lib/brand";
import { t } from "@/lib/i18n";
import { increaseQuantity, type VoucherResult } from "@/server/vouchers/actions";

const fmt = (n: number) => n.toLocaleString("en-US");

/** Raise the approved quantity (Super Admin): a new total and a reason; recorded, and the extra vouchers generated. */
export function IncreaseDialog({ id, approved }: { id: string; approved: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [result, setResult] = useState<VoucherResult>();
  const [pending, start] = useTransition();
  const n = Number(quantity);
  const adds = n > approved ? n - approved : 0;
  const ready = adds > 0 && n <= 50000 && reason.trim().length >= 5;
  return (
    <>
      <Button variant="outline" className="h-11 md:h-9" onClick={() => { setQuantity(""); setReason(""); setResult(undefined); setOpen(true); }}>
        <TrendingUp aria-hidden="true" />{t("vouchers.increase")}
      </Button>
      {open ? (
        <Dialog open onOpenChange={(o) => !o && !pending && setOpen(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="normal-case">{t("vouchers.increaseTitle")}</DialogTitle>
              <DialogDescription>{t("vouchers.increaseBody")}</DialogDescription>
            </DialogHeader>
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-[10px] border border-border bg-muted/50 p-3">
              <div className="flex flex-col gap-0.5">
                <span className="text-xs font-semibold text-muted-foreground">{t("vouchers.approvedNow")}</span>
                <span className="text-[22px] leading-tight font-semibold text-foreground tabular-nums">{fmt(approved)}</span>
              </div>
              <ArrowRight aria-hidden="true" className="size-4 text-muted-foreground" />
              <div className="flex flex-col gap-0.5 text-right">
                <span className="text-xs font-semibold text-muted-foreground">{t("vouchers.newTotal")}</span>
                <span className="text-[22px] leading-tight font-semibold text-foreground tabular-nums" style={adds ? undefined : { color: palette.gray500 }}>
                  {adds ? fmt(n) : "—"}
                </span>
              </div>
              <p className="col-span-3 border-t border-border/60 pt-2 text-[12.5px] text-muted-foreground">
                {adds ? t("vouchers.willAdd", { n: fmt(adds) }) : t("vouchers.mustBeHigher", { n: fmt(approved) })}
              </p>
            </div>
            <div className="grid gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="vi-qty">{t("vouchers.newTotal")}</Label>
                <Input id="vi-qty" inputMode="numeric" value={quantity} onChange={(e) => setQuantity(e.target.value.replace(/\D/g, "").slice(0, 5))} className="h-11 tabular-nums md:h-9" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="vi-reason">{t("vouchers.reason")}</Label>
                <Input id="vi-reason" value={reason} maxLength={500} placeholder={t("vouchers.reasonHint")} onChange={(e) => setReason(e.target.value)} className="h-11 md:h-9" />
              </div>
              {result?.error ? <FormMessage error={result.error} /> : null}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>{t("vouchers.cancel")}</Button>
              <Button type="button" disabled={pending || !ready}
                onClick={() => start(async () => { const r = await increaseQuantity(id, n, reason); setResult(r); if (r.ok) { setOpen(false); router.refresh(); } })}>
                {pending ? t("vouchers.saving") : t("vouchers.increaseConfirm")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}
