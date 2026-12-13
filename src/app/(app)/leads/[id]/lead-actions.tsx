"use client";

import { useState } from "react";
import { ArrowRightLeft, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { formatDateOnly } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { followUpLimit, LEAD_STATUSES, type LeadStatus } from "@/lib/leads";
import { reassignLead, reopenLead, type SimpleResult } from "@/server/leads/actions";
import { Line, ReasonDialog } from "../../vouchers/vouchers-ui";

/** The voucher dialogs expect { ok?, error?, message? }. */
const asDialogResult = (r: SimpleResult) => (r.ok ? { ok: true as const, message: r.message } : { error: r.error });

/** Move an open lead to another agent (L2, D-59): a short confirmation with a summary box and a reason. */
export function ReassignDialog({ leadId, leadNo, customer, agent, options }: {
  leadId: string; leadNo: string; customer: string; agent: string; options: { id: string; name: string }[];
}) {
  const [to, setTo] = useState("");
  const name = options.find((o) => o.id === to)?.name ?? "";
  return (
    <ReasonDialog
      trigger={(o) => <Button variant="outline" className="h-11 md:h-9" onClick={o}><ArrowRightLeft aria-hidden="true" />{t("leads.reassign.button")}</Button>}
      title={t("leads.reassign.title")}
      body={t("leads.reassign.body")}
      summary={<><Line label={t("leads.col.lead")} value={`${leadNo} · ${customer}`} /><Line label={t("leads.reassign.from")} value={agent} /></>}
      extra={
        <div className="space-y-1.5">
          <Label htmlFor="lr-agent">{t("leads.reassign.to")}</Label>
          <NativeSelect id="lr-agent" value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="">{t("sales.choose")}</option>
            {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </NativeSelect>
          {options.length === 0 ? <p className="text-xs text-muted-foreground">{t("leads.reassign.none")}</p> : null}
        </div>
      }
      ready={Boolean(to)}
      confirm={t("leads.reassign.confirm")}
      act={(reason) => reassignLead(leadId, to, reason, name).then(asDialogResult)}
    />
  );
}

/** Reopen a Lost lead (L2): Team Leader or Super Admin, with a reason, the status and the next follow-up date. */
export function ReopenDialog({ leadId, leadNo, customer, lostReason, today, days }: {
  leadId: string; leadNo: string; customer: string; lostReason: string; today: string; days: { hot: number; potential: number };
}) {
  const [status, setStatus] = useState<LeadStatus>("potential");
  const [date, setDate] = useState("");
  const limit = followUpLimit(status, today, days);
  return (
    <ReasonDialog
      trigger={(o) => <Button variant="outline" className="h-11 md:h-9" onClick={o}><RotateCcw aria-hidden="true" />{t("leads.reopen.button")}</Button>}
      title={t("leads.reopen.title")}
      body={t("leads.reopen.body")}
      summary={<><Line label={t("leads.col.lead")} value={`${leadNo} · ${customer}`} /><Line label={t("leads.reopen.lostFor")} value={lostReason} /></>}
      extra={
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="lo-status">{t("leads.form.status")}</Label>
            <NativeSelect id="lo-status" value={status} onChange={(e) => setStatus(e.target.value as LeadStatus)}>
              {LEAD_STATUSES.map((s) => <option key={s} value={s}>{t(`leads.statuses.${s}`)}</option>)}
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="lo-date">{t(status === "cold" ? "leads.form.reengage" : "leads.form.nextFollowUp")}</Label>
            <Input id="lo-date" type="date" min={today} max={limit ?? undefined} value={date} onChange={(e) => setDate(e.target.value)} className="h-11 tabular-nums md:h-9" />
            <p className="text-xs text-muted-foreground">
              {status === "cold" ? t("leads.form.coldHint") : t("leads.form.followUpHint", { days: status === "hot" ? days.hot : days.potential, date: formatDateOnly(limit ?? today) })}
            </p>
          </div>
        </div>
      }
      ready={status === "cold" || Boolean(date)}
      confirm={t("leads.reopen.confirm")}
      act={(reason) => reopenLead(leadId, { reason, status, next_follow_up: date }).then(asDialogResult)}
    />
  );
}
