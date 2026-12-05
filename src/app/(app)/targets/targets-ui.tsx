"use client";

import { useRef, useState, useTransition } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { formatMonthLabel } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { TARGET_KPIS, type TargetKpi, type TargetScope } from "@/lib/targets";
import { deleteTarget, saveTarget, type ActionResult } from "@/server/targets/actions";
import type { Owner, TargetRow } from "@/server/targets/queries";

/** Month selector that applies as soon as it changes (plain GET form). */
export function MonthPicker({ months, month }: { months: string[]; month: string }) {
  const form = useRef<HTMLFormElement>(null);
  return (
    <form ref={form} className="flex flex-wrap items-end gap-3">
      <div className="w-full space-y-1.5 sm:w-48">
        <Label htmlFor="month">{t("targets.month")}</Label>
        <NativeSelect id="month" name="month" defaultValue={month} onChange={() => requestAnimationFrame(() => form.current?.requestSubmit())}>
          {months.map((m) => (
            <option key={m} value={m}>{formatMonthLabel(m)}</option>
          ))}
        </NativeSelect>
      </div>
      <noscript>
        <Button type="submit" variant="outline" className="h-11 md:h-9">{t("stock.show")}</Button>
      </noscript>
    </form>
  );
}

type Draft = { id?: string; scope: TargetScope; owner: string; kpi: TargetKpi; start: string; end: string; value: string; note: string };

/** Super Admin: add or change a target (FR-CONF-02, FR-CONF-04). The database checks permission, owner, overlap and values. */
export function TargetDialog({
  row,
  months,
  month,
  people,
  teams,
}: {
  row?: TargetRow;
  months: string[];
  month: string;
  people: Owner[];
  teams: Owner[];
}) {
  const fresh = (): Draft =>
    row
      ? {
          id: row.id,
          scope: row.scope,
          owner: (row.scope === "agent" ? row.agent_id : row.team_id) ?? "",
          kpi: row.kpi,
          start: row.period_start.slice(0, 7),
          end: row.period_end.slice(0, 7),
          value: String(row.target_value),
          note: row.note ?? "",
        }
      : { scope: "agent", owner: "", kpi: "units", start: month, end: month, value: "", note: "" };
  const [open, setOpen] = useState(false);
  const [d, setD] = useState<Draft>(fresh);
  const [result, setResult] = useState<ActionResult>();
  const [pending, start] = useTransition();
  const owners = d.scope === "agent" ? people : teams;
  const value = Number(d.value);
  const ready = d.owner && d.value.trim() !== "" && Number.isFinite(value) && value >= 0 && d.end >= d.start;
  // Months for the period: the page's months plus any month already on the target.
  const choices = [...new Set([...months, d.start, d.end])].sort().reverse();

  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const openDialog = () => {
    setD(fresh());
    setResult(undefined);
    setOpen(true);
  };
  const save = () =>
    start(async () => {
      const r = await saveTarget({
        id: d.id,
        scope: d.scope,
        owner: d.owner,
        kpi: d.kpi,
        start_month: `${d.start}-01`,
        end_month: `${d.end}-01`,
        value,
        note: d.note,
      });
      setResult(r);
      if (r.ok) setOpen(false);
    });

  return (
    <>
      {row ? (
        <Button size="icon-sm" variant="ghost" onClick={openDialog} aria-label={t("targets.edit")}><Pencil aria-hidden="true" /></Button>
      ) : (
        <Button className="h-11 md:h-9" onClick={openDialog}><Plus aria-hidden="true" />{t("targets.add")}</Button>
      )}
      {open ? (
        <Dialog open onOpenChange={(o) => !o && setOpen(false)}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle className="brand-title text-lg">{t(row ? "targets.editTitle" : "targets.addTitle")}</DialogTitle>
              <DialogDescription>{t("targets.dialogIntro")}</DialogDescription>
            </DialogHeader>
            <div className="grid gap-4">
              <fieldset className="grid gap-2">
                <legend className="mb-1 text-xs font-semibold text-muted-foreground">{t("targets.for")}</legend>
                <div className="flex gap-6">
                  {(["agent", "team"] as const).map((s) => (
                    <label key={s} className="flex min-h-9 items-center gap-2 text-sm">
                      <input type="radio" name="scope" checked={d.scope === s} onChange={() => set({ scope: s, owner: "" })} className="size-4 accent-[#047B95]" />
                      {t(`targets.scopes.${s}`)}
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="space-y-1.5">
                <Label htmlFor="t-owner">{t(d.scope === "agent" ? "targets.person" : "targets.team")}</Label>
                <NativeSelect id="t-owner" value={d.owner} onChange={(e) => set({ owner: e.target.value })}>
                  <option value="">{t("sales.choose")}</option>
                  {owners.map((o) => (
                    <option key={o.id} value={o.id}>{o.name}</option>
                  ))}
                </NativeSelect>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="t-kpi">{t("targets.kpi")}</Label>
                <NativeSelect id="t-kpi" value={d.kpi} onChange={(e) => set({ kpi: e.target.value as TargetKpi })}>
                  {TARGET_KPIS.map((k) => (
                    <option key={k} value={k}>{t(`targets.kpis.${k}`)}</option>
                  ))}
                </NativeSelect>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="t-start">{t("targets.startMonth")}</Label>
                  <NativeSelect id="t-start" value={d.start} onChange={(e) => set({ start: e.target.value, end: e.target.value > d.end ? e.target.value : d.end })}>
                    {choices.map((m) => (
                      <option key={m} value={m}>{formatMonthLabel(m)}</option>
                    ))}
                  </NativeSelect>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="t-end">{t("targets.endMonth")}</Label>
                  <NativeSelect id="t-end" value={d.end} onChange={(e) => set({ end: e.target.value })}>
                    {choices.filter((m) => m >= d.start).map((m) => (
                      <option key={m} value={m}>{formatMonthLabel(m)}</option>
                    ))}
                  </NativeSelect>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="t-value">{t(d.kpi === "revenue" ? "targets.valueRevenue" : "targets.valueUnits")}</Label>
                <Input id="t-value" inputMode="decimal" value={d.value} onChange={(e) => set({ value: e.target.value })} className="h-11 tabular-nums md:h-9" aria-describedby="t-value-hint" />
                <p id="t-value-hint" className="text-xs text-muted-foreground">{t("targets.valueHint")}</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="t-note">{t("targets.note")}</Label>
                <Input id="t-note" value={d.note} maxLength={300} onChange={(e) => set({ note: e.target.value })} className="h-11 md:h-9" />
              </div>
              {result?.error ? <FormMessage error={result.error} /> : null}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>{t("targets.cancel")}</Button>
              <Button type="button" disabled={pending || !ready} onClick={save}>{pending ? t("targets.saving") : t("targets.save")}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

/** Super Admin: remove a target (logged with its values). */
export function DeleteTargetButton({ id, label }: { id: string; label: string }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<ActionResult>();
  const [pending, start] = useTransition();
  return (
    <>
      <Button size="icon-sm" variant="ghost" onClick={() => { setResult(undefined); setOpen(true); }} aria-label={t("targets.delete")}>
        <Trash2 aria-hidden="true" />
      </Button>
      {open ? (
        <Dialog open onOpenChange={(o) => !o && setOpen(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="brand-title text-lg">{t("targets.deleteTitle")}</DialogTitle>
              <DialogDescription>{label}</DialogDescription>
            </DialogHeader>
            {result?.error ? <FormMessage error={result.error} /> : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>{t("targets.cancel")}</Button>
              <Button
                type="button"
                variant="destructive"
                disabled={pending}
                onClick={() => start(async () => { const r = await deleteTarget(id); setResult(r); if (r.ok) setOpen(false); })}
              >
                {t("targets.delete")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}
