"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Ban, PackageCheck, Truck } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { t } from "@/lib/i18n";
import { markPrintBatch, type VoucherResult } from "@/server/vouchers/actions";
import { Line, ReasonDialog } from "../../vouchers-ui";

const fmt = (n: number) => n.toLocaleString("en-US");

/** Short confirmation with a summary box: mark sent, or mark printed with the quantity delivered (V3). */
function ConfirmDialog({ id, action, cards, campaign, batchNo }: { id: string; action: "sent" | "printed"; cards: number; campaign: string; batchNo: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState(String(cards));
  const [result, setResult] = useState<VoucherResult>();
  const [pending, start] = useTransition();
  const sent = action === "sent";
  const q = Number(qty);
  const ready = sent || (qty !== "" && Number.isInteger(q) && q >= 0 && q <= cards);
  return (
    <>
      <Button variant={sent ? "outline" : "default"} className="h-11 md:h-9" onClick={() => { setQty(String(cards)); setResult(undefined); setOpen(true); }}>
        {sent ? <Truck aria-hidden="true" /> : <PackageCheck aria-hidden="true" />}
        {t(sent ? "vouchers.print.batch.markSent" : "vouchers.print.batch.markPrinted")}
      </Button>
      {open ? (
        <Dialog open onOpenChange={(o) => !o && !pending && setOpen(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="normal-case">{t(sent ? "vouchers.print.batch.sentTitle" : "vouchers.print.batch.printedTitle")}</DialogTitle>
              <DialogDescription>{t(sent ? "vouchers.print.batch.sentBody" : "vouchers.print.batch.printedBody")}</DialogDescription>
            </DialogHeader>
            <div className="rounded-[10px] border border-border bg-muted/50 p-3 text-[13px]">
              <Line label={t("vouchers.print.col.batch")} value={`#${batchNo}`} />
              <Line label={t("vouchers.print.batch.campaign")} value={campaign} />
              <Line label={t("vouchers.print.col.cards")} value={fmt(cards)} />
            </div>
            {!sent ? (
              <div className="space-y-1.5">
                <Label htmlFor="pb-qty">{t("vouchers.print.batch.printedQty")}</Label>
                <Input id="pb-qty" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, "").slice(0, 5))} className="h-11 tabular-nums md:h-9" />
              </div>
            ) : null}
            {result?.error ? <FormMessage error={result.error} /> : null}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>{t("vouchers.cancel")}</Button>
              <Button type="button" disabled={pending || !ready}
                onClick={() => start(async () => { const r = await markPrintBatch(id, action, sent ? null : q, null); setResult(r); if (r.ok) { setOpen(false); router.refresh(); } })}>
                {pending ? t("vouchers.saving") : t(sent ? "vouchers.print.batch.sentConfirm" : "vouchers.print.batch.printedConfirm")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

export function MarkSentDialog(p: { id: string; cards: number; campaign: string; batchNo: number }) {
  return <ConfirmDialog {...p} action="sent" />;
}

export function MarkPrintedDialog(p: { id: string; cards: number; campaign: string; batchNo: number }) {
  return <ConfirmDialog {...p} action="printed" />;
}

/** Cancel a batch before it is printed (reason): its cards can go in a new batch. */
export function CancelBatchDialog({ id, cards, campaign, batchNo }: { id: string; cards: number; campaign: string; batchNo: number }) {
  return (
    <ReasonDialog
      trigger={(o) => <Button variant="outline" className="h-11 text-destructive md:h-9" onClick={o}><Ban aria-hidden="true" />{t("vouchers.print.batch.cancel")}</Button>}
      title={t("vouchers.print.batch.cancelTitle")}
      body={t("vouchers.print.batch.cancelBody")}
      summary={<><Line label={t("vouchers.print.col.batch")} value={`#${batchNo}`} /><Line label={t("vouchers.print.batch.campaign")} value={campaign} /><Line label={t("vouchers.print.col.cards")} value={fmt(cards)} /></>}
      confirm={t("vouchers.print.batch.cancelConfirm")}
      destructive
      act={(reason) => markPrintBatch(id, "cancel", null, reason)}
    />
  );
}
