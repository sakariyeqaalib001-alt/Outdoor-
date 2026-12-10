"use client";

import { useState, useTransition } from "react";
import { FormMessage } from "@/components/auth/form-message";
import { Empty } from "@/components/dashboard/parts";
import { CARD, PAD } from "@/components/panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatBusinessDateTime } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { formatUSD } from "@/lib/money";
import { cn } from "@/lib/utils";
import { decide, type ActionResult } from "@/server/approvals/actions";
import type { PendingRow, StockItem } from "@/server/approvals/queries";

/** One pending sale or switch: equipment boxes + Approve, or Reject with a reason (D-37, D-38). */
function PendingCard({ row, items, available }: { row: PendingRow; items: StockItem[]; available: Record<string, number> | undefined }) {
  // Exactly one allowed device (D-39); preselected when the product allows only one kind.
  const [device, setDevice] = useState<string>(row.allowed.length === 1 ? row.allowed[0] : "");
  const [result, setResult] = useState<ActionResult>();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();

  const run = (approve: boolean) =>
    start(async () => {
      const chosen = approve && device ? [{ item_id: device, quantity: 1 }] : [];
      const r = await decide(row.kind, row.id, approve, chosen, reason);
      setResult(r);
      if (r.ok) setRejecting(false);
    });

  if (result?.ok) {
    return (
      <section className={cn(CARD, PAD)}>
        <FormMessage notice={`${row.customer_name} — ${result.message}`} />
      </section>
    );
  }

  return (
    <section className={cn(CARD, PAD, "flex min-w-0 flex-col gap-4 shadow-[0_1px_2px_rgb(41_48_51/0.04)]")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base leading-snug break-words text-foreground normal-case">{row.customer_name}</h2>
            <Badge variant="secondary">{t(row.kind === "sale" ? "approvals.sale" : "approvals.switch")}</Badge>
            {row.customer_type ? <Badge variant="outline">{t(`sales.types.${row.customer_type}`)}</Badge> : null}
          </div>
          <p className="text-[13px] text-muted-foreground">
            {row.detail}
            {row.amount !== null ? ` · ${formatUSD(row.amount)}` : ""}
          </p>
        </div>
        <div className="text-[13px] sm:text-right">
          <p className="font-semibold text-foreground">{row.agent}</p>
          <p className="text-muted-foreground tabular-nums">{row.team ?? t("approvals.noTeam")} · {formatBusinessDateTime(new Date(row.submitted_at))}</p>
        </div>
      </div>

      {row.own ? <p className="text-[13px] text-muted-foreground">{t("approvals.ownOnlyReject")}</p> : null}
      {row.own ? null : row.allowed.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{t("approvals.noEquipment")}</p>
      ) : (
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm leading-none font-semibold">{t("approvals.deviceGiven")}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {items.filter((i) => row.allowed.includes(i.id)).map((item) => (
              <label
                key={item.id}
                className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[10px] border border-border bg-card px-3 py-2.5 text-sm transition-colors hover:border-input has-checked:border-brand-highlight/55 has-checked:bg-brand-highlight/6 has-focus-visible:ring-3 has-focus-visible:ring-ring/50 has-disabled:cursor-not-allowed has-disabled:opacity-60"
              >
                <input
                  type="radio"
                  name={`device-${row.id}`}
                  value={item.id}
                  checked={device === item.id}
                  disabled={!row.team_id || pending}
                  onChange={() => setDevice(item.id)}
                  className="size-5 shrink-0 accent-[#047B95]"
                />
                <span className="font-semibold">{item.name}</span>
                {row.team_id ? <span className="ml-auto text-xs whitespace-nowrap text-muted-foreground tabular-nums">{t("approvals.available", { count: available?.[item.id] ?? 0 })}</span> : null}
              </label>
            ))}
          </div>
          {!row.team_id ? <p className="text-xs text-destructive">{t("sales.errors.noTeam")}</p> : null}
        </fieldset>
      )}

      <FormMessage error={result?.error} />
      <div className="mt-auto flex flex-wrap justify-end gap-2 border-t border-border/60 pt-4">
        <Button type="button" variant="outline" disabled={pending} onClick={() => setRejecting(true)} className="h-11 md:h-9">{t("approvals.reject")}</Button>
        {row.own ? null : (
          <Button type="button" disabled={pending} onClick={() => run(true)} className="h-11 md:h-9">{t("approvals.approve")}</Button>
        )}
      </div>

      {rejecting ? (
        <Dialog open onOpenChange={(o) => !o && setRejecting(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="normal-case">{t("approvals.rejectTitle")}</DialogTitle>
              <DialogDescription>{row.customer_name}</DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor={`reason-${row.id}`}>{t("approvals.reason")}</Label>
              <Input id={`reason-${row.id}`} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} className="h-11 md:h-9" />
            </div>
            <FormMessage error={result?.error} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRejecting(false)}>{t("approvals.cancel")}</Button>
              <Button type="button" disabled={pending} onClick={() => run(false)}>{t("approvals.confirm")}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </section>
  );
}

export function ApprovalsList({ rows, items, available }: { rows: PendingRow[]; items: StockItem[]; available: Record<string, Record<string, number>> }) {
  if (rows.length === 0) return <Empty text={t("approvals.none")} />;
  return (
    <div className="grid gap-3 md:gap-3.5 xl:grid-cols-2 xl:gap-4">
      {rows.map((row) => (
        <PendingCard key={`${row.kind}-${row.id}`} row={row} items={items} available={row.team_id ? available[row.team_id] : undefined} />
      ))}
    </div>
  );
}
