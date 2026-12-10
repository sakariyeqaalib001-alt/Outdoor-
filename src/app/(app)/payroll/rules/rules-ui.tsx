"use client";

import { useState, useTransition } from "react";
import { Pencil, Plus } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { MonthYearSelect } from "@/components/month-year-pills";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { t, type MessageKey } from "@/lib/i18n";
import { saveGroup, saveRule, type ActionResult } from "@/server/payroll/actions";
import type { Group, RuleVersion } from "@/server/payroll/queries";

/** Super Admin: change a pay rule from a month on (D-46). Finalized payroll keeps the values it was paid with. */
export function RuleDialog({ rule, current, next }: { rule: RuleVersion; current: string; next: string }) {
  const [open, setOpen] = useState(false);
  // Starts on next month, as before; any month from 2026 to 2036 can be chosen (owner request, 10 Dec 2026).
  const [v, setV] = useState({
    effective: next, salary: String(rule.base_salary), threshold: String(rule.threshold), rate: String(rule.rate),
    target: String(rule.band_target), baseline: String(rule.band_baseline),
  });
  const [result, setResult] = useState<ActionResult>();
  const [pending, start] = useTransition();
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));
  const field = (id: keyof typeof v, label: MessageKey, disabled = false) => (
    <div className="space-y-1.5">
      <Label htmlFor={`r-${id}`}>{t(label)}</Label>
      <Input id={`r-${id}`} inputMode="decimal" value={v[id]} disabled={disabled} onChange={(e) => set({ [id]: e.target.value })} className="h-11 tabular-nums md:h-9" />
    </div>
  );
  const save = () =>
    start(async () => {
      const r = await saveRule({
        code: rule.code, effective_month: `${v.effective}-01`, base_salary: Number(v.salary), threshold: Number(v.threshold), rate: Number(v.rate),
        band_target: Number(v.target), band_baseline: Number(v.baseline),
      });
      setResult(r);
      if (r.ok) setOpen(false);
    });
  return (
    <>
      <Button size="icon-sm" variant="ghost" onClick={() => { setResult(undefined); setOpen(true); }} aria-label={t("payroll.editRule")}><Pencil aria-hidden="true" /></Button>
      {open ? (
        <Dialog open onOpenChange={(o) => !o && setOpen(false)}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle className="normal-case">{t("payroll.ruleTitle")}</DialogTitle>
              <DialogDescription>{t(`payroll.rules.${rule.code}` as MessageKey)} — {t("payroll.ruleIntro")}</DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <MonthYearSelect id="r-from" label={t("payroll.effectiveFrom")} value={v.effective} current={current} onChange={(effective) => set({ effective })} />
              </div>
              {field("salary", "payroll.ruleSalaryLabel", rule.code === "permanent")}
              {field("threshold", "payroll.thresholdLabel", rule.code === "regional")}
              {field("rate", "payroll.rateLabel")}
              <div />
              {field("target", "payroll.bandTarget")}
              {field("baseline", "payroll.bandBaseline")}
            </div>
            {result?.error ? <FormMessage error={result.error} /> : null}
            <DialogFooter>
              <Button variant="outline" onClick={() => setOpen(false)}>{t("payroll.cancel")}</Button>
              <Button disabled={pending} onClick={save}>{t("payroll.save")}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

/** Super Admin: add or change a payroll group (the sheet's Region column and its order). */
export function GroupDialog({ group }: { group?: Group }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(group?.name ?? "");
  const [order, setOrder] = useState(String(group?.sort_order ?? 10));
  const [active, setActive] = useState(group?.is_active ?? true);
  const [result, setResult] = useState<ActionResult>();
  const [pending, start] = useTransition();
  return (
    <>
      {group ? (
        <Button size="icon-sm" variant="ghost" onClick={() => { setResult(undefined); setOpen(true); }} aria-label={t("payroll.editGroup")}><Pencil aria-hidden="true" /></Button>
      ) : (
        <Button variant="outline" className="h-11 md:h-9" onClick={() => { setResult(undefined); setOpen(true); }}><Plus aria-hidden="true" />{t("payroll.addGroup")}</Button>
      )}
      {open ? (
        <Dialog open onOpenChange={(o) => !o && setOpen(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="normal-case">{t("payroll.groupTitle")}</DialogTitle>
              <DialogDescription>{t("payroll.groupIntro")}</DialogDescription>
            </DialogHeader>
            <div className="grid gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="g-name">{t("payroll.groupName")}</Label>
                <Input id="g-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} className="h-11 md:h-9" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="g-order">{t("payroll.groupOrder")}</Label>
                <Input id="g-order" inputMode="numeric" value={order} onChange={(e) => setOrder(e.target.value)} className="h-11 tabular-nums md:h-9" />
              </div>
              <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[10px] border border-border bg-card px-3 py-2.5 text-sm transition-colors hover:border-input has-[[data-state=checked]]:border-brand-highlight/55 has-[[data-state=checked]]:bg-brand-highlight/6">
                <Checkbox checked={active} onCheckedChange={(c) => setActive(c === true)} />
                {t("payroll.groupActive")}
              </label>
            </div>
            {result?.error ? <FormMessage error={result.error} /> : null}
            <DialogFooter>
              <Button variant="outline" onClick={() => setOpen(false)}>{t("payroll.cancel")}</Button>
              <Button disabled={pending || name.trim().length < 2} onClick={() => start(async () => { const r = await saveGroup(group?.id ?? null, name, Number(order) || 0, active); setResult(r); if (r.ok) setOpen(false); })}>
                {t("payroll.save")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

