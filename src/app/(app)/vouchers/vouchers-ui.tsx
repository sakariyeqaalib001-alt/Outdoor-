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
import { cancelHandout, increaseQuantity, revokeVoucher, takeBackVouchers, type VoucherResult } from "@/server/vouchers/actions";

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

/** One reason-confirmed correction: take back unused cards, cancel a wrong handout, or revoke a card (V2). */
export function ReasonDialog({ trigger, title, body, summary, confirm, destructive = false, extra, ready = true, act }: {
  trigger: (open: () => void) => React.ReactNode; title: string; body: string; summary: React.ReactNode; confirm: string; destructive?: boolean;
  extra?: React.ReactNode; ready?: boolean; act: (reason: string) => Promise<VoucherResult>;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [result, setResult] = useState<VoucherResult>();
  const [pending, start] = useTransition();
  return (
    <>
      {trigger(() => { setReason(""); setResult(undefined); setOpen(true); })}
      {open ? (
        <Dialog open onOpenChange={(o) => !o && !pending && setOpen(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="normal-case">{title}</DialogTitle>
              <DialogDescription>{body}</DialogDescription>
            </DialogHeader>
            <div className="rounded-[10px] border border-border bg-muted/50 p-3 text-[13px]">{summary}</div>
            <div className="grid gap-4">
              {extra}
              <div className="space-y-1.5">
                <Label htmlFor="vr-reason">{t("vouchers.reason")}</Label>
                <Input id="vr-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} className="h-11 md:h-9" />
              </div>
              {result?.error ? <FormMessage error={result.error} /> : null}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>{t("vouchers.cancel")}</Button>
              <Button type="button" variant={destructive ? "destructive" : "default"} disabled={pending || !ready || reason.trim().length < 5}
                onClick={() => start(async () => { const r = await act(reason); setResult(r); if (r.ok) { setOpen(false); router.refresh(); } })}>
                {pending ? t("vouchers.saving") : confirm}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

export const Line = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <div className="flex justify-between gap-3 py-0.5"><span className="text-muted-foreground">{label}</span><span className="text-right font-semibold">{value}</span></div>
);

/** Take back an agent's unused cards (latest first); they go back to stock. */
export function TakeBackDialog({ campaign, agent, name, holding }: { campaign: string; agent: string; name: string; holding: number }) {
  const [count, setCount] = useState(String(holding));
  const n = Number(count);
  return (
    <ReasonDialog
      trigger={(o) => <Button size="sm" variant="outline" onClick={o}>{t("vouchers.takeBack.button")}</Button>}
      title={t("vouchers.takeBack.title")}
      body={t("vouchers.takeBack.body")}
      summary={<><Line label={t("vouchers.alloc.agent")} value={name} /><Line label={t("vouchers.agents.holding")} value={fmt(holding)} /></>}
      extra={
        <div className="space-y-1.5">
          <Label htmlFor="vt-count">{t("vouchers.takeBack.count")}</Label>
          <Input id="vt-count" inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value.replace(/\D/g, "").slice(0, 5))} className="h-11 tabular-nums md:h-9" />
        </div>
      }
      ready={n >= 1 && n <= holding}
      confirm={t("vouchers.takeBack.confirm")}
      act={(reason) => takeBackVouchers(campaign, agent, n, reason)}
    />
  );
}

/** Cancel a handout to the wrong customer, before redemption: the card goes back to the agent. */
export function CancelHandoutDialog({ id, code, customer }: { id: string; code: string; customer: string }) {
  return (
    <ReasonDialog
      trigger={(o) => <Button size="sm" variant="outline" onClick={o}>{t("vouchers.cancelHandout.button")}</Button>}
      title={t("vouchers.cancelHandout.title")}
      body={t("vouchers.cancelHandout.body")}
      summary={<><Line label={t("vouchers.col.code")} value={<span className="font-mono">{code}</span>} /><Line label={t("vouchers.col.customer")} value={customer} /></>}
      confirm={t("vouchers.cancelHandout.confirm")}
      act={(reason) => cancelHandout(id, reason)}
    />
  );
}

/** Super Admin: revoke a lost or stolen card. It can never be used again. */
export function RevokeDialog({ id, code, status }: { id: string; code: string; status: string }) {
  return (
    <ReasonDialog
      trigger={(o) => <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={o}>{t("vouchers.revoke.button")}</Button>}
      title={t("vouchers.revoke.title")}
      body={t("vouchers.revoke.body")}
      summary={<><Line label={t("vouchers.col.code")} value={<span className="font-mono">{code}</span>} /><Line label={t("vouchers.col.status")} value={status} /></>}
      confirm={t("vouchers.revoke.confirm")}
      destructive
      act={(reason) => revokeVoucher(id, reason)}
    />
  );
}
