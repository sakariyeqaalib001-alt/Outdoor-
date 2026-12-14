"use client";

import { useState, useTransition } from "react";
import { FormMessage } from "@/components/auth/form-message";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FOLLOW_UP_OUTCOMES, OUTCOME_BADGE, type FollowUpOutcome, type FollowUpState } from "@/lib/follow-up";
import { t } from "@/lib/i18n";
import { recordFollowUp, type ActionResult } from "@/server/follow-up/actions";
import { WhatsAppConsentBox } from "@/components/whatsapp-consent";

/** Outcome, or the open state (Due / Not Reviewed) when nothing is recorded yet. */
export function FollowUpBadge({ outcome, state }: { outcome: FollowUpOutcome | null; state: FollowUpState }) {
  if (outcome) return <StatusBadge status={OUTCOME_BADGE[outcome]} label={t(`followUp.outcomes.${outcome}`)} />;
  return state === "not_reviewed"
    ? <StatusBadge status="flagged" label={t("followUp.states.not_reviewed")} />
    : <StatusBadge status="pending" label={t("followUp.states.due")} />;
}

/** Follow-up Team: record Active / Expire / Not Reached with an optional note (FR-FUP-03, FR-FUP-05). */
export function RecordButton({ id, name, outcome, note, consent = false }: {
  id: string; name: string; outcome: FollowUpOutcome | null; note: string | null; consent?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [agreed, setAgreed] = useState(consent);
  const [choice, setChoice] = useState<FollowUpOutcome | "">(outcome ?? "");
  const [text, setText] = useState(note ?? "");
  const [result, setResult] = useState<ActionResult>();
  const [pending, start] = useTransition();

  const openDialog = () => {
    setChoice(outcome ?? "");
    setText(note ?? "");
    setAgreed(consent);
    setResult(undefined);
    setOpen(true);
  };
  const save = () =>
    start(async () => {
      const r = await recordFollowUp({ id, outcome: choice, note: text, whatsapp: agreed });
      setResult(r);
      if (r.ok) setOpen(false);
    });

  return (
    <>
      <Button size="sm" variant={outcome ? "ghost" : "outline"} className="h-9 md:h-7" onClick={openDialog}>
        {t(outcome ? "followUp.change" : "followUp.record")}
      </Button>
      {open ? (
        <Dialog open onOpenChange={(o) => !o && setOpen(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="normal-case">{t("followUp.recordTitle")}</DialogTitle>
              <DialogDescription>{name}</DialogDescription>
            </DialogHeader>
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm leading-none font-semibold">{t("followUp.outcome")}</legend>
              {FOLLOW_UP_OUTCOMES.map((o) => (
                <label
                  key={o}
                  className="flex min-h-11 cursor-pointer items-start gap-2.5 rounded-[10px] border border-border bg-card p-3 text-sm transition-colors hover:border-input has-checked:border-brand-highlight/55 has-checked:bg-brand-highlight/6 has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
                >
                  <input
                    type="radio"
                    name={`outcome-${id}`}
                    value={o}
                    checked={choice === o}
                    onChange={() => setChoice(o)}
                    className="mt-0.5 size-5 shrink-0 accent-[#047B95]"
                  />
                  <span>
                    <span className="font-semibold">{t(`followUp.outcomes.${o}`)}</span>
                    <span className="block text-xs text-muted-foreground">{t(`followUp.outcomeHints.${o}`)}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <div className="space-y-1.5">
              <Label htmlFor={`note-${id}`}>{t("followUp.noteLabel")}</Label>
              <Input id={`note-${id}`} value={text} maxLength={500} onChange={(e) => setText(e.target.value)} className="h-11 md:h-9" />
            </div>
            <WhatsAppConsentBox id={`wa-${id}`} checked={agreed} onChange={setAgreed} />
            {outcome ? <p className="text-xs text-muted-foreground">{t("followUp.changeHint")}</p> : null}
            {result?.error ? <FormMessage error={result.error} /> : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>{t("followUp.cancel")}</Button>
              <Button type="button" disabled={pending || !choice} onClick={save}>{pending ? t("followUp.saving") : t("followUp.save")}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}
