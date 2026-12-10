"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FlaskConical, History, Power, RefreshCw } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { t } from "@/lib/i18n";
import { markSurveyTest, setSurveyEnabled } from "@/server/kobo/actions";

type Result = { ok?: boolean; error?: string; message?: string };

async function startSync(project: string, full: boolean): Promise<Result> {
  try {
    const res = await fetch("/api/surveys/sync", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ project, full }) });
    return (await res.json()) as Result;
  } catch {
    return { error: t("surveys.errors.failed") };
  }
}

/** Sync now (surveys.sync). Waits for the run and shows what came in. */
export function SyncNow({ project, disabled }: { project: string; disabled?: boolean }) {
  const router = useRouter();
  const [result, setResult] = useState<Result>();
  const [pending, start] = useTransition();
  return (
    <div className="grid gap-2">
      <Button size="sm" disabled={disabled || pending} onClick={() => start(async () => { setResult(await startSync(project, false)); router.refresh(); })}>
        <RefreshCw aria-hidden="true" className={pending ? "animate-spin" : undefined} />
        {pending ? t("surveys.syncing") : t("surveys.syncNow")}
      </Button>
      {result ? <FormMessage error={result.error} notice={result.message} /> : null}
    </div>
  );
}

/** Reload every submission from Kobo again (backfill). Asks first: it takes longer. */
export function ReloadAll({ project, name, disabled }: { project: string; name: string; disabled?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<Result>();
  const [pending, start] = useTransition();
  return (
    <>
      <Button size="sm" variant="outline" disabled={disabled} onClick={() => { setResult(undefined); setOpen(true); }}>
        <History aria-hidden="true" />
        {t("surveys.reloadAll")}
      </Button>
      {open ? (
        <Dialog open onOpenChange={(o) => !o && !pending && setOpen(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="normal-case">{t("surveys.reloadTitle")}</DialogTitle>
              <DialogDescription>{t("surveys.reloadText", { name })}</DialogDescription>
            </DialogHeader>
            {result ? <FormMessage error={result.error} notice={result.message} /> : null}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>{t("surveys.close")}</Button>
              <Button type="button" disabled={pending || Boolean(result?.ok)}
                onClick={() => start(async () => { setResult(await startSync(project, true)); router.refresh(); })}>
                <RefreshCw aria-hidden="true" className={pending ? "animate-spin" : undefined} />
                {pending ? t("surveys.syncing") : t("surveys.reloadConfirm")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

/** Switch a survey's sync on or off (integrations.manage). */
export function EnableToggle({ project, name, enabled }: { project: string; name: string; enabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<Result>();
  const [pending, start] = useTransition();
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => { setResult(undefined); setOpen(true); }}>
        <Power aria-hidden="true" />
        {enabled ? t("surveys.switchOff") : t("surveys.switchOn")}
      </Button>
      {open ? (
        <Dialog open onOpenChange={(o) => !o && setOpen(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="normal-case">{enabled ? t("surveys.switchOffTitle") : t("surveys.switchOnTitle")}</DialogTitle>
              <DialogDescription>{enabled ? t("surveys.switchOffText", { name }) : t("surveys.switchOnText", { name })}</DialogDescription>
            </DialogHeader>
            {result?.error ? <FormMessage error={result.error} /> : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>{t("surveys.close")}</Button>
              <Button type="button" disabled={pending}
                onClick={() => start(async () => { const r = await setSurveyEnabled(project, !enabled); setResult(r); if (r.ok) setOpen(false); })}>
                {enabled ? t("surveys.switchOff") : t("surveys.switchOn")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

/** Reload the page's figures every so often, so the cards follow the automatic sync. */
export function AutoRefresh({ seconds }: { seconds: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, seconds * 1000);
    return () => clearInterval(id);
  }, [router, seconds]);
  return null;
}

/** Mark a submission as a test entry (left out of every count), or remove the mark (surveys.quality). */
export function MarkTest({ project, id, test }: { project: string; id: string; test: boolean }) {
  const router = useRouter();
  const [result, setResult] = useState<Result>();
  const [pending, start] = useTransition();
  return (
    <div className="grid gap-2">
      <Button variant="outline" className="h-11 md:h-9" disabled={pending}
        onClick={() => start(async () => { const r = await markSurveyTest(project, id, !test); setResult(r); router.refresh(); })}>
        <FlaskConical aria-hidden="true" />
        {test ? t("surveys.detail.unmarkTest") : t("surveys.detail.markTest")}
      </Button>
      {result ? <FormMessage error={result.error} notice={result.message} /> : null}
    </div>
  );
}
