"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Search } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { PILL } from "@/components/pill-select";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { OPT_OUT_REASONS } from "@/lib/whatsapp";
import { addOptOut, removeOptOut, type WhatsAppResult } from "@/server/whatsapp/actions";

const TOGGLE = cn(PILL, "cursor-pointer border-border bg-card has-checked:border-brand-highlight/55 has-checked:bg-brand-highlight/6 has-checked:font-semibold has-checked:text-brand-link");

/** Search by number (R9 search pill) and "Show removed too". A plain GET form, so the view can be shared. */
export function OptOutFilters({ q, removed }: { q: string; removed: boolean }) {
  const form = useRef<HTMLFormElement>(null);
  const submit = () => requestAnimationFrame(() => form.current?.requestSubmit());
  return (
    <form ref={form} action="/whatsapp/opt-outs" className="relative z-20 flex flex-wrap items-center gap-2">
      <div className={cn(PILL, "w-full pr-1 sm:w-72", q ? "border-brand-highlight/55 bg-brand-highlight/6" : "border-border bg-card")}>
        <label htmlFor="q" className="text-muted-foreground">{t("surveys.filter.search")}</label>
        <input id="q" name="q" defaultValue={q} maxLength={30} inputMode="tel" placeholder={t("whatsapp.optOuts.searchHint")}
          className="h-full min-w-0 flex-1 bg-transparent text-base font-semibold text-foreground outline-none placeholder:font-normal placeholder:text-muted-foreground md:text-[13.5px]" />
        <button type="submit" aria-label={t("surveys.filter.searchButton")}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
          <Search aria-hidden="true" className="size-4 stroke-2" />
        </button>
      </div>
      <label className={TOGGLE}>
        <input type="checkbox" name="removed" value="1" defaultChecked={removed} onChange={submit} className="size-3.5 accent-primary" />
        {t("whatsapp.optOuts.showRemoved")}
      </label>
      {q || removed ? (
        <Link href="/whatsapp/opt-outs" className="flex h-[34px] shrink-0 items-center rounded-lg px-2.5 text-[13.5px] font-semibold text-brand-link transition-colors hover:bg-muted">
          {t("sales.clearFilters")}
        </Link>
      ) : null}
    </form>
  );
}

const Line = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <div className="flex justify-between gap-3 py-0.5"><span className="text-muted-foreground">{label}</span><span className="text-right font-semibold">{value}</span></div>
);

/** Add an opt-out: number, reason and a note (needed for "Other"), with a summary before saving. */
export function AddOptOutDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState("");
  const [reason, setReason] = useState<string>("customer_asked");
  const [note, setNote] = useState("");
  const [result, setResult] = useState<WhatsAppResult>();
  const [pending, start] = useTransition();
  const ready = phone.replace(/\D/g, "").length >= 7 && (reason !== "other" || note.trim().length >= 3);
  return (
    <>
      <Button type="button" className="h-11 md:h-9" onClick={() => { setPhone(""); setReason("customer_asked"); setNote(""); setResult(undefined); setOpen(true); }}>
        <Plus aria-hidden="true" />{t("whatsapp.optOuts.add")}
      </Button>
      {open ? (
        <Dialog open onOpenChange={(o) => !o && !pending && setOpen(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="normal-case">{t("whatsapp.optOuts.addTitle")}</DialogTitle>
              <DialogDescription>{t("whatsapp.optOuts.addBody")}</DialogDescription>
            </DialogHeader>
            <div className="grid gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="oo-phone">{t("whatsapp.optOuts.phone")}</Label>
                <Input id="oo-phone" inputMode="tel" autoComplete="off" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="063 412 3456" className="h-11 tabular-nums md:h-9" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="oo-reason">{t("whatsapp.optOuts.reason")}</Label>
                <NativeSelect id="oo-reason" value={reason} onChange={(e) => setReason(e.target.value)}>
                  {OPT_OUT_REASONS.map((r) => <option key={r} value={r}>{t(`whatsapp.reasons.${r}`)}</option>)}
                </NativeSelect>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="oo-note">{t(reason === "other" ? "whatsapp.optOuts.noteNeeded" : "whatsapp.optOuts.note")}</Label>
                <Input id="oo-note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} className="h-11 md:h-9" />
              </div>
              <div className="rounded-[10px] border border-border bg-muted/50 p-3 text-[13px]">
                <Line label={t("whatsapp.optOuts.phone")} value={phone.trim() || "—"} />
                <Line label={t("whatsapp.optOuts.reason")} value={t(`whatsapp.reasons.${reason as "customer_asked"}`)} />
                <p className="mt-1.5 text-muted-foreground">{t("whatsapp.optOuts.addEffect")}</p>
              </div>
              {result?.error ? <FormMessage error={result.error} /> : null}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>{t("whatsapp.cancel")}</Button>
              <Button type="button" disabled={pending || !ready}
                onClick={() => start(async () => { const r = await addOptOut(phone, reason, note); setResult(r); if (r.ok) { setOpen(false); router.refresh(); } })}>
                {pending ? t("whatsapp.working") : t("whatsapp.optOuts.addConfirm")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

/** Remove an opt-out (Marketing Manager / Super Admin) with a reason; the record stays in the history. */
export function RemoveOptOutDialog({ id, phone, reason }: { id: string; phone: string; reason: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState("");
  const [result, setResult] = useState<WhatsAppResult>();
  const [pending, start] = useTransition();
  return (
    <>
      <Button type="button" variant="outline" className="h-11 md:h-8" onClick={() => { setWhy(""); setResult(undefined); setOpen(true); }}>
        {t("whatsapp.optOuts.remove")}
      </Button>
      {open ? (
        <Dialog open onOpenChange={(o) => !o && !pending && setOpen(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="normal-case">{t("whatsapp.optOuts.removeTitle")}</DialogTitle>
              <DialogDescription>{t("whatsapp.optOuts.removeBody")}</DialogDescription>
            </DialogHeader>
            <div className="rounded-[10px] border border-border bg-muted/50 p-3 text-[13px]">
              <Line label={t("whatsapp.optOuts.phone")} value={phone} />
              <Line label={t("whatsapp.optOuts.reason")} value={reason} />
            </div>
            <div className="grid gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="oo-why">{t("whatsapp.optOuts.removeReason")}</Label>
                <Input id="oo-why" value={why} maxLength={300} onChange={(e) => setWhy(e.target.value)} placeholder={t("whatsapp.optOuts.removeHint")} className="h-11 md:h-9" />
              </div>
              {result?.error ? <FormMessage error={result.error} /> : null}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>{t("whatsapp.cancel")}</Button>
              <Button type="button" variant="destructive" disabled={pending || why.trim().length < 5}
                onClick={() => start(async () => { const r = await removeOptOut(id, why); setResult(r); if (r.ok) { setOpen(false); router.refresh(); } })}>
                {pending ? t("whatsapp.working") : t("whatsapp.optOuts.removeConfirm")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}
