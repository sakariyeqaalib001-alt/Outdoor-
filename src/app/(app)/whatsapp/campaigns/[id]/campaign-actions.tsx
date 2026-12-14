"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Ban, Check, Copy, FlaskConical, Pause, Pencil, Play, Send, X, Zap } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { t, type MessageKey } from "@/lib/i18n";
import type { CampaignStatus } from "@/lib/whatsapp-campaigns";
import {
  approveCampaign, cancelCampaign, duplicateCampaign, pauseCampaign, rejectCampaign, resumeCampaign, sendNow, sendTest, submitCampaign, type CampaignResult,
} from "@/server/whatsapp/campaign-actions";

const Line = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <div className="flex justify-between gap-3 py-0.5"><span className="text-muted-foreground">{label}</span><span className="text-right font-semibold">{value}</span></div>
);

type Kind = "submit" | "approve" | "reject" | "cancel";
const NEEDS_REASON: Kind[] = ["reject", "cancel"];

/**
 * The campaign's buttons (W4, W5): Edit · Submit · Approve · Reject · Pause · Resume · Send Now · Send a Test · Cancel ·
 * Duplicate. Submit, Approve, Reject and Cancel ask first, with a summary.
 */
export function CampaignActions({ id, status, canEdit, canDecide, canSend, summary }: {
  id: string; status: CampaignStatus; canEdit: boolean; canDecide: boolean; canSend: boolean;
  summary: { name: string; audience: string; template: string; people: string; when: string };
}) {
  const router = useRouter();
  const [open, setOpen] = useState<Kind>();
  const [reason, setReason] = useState("");
  const [result, setResult] = useState<CampaignResult>();
  const [pending, start] = useTransition();
  const editable = status === "draft" || status === "rejected";
  const cancellable = status !== "cancelled" && status !== "completed";
  const running = status === "approved" || status === "sending";
  const started = status === "sending" || status === "paused";

  const run = (fn: () => Promise<CampaignResult>, goTo?: (r: CampaignResult) => string | null) =>
    start(async () => {
      const r = await fn();
      setResult(r);
      if (r.ok) {
        setOpen(undefined);
        setReason("");
      }
      const next = r.ok && goTo ? goTo(r) : null;
      if (next) router.push(next);
      else router.refresh();
    });
  const confirm = () => {
    if (open === "submit") run(() => submitCampaign(id));
    if (open === "approve") run(() => approveCampaign(id));
    if (open === "reject") run(() => rejectCampaign(id, reason));
    if (open === "cancel") run(() => cancelCampaign(id, reason));
  };
  const show = (k: Kind) => { setResult(undefined); setReason(""); setOpen(k); };

  return (
    <div className="flex flex-col gap-3 border-t border-border/60 pt-4">
      <div className="flex flex-wrap items-center gap-2">
        {status === "pending" && canDecide ? (
          <>
            <Button type="button" disabled={pending} className="h-11 md:h-9" onClick={() => show("approve")}><Check aria-hidden="true" />{t("whatsapp.campaigns.page.approve")}</Button>
            <Button type="button" variant="outline" disabled={pending} className="h-11 md:h-9" onClick={() => show("reject")}><X aria-hidden="true" />{t("whatsapp.campaigns.page.reject")}</Button>
          </>
        ) : null}
        {editable && canEdit ? (
          <>
            <Button asChild variant="outline" className="h-11 md:h-9"><Link href={`/whatsapp/campaigns/${id}/edit`}><Pencil aria-hidden="true" />{t("whatsapp.campaigns.page.edit")}</Link></Button>
            <Button type="button" disabled={pending} className="h-11 md:h-9" onClick={() => show("submit")}><Send aria-hidden="true" />{t("whatsapp.campaigns.page.submit")}</Button>
          </>
        ) : null}
        {canEdit && running ? (
          <>
            <Button type="button" disabled={pending || !canSend} className="h-11 md:h-9" onClick={() => run(() => sendNow(id))}><Zap aria-hidden="true" />{t("whatsapp.campaigns.page.sendNow")}</Button>
            <Button type="button" variant="outline" disabled={pending} className="h-11 md:h-9" onClick={() => run(() => pauseCampaign(id))}><Pause aria-hidden="true" />{t("whatsapp.campaigns.page.pause")}</Button>
          </>
        ) : null}
        {canEdit && status === "paused" ? (
          <Button type="button" disabled={pending} className="h-11 md:h-9" onClick={() => run(() => resumeCampaign(id))}><Play aria-hidden="true" />{t("whatsapp.campaigns.page.resume")}</Button>
        ) : null}
        {canEdit && status !== "cancelled" && status !== "completed" ? (
          <Button type="button" variant="outline" disabled={pending || !canSend} className="h-11 md:h-9" onClick={() => run(() => sendTest(id))}>
            <FlaskConical aria-hidden="true" />{t("whatsapp.campaigns.page.sendTest")}
          </Button>
        ) : null}
        {canEdit && status !== "draft" ? (
          <Button type="button" variant="outline" disabled={pending} className="h-11 md:h-9"
            onClick={() => run(() => duplicateCampaign(id), (r) => (r.id ? `/whatsapp/campaigns/${r.id}/edit` : null))}>
            <Copy aria-hidden="true" />{t("whatsapp.campaigns.page.duplicate")}
          </Button>
        ) : null}
        {canEdit && cancellable ? (
          <Button type="button" variant="outline" disabled={pending} className="h-11 text-destructive md:h-9" onClick={() => show("cancel")}>
            <Ban aria-hidden="true" />{t(started ? "whatsapp.campaigns.page.cancelRest" : "whatsapp.campaigns.page.cancel")}
          </Button>
        ) : null}
      </div>
      {!canSend && canEdit && status !== "cancelled" && status !== "completed" ? <p className="text-xs text-muted-foreground">{t("whatsapp.campaigns.page.notConnected")}</p> : null}
      <FormMessage error={open ? undefined : result?.error} notice={result?.ok ? result.message : undefined} />

      {open ? (
        <Dialog open onOpenChange={(o) => !o && !pending && setOpen(undefined)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="normal-case">{t(`whatsapp.campaigns.confirm.${open}.title` as MessageKey)}</DialogTitle>
              <DialogDescription>{t(`whatsapp.campaigns.confirm.${open}.body` as MessageKey)}</DialogDescription>
            </DialogHeader>
            <div className="rounded-[10px] border border-border bg-muted/50 p-3 text-[13px]">
              <Line label={t("whatsapp.campaigns.col.campaign")} value={summary.name} />
              <Line label={t("whatsapp.campaigns.col.audience")} value={summary.audience} />
              <Line label={t("whatsapp.campaigns.col.template")} value={summary.template} />
              <Line label={t("whatsapp.campaigns.col.people")} value={summary.people} />
              <Line label={t("whatsapp.campaigns.col.when")} value={summary.when} />
            </div>
            {NEEDS_REASON.includes(open) ? (
              <div className="grid gap-2">
                <Label htmlFor="cp-reason">{t(open === "reject" ? "whatsapp.campaigns.confirm.rejectReason" : "whatsapp.campaigns.confirm.cancelReason")}</Label>
                <textarea id="cp-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} rows={3}
                  className="min-h-20 w-full rounded-lg border border-input bg-white px-3 py-2 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20 md:text-sm" />
              </div>
            ) : null}
            <FormMessage error={result?.error} />
            <DialogFooter>
              <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(undefined)}>{t("whatsapp.campaigns.confirm.back")}</Button>
              <Button type="button" variant={open === "cancel" || open === "reject" ? "destructive" : "default"}
                disabled={pending || (NEEDS_REASON.includes(open) && reason.trim().length < 3)} onClick={confirm}>
                {pending ? t("whatsapp.working") : t(`whatsapp.campaigns.confirm.${open}.button` as MessageKey)}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}
