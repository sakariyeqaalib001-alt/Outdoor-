"use client";

import { useState, useTransition } from "react";
import { Pencil } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { formatMonthLabel } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { PAY_RULES, type PayRule } from "@/lib/payroll";
import { saveProfile, type ActionResult } from "@/server/payroll/actions";
import type { Group, PayrollPerson } from "@/server/payroll/queries";

/** Super Admin: set a person's payroll profile from a month on (earlier months and finalized payroll keep theirs). */
export function ProfileDialog({ person, groups, months, month }: { person: PayrollPerson; groups: Group[]; months: string[]; month: string }) {
  const [open, setOpen] = useState(false);
  // First profile: start from the month the person joined (or the earliest month offered), so their first payroll is covered.
  const started = person.start_date.slice(0, 7);
  const earliest = months[months.length - 1];
  const firstMonth = months.includes(started) ? started : started < earliest ? earliest : month;
  const [v, setV] = useState({
    effective: person.profile_id ? month : firstMonth, rule: (person.pay_rule ?? "hargeisa") as PayRule, group: person.group_id ?? groups[0]?.id ?? "",
    salary: person.base_salary === null ? "" : String(person.base_salary), zaad: person.zaad_number ?? "",
    position: person.sort_position === null ? "" : String(person.sort_position), note: person.note ?? "",
  });
  const [result, setResult] = useState<ActionResult>();
  const [pending, start] = useTransition();
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));
  const save = () =>
    start(async () => {
      const r = await saveProfile({
        user_id: person.user_id, effective_month: `${v.effective}-01`, pay_rule: v.rule, group_id: v.group, base_salary: v.salary,
        zaad_number: v.zaad, sort_position: v.position, note: v.note,
      });
      setResult(r);
      if (r.ok) setOpen(false);
    });

  return (
    <>
      <Button size="icon-sm" variant="ghost" onClick={() => { setResult(undefined); setOpen(true); }} aria-label={t("payroll.editProfile")}>
        <Pencil aria-hidden="true" />
      </Button>
      {open ? (
        <Dialog open onOpenChange={(o) => !o && setOpen(false)}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle className="brand-title text-lg">{t("payroll.profileTitle")}</DialogTitle>
              <DialogDescription>{person.full_name} — {t("payroll.profileIntro")}</DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="p-from">{t("payroll.effectiveFrom")}</Label>
                <NativeSelect id="p-from" value={v.effective} onChange={(e) => set({ effective: e.target.value })}>
                  {months.map((m) => <option key={m} value={m}>{formatMonthLabel(m)}</option>)}
                </NativeSelect>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p-rule">{t("payroll.rule")}</Label>
                <NativeSelect id="p-rule" value={v.rule} onChange={(e) => set({ rule: e.target.value as PayRule })}>
                  {PAY_RULES.map((r) => <option key={r} value={r}>{t(`payroll.rules.${r}` as MessageKey)}</option>)}
                </NativeSelect>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p-group">{t("payroll.col.region")}</Label>
                <NativeSelect id="p-group" value={v.group} onChange={(e) => set({ group: e.target.value })}>
                  {groups.filter((g) => g.is_active || g.id === v.group).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </NativeSelect>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p-zaad">{t("payroll.col.zaad")}</Label>
                <Input id="p-zaad" inputMode="numeric" value={v.zaad} onChange={(e) => set({ zaad: e.target.value })} placeholder="063…" className="h-11 font-mono md:h-9" aria-describedby="p-zaad-hint" />
                <p id="p-zaad-hint" className="text-xs text-muted-foreground">{t("payroll.zaadHint")}</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p-salary">{t("payroll.salaryOverride")}</Label>
                <Input id="p-salary" inputMode="decimal" value={v.salary} disabled={v.rule === "permanent"} onChange={(e) => set({ salary: e.target.value })} className="h-11 tabular-nums md:h-9" aria-describedby="p-salary-hint" />
                <p id="p-salary-hint" className="text-xs text-muted-foreground">{t(v.rule === "permanent" ? "payroll.salaryElsewhere" : "payroll.salaryOverrideHint")}</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p-pos">{t("payroll.position")}</Label>
                <Input id="p-pos" inputMode="numeric" value={v.position} onChange={(e) => set({ position: e.target.value })} className="h-11 tabular-nums md:h-9" />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="p-note">{t("payroll.note")}</Label>
                <Input id="p-note" value={v.note} maxLength={300} onChange={(e) => set({ note: e.target.value })} className="h-11 md:h-9" />
              </div>
            </div>
            {result?.error ? <FormMessage error={result.error} /> : null}
            <DialogFooter>
              <Button variant="outline" onClick={() => setOpen(false)}>{t("payroll.cancel")}</Button>
              <Button disabled={pending || !v.group} onClick={save}>{t("payroll.save")}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}
