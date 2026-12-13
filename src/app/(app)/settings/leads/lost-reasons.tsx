"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { Panel } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { t } from "@/lib/i18n";
import { saveLostReason, type ReasonResult } from "@/server/leads/actions";
import type { LostReason } from "@/server/leads/queries";

const BOX = "flex h-11 cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm transition-colors hover:border-input has-checked:border-brand-highlight/55 has-checked:bg-brand-highlight/6 md:h-9";

function ReasonRow({ reason }: { reason: LostReason }) {
  const router = useRouter();
  const [name, setName] = useState(reason.name);
  const [active, setActive] = useState(reason.is_active);
  const [result, setResult] = useState<ReasonResult>();
  const [pending, start] = useTransition();
  return (
    <div className="grid gap-2 border-b border-border/60 py-3 first:pt-0 last:border-b-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-end sm:gap-4">
      <div className="space-y-1.5">
        <Label htmlFor={`reason-${reason.id}`}>{t("leads.settings.reasonName")}</Label>
        <Input id={`reason-${reason.id}`} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className="h-11 md:h-9" />
        <FormMessage error={result?.error} notice={result?.ok ? result.message : undefined} />
      </div>
      <label className={BOX}>
        <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="size-4 accent-[#047B95]" />
        {t("settings.active")}
      </label>
      <Button type="button" variant="outline" disabled={pending || name.trim().length < 2} className="h-11 md:h-9"
        onClick={() => start(async () => { const r = await saveLostReason(reason.id, name, active); setResult(r); if (r.ok) router.refresh(); })}>
        {pending ? t("settings.saving") : t("settings.save")}
      </Button>
    </div>
  );
}

/** Settings → Leads: the reasons a lead can be marked Lost (D-59; used from L2). Switched off, never deleted. */
export function LostReasons({ reasons }: { reasons: LostReason[] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [result, setResult] = useState<ReasonResult>();
  const [pending, start] = useTransition();
  return (
    <Panel title={t("leads.settings.reasonsTitle")} description={t("leads.settings.reasonsBody")}>
      <div>
        {reasons.map((r) => <ReasonRow key={r.id} reason={r} />)}
      </div>
      <div className="grid gap-2 border-t border-border/60 pt-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end sm:gap-4">
        <div className="space-y-1.5">
          <Label htmlFor="reason-new">{t("leads.settings.newReason")}</Label>
          <Input id="reason-new" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder={t("leads.settings.newReasonHint")} className="h-11 md:h-9" />
          <FormMessage error={result?.error} notice={result?.ok ? result.message : undefined} />
        </div>
        <Button type="button" disabled={pending || name.trim().length < 2} className="h-11 md:h-9"
          onClick={() => start(async () => { const r = await saveLostReason(null, name, true); setResult(r); if (r.ok) { setName(""); router.refresh(); } })}>
          <Plus aria-hidden="true" />{t("leads.settings.addReason")}
        </Button>
      </div>
    </Panel>
  );
}
