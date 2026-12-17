"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarPlus, Download, Pencil, Upload } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { MonthYearPills } from "@/components/month-year-pills";
import { PillSelect } from "@/components/pill-select";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { pickerYears } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { DOCUMENT_ACCEPT, LEAVE_BADGE, LEAVE_STATUSES, LEAVE_TYPES, MAX_DOCUMENT_BYTES, type LeaveStatus, type LeaveType } from "@/lib/leave";
import { cancelLeave, decideLeave, previewDays, setEntitlement, type ActionResult } from "@/server/leave/actions";

export function LeaveStatusBadge({ status }: { status: LeaveStatus }) {
  return <StatusBadge status={LEAVE_BADGE[status]} label={t(`leave.statuses.${status}`)} />;
}

/**
 * Month (or All months) and Year filters, 2026–2036 (owner request, 10 Dec 2026), and for Super Admin the status;
 * changes apply at once. yearOnly keeps just the Year (yearly entitlements). Filter pills since redesign R10, with the
 * same `?month=` / `?year=` / `?status=` addresses. All months is the opening view, so it shows untinted.
 */
export function LeaveFilters({ value, current, status, yearOnly = false }: { value: string; current: string; status?: string | null; yearOnly?: boolean }) {
  const form = useRef<HTMLFormElement>(null);
  const submit = () => requestAnimationFrame(() => form.current?.requestSubmit());
  return (
    <form ref={form} key={`${value}|${status ?? ""}`} className="relative z-20 flex flex-wrap items-center gap-2">
      {yearOnly ? (
        <PillSelect id="year" name="year" label={t("leave.year")} display={value} blank={current.slice(0, 4)} defaultValue={value} onChange={submit}>
          {pickerYears(current).map((y) => <option key={y} value={y}>{y}</option>)}
        </PillSelect>
      ) : (
        <MonthYearPills
          value={value}
          current={current}
          monthLabel={t("sales.month")}
          allLabel={t("picker.allMonths")}
          openingMonth="all"
          onPick={submit}
        />
      )}
      {status !== undefined ? (
        <PillSelect id="status" name="status" label={t("leave.status")} display={status ? t(`leave.statuses.${status}` as "leave.statuses.pending") : t("leave.allStatuses")}
          blank="" defaultValue={status ?? ""} onChange={submit}>
          <option value="">{t("leave.allStatuses")}</option>
          {LEAVE_STATUSES.map((s) => <option key={s} value={s}>{t(`leave.statuses.${s}`)}</option>)}
        </PillSelect>
      ) : null}
      <noscript>
        <Button type="submit" variant="outline" className="h-[34px]">{t("stock.show")}</Button>
      </noscript>
    </form>
  );
}

/**
 * Employee: ask for leave (FR-LEAVE-02, 06). Working days are counted by the database as the dates change.
 * Sick leave (D-48, D-49): at most the yearly sick days left; longer than `proofAfter` working days needs a medical
 * certificate, which the person hands in and Super Admin attaches. Switched-off types are not offered.
 */
export function RequestLeaveDialog({ today, remaining, sickRemaining, proofAfter, types }: {
  today: string; remaining: number | null; sickRemaining: number | null; proofAfter: number; types: LeaveType[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [requestId, setRequestId] = useState("");
  const [v, setV] = useState({ type: "annual" as LeaveType, start: today, end: today, reason: "" });
  const [days, setDays] = useState<number | null>(null);
  const [result, setResult] = useState<ActionResult>();
  const [pending, start] = useTransition();
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));

  useEffect(() => {
    if (!open) return;
    let live = true;
    previewDays(v.start, v.end).then((n) => live && setDays(n));
    return () => { live = false; };
  }, [open, v.start, v.end]);

  const badRange = v.end < v.start;
  const crossesYear = v.start.slice(0, 4) !== v.end.slice(0, 4);
  const over = v.type === "annual" && days !== null && remaining !== null && days > remaining;
  const sick = v.type === "sick";
  const sickOver = sick && days !== null && sickRemaining !== null && days > sickRemaining;
  const needsProof = sick && days !== null && days > proofAfter;
  const ready = !badRange && !crossesYear && (days ?? 0) > 0 && v.reason.trim().length >= 3 && !sickOver && types.includes(v.type);

  const openDialog = () => {
    setRequestId(crypto.randomUUID()); // one id per request: a retry never creates a second one
    setV({ type: "annual", start: today, end: today, reason: "" });
    setResult(undefined);
    setOpen(true);
  };
  const send = () =>
    start(async () => {
      const body = JSON.stringify({ client_request_id: requestId, leave_type: v.type, start_date: v.start, end_date: v.end, reason: v.reason });
      try {
        const res = await fetch("/api/leave/request", { method: "POST", headers: { "Content-Type": "application/json" }, body });
        const json = (await res.json().catch(() => ({}))) as ActionResult;
        if (!res.ok || !json.ok) return setResult({ error: json.error ?? t("users.errors.genericError") });
        setResult(json);
        setOpen(false);
        router.refresh();
      } catch {
        setResult({ error: t("users.errors.genericError") });
      }
    });

  return (
    <div className="grid gap-2">
      <Button className="h-11 justify-self-start md:h-9" onClick={openDialog}>
        <CalendarPlus aria-hidden="true" />
        {t("leave.request")}
      </Button>
      {result?.ok ? <FormMessage notice={result.message} /> : null}
      {open ? (
        <Dialog open onOpenChange={(o) => !o && setOpen(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="normal-case">{t("leave.requestTitle")}</DialogTitle>
              <DialogDescription>{t("leave.requestIntro")}</DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="leave-type">{t("leave.type")}</Label>
                <NativeSelect id="leave-type" value={v.type} onChange={(e) => set({ type: e.target.value as LeaveType })}>
                  {LEAVE_TYPES.filter((x) => types.includes(x)).map((x) => <option key={x} value={x}>{t(`leave.types.${x}`)}</option>)}
                </NativeSelect>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="leave-from">{t("leave.from")}</Label>
                <Input id="leave-from" type="date" value={v.start} onChange={(e) => set({ start: e.target.value, end: e.target.value > v.end ? e.target.value : v.end })} className="h-11 md:h-9" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="leave-to">{t("leave.to")}</Label>
                <Input id="leave-to" type="date" value={v.end} min={v.start} onChange={(e) => set({ end: e.target.value })} className="h-11 md:h-9" />
              </div>
              <p className="rounded-md border bg-muted/40 p-3 text-sm sm:col-span-2" aria-live="polite">
                {badRange ? t("leave.errors.dates") : crossesYear ? t("leave.errors.crossesYear")
                  : days === null ? t("leave.counting") : t("leave.daysCount", { n: days })}
                {over ? <span className="mt-1 block font-semibold">{t("leave.overWarning", { n: remaining ?? 0 })}</span> : null}
                {sickOver ? <span className="mt-1 block font-semibold text-[#B81F3A]">{t("leave.sickRemainingWarning", { n: sickRemaining ?? 0 })}</span> : null}
              </p>
              {needsProof ? <p className="rounded-md border border-[#F3A843] bg-white p-3 text-sm sm:col-span-2">{t("leave.proofNeeded", { n: proofAfter })}</p> : null}
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="leave-reason">{t("leave.reason")}</Label>
                <Input id="leave-reason" value={v.reason} maxLength={500} onChange={(e) => set({ reason: e.target.value })} className="h-11 md:h-9" />
              </div>
            </div>
            {result?.error ? <FormMessage error={result.error} /> : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>{t("leave.cancel")}</Button>
              <Button type="button" disabled={pending || !ready} onClick={send}>{pending ? t("leave.sending") : t("leave.send")}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}

/** Super Admin: approve or reject (FR-LEAVE-01). Annual leave above the remaining days needs an override reason. */
export function DecideLeave({ id, name, days, over }: { id: string; name: string; days: number; over: boolean }) {
  const [mode, setMode] = useState<"approve" | "reject" | null>(null);
  const [note, setNote] = useState("");
  const [result, setResult] = useState<ActionResult>();
  const [pending, start] = useTransition();
  const needsNote = mode === "reject" || (mode === "approve" && over);
  const go = () =>
    start(async () => {
      const r = await decideLeave(id, mode === "approve", note);
      setResult(r);
      if (r.ok) setMode(null);
    });
  const openAs = (m: "approve" | "reject") => { setNote(""); setResult(undefined); setMode(m); };

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex justify-end gap-2">
        <Button size="sm" onClick={() => openAs("approve")}>{t("leave.approve")}</Button>
        <Button size="sm" variant="outline" onClick={() => openAs("reject")}>{t("leave.reject")}</Button>
      </div>
      {mode ? (
        <Dialog open onOpenChange={(o) => !o && setMode(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="normal-case">{t(mode === "approve" ? "leave.approveTitle" : "leave.rejectTitle")}</DialogTitle>
              <DialogDescription>{t("leave.decideText", { name, n: days })}</DialogDescription>
            </DialogHeader>
            {mode === "approve" && over ? <p className="rounded-md border border-[#F3A843] bg-white p-3 text-sm">{t("leave.overApprove")}</p> : null}
            <div className="space-y-1.5">
              <Label htmlFor={`leave-note-${id}`}>
                {t(mode === "reject" ? "leave.rejectReason" : over ? "leave.overrideReason" : "leave.noteOptional")}
              </Label>
              <Input id={`leave-note-${id}`} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} className="h-11 md:h-9" />
            </div>
            {result?.error ? <FormMessage error={result.error} /> : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setMode(null)}>{t("leave.cancel")}</Button>
              <Button type="button" disabled={pending || (needsNote && note.trim().length < 3)} onClick={go}>
                {t(mode === "approve" ? "leave.confirmApprove" : "leave.confirmReject")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}

/** Super Admin: cancel approved leave that has not started (SDD §20). */
export function CancelLeave({ id, name }: { id: string; name: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [result, setResult] = useState<ActionResult>();
  const [pending, start] = useTransition();
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => { setReason(""); setResult(undefined); setOpen(true); }}>{t("leave.cancelLeave")}</Button>
      {open ? (
        <Dialog open onOpenChange={(o) => !o && setOpen(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="normal-case">{t("leave.cancelTitle")}</DialogTitle>
              <DialogDescription>{t("leave.cancelText", { name })}</DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor={`leave-cancel-${id}`}>{t("leave.cancelReason")}</Label>
              <Input id={`leave-cancel-${id}`} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} className="h-11 md:h-9" />
            </div>
            {result?.error ? <FormMessage error={result.error} /> : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>{t("leave.keep")}</Button>
              <Button type="button" disabled={pending || reason.trim().length < 3}
                onClick={() => start(async () => { const r = await cancelLeave(id, reason); setResult(r); if (r.ok) setOpen(false); })}>
                {t("leave.confirmCancel")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

/** Super Admin: attach the signed leave form to approved leave, or the medical certificate to sick leave (PDF / JPG / PNG, ≤ 5 MB). */
export function UploadDocument({ id, replace, proof = false }: { id: string; replace: boolean; proof?: boolean }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const choose = async (file: File | undefined) => {
    if (!file) return;
    setError(undefined);
    if (file.size > MAX_DOCUMENT_BYTES) return setError(t("leave.errors.fileSize"));
    setBusy(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch(`/api/leave/${id}/document${proof ? "?kind=proof" : ""}`, { method: "POST", body });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) setError(json.error ?? t("users.errors.genericError"));
      else router.refresh();
    } catch {
      setError(t("users.errors.genericError"));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };
  return (
    <span className="inline-flex flex-col items-start gap-1">
      {/* Opened by the button below; hidden from Tab and named for screen readers (P20-3). */}
      <input ref={input} type="file" accept={DOCUMENT_ACCEPT} className="sr-only" id={`doc-${id}`} tabIndex={-1}
        aria-label={t(proof ? "leave.attachProof" : "leave.uploadDocument")} onChange={(e) => choose(e.target.files?.[0])} />
      <Button size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
        <Upload aria-hidden="true" />
        {busy ? t("leave.uploading") : t(proof ? (replace ? "leave.replaceProof" : "leave.attachProof") : replace ? "leave.replaceDocument" : "leave.uploadDocument")}
      </Button>
      {error ? <span className="max-w-56 text-xs text-destructive" role="alert">{error}</span> : null}
    </span>
  );
}

export function DocumentLink({ id, name, proof = false }: { id: string; name: string; proof?: boolean }) {
  return (
    <a href={`/api/leave/${id}/document${proof ? "?kind=proof" : ""}`} className="inline-flex items-center gap-1 text-sm font-semibold text-brand-link hover:underline" title={name}>
      <Download className="size-4" aria-hidden="true" />
      {t(proof ? "leave.openProof" : "leave.openDocument")}
    </a>
  );
}

/** Super Admin: a person's annual leave days for a year (FR-LEAVE-01). */
export function EntitlementDialog({ userId, name, year, days, note }: { userId: string; name: string; year: number; days: number | null; note: string | null }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(days === null ? "" : String(days));
  const [text, setText] = useState(note ?? "");
  const [result, setResult] = useState<ActionResult>();
  const [pending, start] = useTransition();
  const n = Number(value);
  const ready = value.trim() !== "" && Number.isInteger(n) && n >= 0 && n <= 366;
  return (
    <>
      <Button size="icon-sm" variant="ghost" onClick={() => { setResult(undefined); setOpen(true); }} aria-label={t("leave.editEntitlement", { name })}>
        <Pencil aria-hidden="true" />
      </Button>
      {open ? (
        <Dialog open onOpenChange={(o) => !o && setOpen(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="normal-case">{t("leave.entitlementTitle")}</DialogTitle>
              <DialogDescription>{t("leave.entitlementText", { name, year })}</DialogDescription>
            </DialogHeader>
            <div className="grid gap-4">
              <div className="space-y-1.5">
                <Label htmlFor={`ent-${userId}`}>{t("leave.annualDays")}</Label>
                <Input id={`ent-${userId}`} inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value)} className="h-11 tabular-nums md:h-9" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`ent-note-${userId}`}>{t("leave.noteOptional")}</Label>
                <Input id={`ent-note-${userId}`} value={text} maxLength={300} onChange={(e) => setText(e.target.value)} className="h-11 md:h-9" />
              </div>
            </div>
            {result?.error ? <FormMessage error={result.error} /> : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>{t("leave.cancel")}</Button>
              <Button type="button" disabled={pending || !ready}
                onClick={() => start(async () => { const r = await setEntitlement({ user_id: userId, year, days: n, note: text }); setResult(r); if (r.ok) setOpen(false); })}>
                {t("leave.save")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

