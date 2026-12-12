"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2 } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { CARD, PAD } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { redeemVoucher, type VoucherResult } from "@/server/vouchers/actions";
import { Line } from "../../vouchers-ui";

type Branch = { id: string; name: string; city: string };

/**
 * Redeem a valid voucher: the customer's phone must match the one it was given to. Branch users redeem at their own
 * branch; a Super Admin picks the branch. A short confirmation with a summary comes first (V4, D-58).
 */
export function RedeemForm({ voucher, code, customer, offer, myBranch, branches }: {
  voucher: string; code: string; customer: string; offer: string; myBranch: string | null; branches: Branch[];
}) {
  const router = useRouter();
  const [phone, setPhone] = useState("");
  const [branch, setBranch] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<VoucherResult>({});
  const [pending, start] = useTransition();
  const choose = branches.length > 0 || !myBranch;
  const branchName = choose ? branches.find((b) => b.id === branch)?.name : myBranch;
  const ready = phone.replace(/\D/g, "").length >= 7 && Boolean(branchName);

  const redeem = () =>
    start(async () => {
      const r = await redeemVoucher(voucher, phone, choose ? branch : null);
      setResult(r);
      setConfirming(false);
      if (r.ok) router.replace(`/vouchers/verify/${code}?done=1`);
    });

  if (result.ok) {
    return (
      <section className={cn(CARD, PAD, "flex flex-col gap-3")} role="status">
        <p className="flex items-center gap-2 text-base font-semibold text-foreground"><CheckCircle2 aria-hidden="true" className="size-5 text-primary" />{t("vouchers.redeem.doneTitle")}</p>
        <p className="text-[13.5px] text-muted-foreground">{result.message}</p>
        <Button asChild className="h-11 w-full md:h-10"><Link href="/vouchers/verify">{t("vouchers.verify.next")}</Link></Button>
      </section>
    );
  }

  return (
    <>
      <form
        className={cn(CARD, PAD, "flex flex-col gap-4")}
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) {
            setResult({});
            setConfirming(true);
          }
        }}
      >
        <div className="flex flex-col gap-1">
          <p className="text-sm font-semibold text-muted-foreground">{t("vouchers.redeem.title")}</p>
          <p className="text-[13px] text-muted-foreground">{t("vouchers.redeem.body")}</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="vr-phone">{t("vouchers.redeem.phone")}</Label>
          <Input id="vr-phone" inputMode="tel" autoComplete="off" value={phone} onChange={(e) => setPhone(e.target.value)}
            aria-describedby="vr-phone-hint" className="h-11 tabular-nums md:h-10" />
          <p id="vr-phone-hint" className="text-xs text-muted-foreground">{t("vouchers.redeem.phoneHint")}</p>
        </div>
        {choose ? (
          <div className="space-y-1.5">
            <Label htmlFor="vr-branch">{t("vouchers.verify.branch")}</Label>
            <NativeSelect id="vr-branch" value={branch} onChange={(e) => setBranch(e.target.value)}>
              <option value="">{t("sales.choose")}</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{`${b.name} · ${b.city}`}</option>)}
            </NativeSelect>
          </div>
        ) : (
          <p className="text-[13px]"><span className="text-muted-foreground">{t("vouchers.verify.branch")}: </span><span className="font-semibold">{myBranch}</span></p>
        )}
        <div className="flex flex-col gap-2 border-t border-border/60 pt-4">
          <Button type="submit" disabled={pending || !ready} className="h-11 w-full md:h-10">{t("vouchers.redeem.button")}</Button>
          <Button asChild type="button" variant="outline" className="h-11 w-full md:h-10"><Link href="/vouchers/verify">{t("vouchers.cancel")}</Link></Button>
        </div>
        {result.error ? <FormMessage error={result.error} /> : null}
      </form>

      {confirming ? (
        <Dialog open onOpenChange={(o) => !o && !pending && setConfirming(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="normal-case">{t("vouchers.redeem.confirmTitle")}</DialogTitle>
              <DialogDescription>{t("vouchers.redeem.confirmBody")}</DialogDescription>
            </DialogHeader>
            <div className="rounded-[10px] border border-border bg-muted/50 p-3 text-[13px]">
              <Line label={t("vouchers.col.code")} value={<span className="font-mono">{code}</span>} />
              <Line label={t("vouchers.col.customer")} value={customer} />
              <Line label={t("vouchers.form.offerLabel")} value={offer} />
              <Line label={t("vouchers.verify.branch")} value={branchName} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={pending} onClick={() => setConfirming(false)}>{t("vouchers.cancel")}</Button>
              <Button type="button" disabled={pending} onClick={redeem}>{pending ? t("vouchers.saving") : t("vouchers.redeem.confirm")}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}
