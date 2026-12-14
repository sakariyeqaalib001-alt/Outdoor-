"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Copy, Pencil, Power, PowerOff, RefreshCw, Send } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { t } from "@/lib/i18n";
import type { TemplateStatus } from "@/lib/whatsapp-templates";
import { duplicateTemplate, refreshTemplate, setTemplateActive, submitTemplateToMeta, type TemplateResult } from "@/server/whatsapp/template-actions";

const Line = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <div className="flex justify-between gap-3 py-0.5"><span className="text-muted-foreground">{label}</span><span className="text-right font-semibold">{value}</span></div>
);

/** The template's buttons (W2): Edit · Submit to Meta (with a summary) · Refresh · Duplicate · Switch on / off. */
export function TemplateActions({ id, status, active, ready, summary }: {
  id: string; status: TemplateStatus; active: boolean; ready: boolean; summary: { name: string; group: string; type: string; language: string };
}) {
  const router = useRouter();
  const [result, setResult] = useState<TemplateResult>();
  const [confirm, setConfirm] = useState(false);
  const [pending, start] = useTransition();
  const editable = status === "draft" || status === "rejected";
  const run = (fn: () => Promise<TemplateResult>, goTo?: (r: TemplateResult) => string | null) =>
    start(async () => {
      const r = await fn();
      setResult(r);
      setConfirm(false);
      const next = r.ok && goTo ? goTo(r) : null;
      if (next) router.push(next);
      else router.refresh();
    });

  return (
    <div className="flex flex-col gap-3 border-t border-border/60 pt-4">
      <div className="flex flex-wrap items-center gap-2">
        {editable ? (
          <>
            <Button asChild variant="outline" className="h-11 md:h-9"><Link href={`/whatsapp/templates/${id}/edit`}><Pencil aria-hidden="true" />{t("whatsapp.templates.page.edit")}</Link></Button>
            <Button type="button" disabled={pending || !ready} className="h-11 md:h-9" onClick={() => { setResult(undefined); setConfirm(true); }}>
              <Send aria-hidden="true" />{t("whatsapp.templates.page.submit")}
            </Button>
          </>
        ) : null}
        {status !== "draft" ? (
          <Button type="button" variant="outline" disabled={pending || !ready} className="h-11 md:h-9" onClick={() => run(() => refreshTemplate(id))}>
            <RefreshCw aria-hidden="true" />{t("whatsapp.templates.page.refresh")}
          </Button>
        ) : null}
        {status === "approved" ? (
          <Button type="button" variant={active ? "outline" : "default"} disabled={pending} className="h-11 md:h-9" onClick={() => run(() => setTemplateActive(id, !active))}>
            {active ? <PowerOff aria-hidden="true" /> : <Power aria-hidden="true" />}
            {t(active ? "whatsapp.templates.page.switchOff" : "whatsapp.templates.page.switchOn")}
          </Button>
        ) : null}
        {status !== "draft" ? (
          <Button type="button" variant="outline" disabled={pending} className="h-11 md:h-9"
            onClick={() => run(() => duplicateTemplate(id), (r) => (r.id ? `/whatsapp/templates/${r.id}/edit` : null))}>
            <Copy aria-hidden="true" />{t("whatsapp.templates.page.duplicate")}
          </Button>
        ) : null}
      </div>
      {!ready && status !== "approved" ? <p className="text-xs text-muted-foreground">{t("whatsapp.templates.page.notReady")}</p> : null}
      <FormMessage error={result?.error} notice={result?.ok ? result.message : undefined} />

      {confirm ? (
        <Dialog open onOpenChange={(o) => !o && !pending && setConfirm(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="normal-case">{t("whatsapp.templates.page.submitTitle")}</DialogTitle>
              <DialogDescription>{t("whatsapp.templates.page.submitBody")}</DialogDescription>
            </DialogHeader>
            <div className="rounded-[10px] border border-border bg-muted/50 p-3 text-[13px]">
              <Line label={t("whatsapp.templates.col.template")} value={summary.name} />
              <Line label={t("whatsapp.templates.col.group")} value={summary.group} />
              <Line label={t("whatsapp.templates.col.type")} value={summary.type} />
              <Line label={t("whatsapp.templates.col.language")} value={summary.language} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={pending} onClick={() => setConfirm(false)}>{t("whatsapp.cancel")}</Button>
              <Button type="button" disabled={pending} onClick={() => run(() => submitTemplateToMeta(id))}>
                {pending ? t("whatsapp.working") : t("whatsapp.templates.page.submit")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}
