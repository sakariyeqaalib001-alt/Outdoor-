"use client";

import { useActionState, useState, useTransition } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { Empty, formatCount } from "@/components/dashboard/parts";
import { Panel } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateOnly } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { deleteHoliday, saveHoliday, type SettingsResult } from "@/server/settings/actions";
import type { HolidayRow } from "@/server/settings/queries";

function HolidayDialog({ holiday, onClose }: { holiday?: HolidayRow; onClose: () => void }) {
  const [state, action, pending] = useActionState(saveHoliday, undefined);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="normal-case">{t(holiday ? "settings.editHolidayTitle" : "settings.addHolidayTitle")}</DialogTitle>
        </DialogHeader>
        <form action={action} className="space-y-4">
          {holiday ? <input type="hidden" name="id" value={holiday.id} /> : null}
          <div className="space-y-1.5">
            <Label htmlFor="date">{t("settings.date")}</Label>
            <Input id="date" name="date" type="date" required defaultValue={holiday?.holiday_date} className="h-11 md:h-9" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="name">{t("settings.name")}</Label>
            <Input id="name" name="name" required minLength={2} maxLength={80} defaultValue={holiday?.name} className="h-11 md:h-9" />
          </div>
          <FormMessage error={state?.error} notice={state?.ok ? state.message : undefined} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>{t("settings.close")}</Button>
            <Button type="submit" disabled={pending}>{pending ? t("settings.saving") : t("settings.save")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Settings → Public holidays (FR-LEAVE-07, D-18). */
export function HolidaysView({ holidays }: { holidays: HolidayRow[] }) {
  const [editing, setEditing] = useState<{ holiday?: HolidayRow; key: number } | null>(null);
  const [result, setResult] = useState<SettingsResult>();
  const [pending, startTransition] = useTransition();

  const remove = (h: HolidayRow) => {
    if (!window.confirm(`${t("settings.confirmDelete")}\n${formatDateOnly(h.holiday_date)} — ${h.name}`)) return;
    startTransition(async () => setResult(await deleteHoliday(h.id)));
  };

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <FormMessage error={result?.error} />
      <Panel
        title={t("settings.holidaysTitle")}
        description={`${t("settings.holidaysIntro")} ${t(holidays.length === 1 ? "settings.holidaysOne" : "settings.holidaysMany", { n: formatCount(holidays.length) })}`}
        action={
          <Button onClick={() => setEditing({ key: Date.now() })} className="h-11 md:h-9">
            <Plus aria-hidden="true" />
            {t("settings.addHoliday")}
          </Button>
        }
      >
        {holidays.length === 0 ? <Empty text={t("settings.noHolidays")} /> : (
        <Table className="min-w-[420px]">
          <TableHeader>
            <TableRow>
              <TableHead>{t("settings.date")}</TableHead>
              <TableHead>{t("settings.name")}</TableHead>
              <TableHead className="w-24"><span className="sr-only">{t("settings.edit")}</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(
              holidays.map((h) => (
                <TableRow key={h.id}>
                  <TableCell className="tabular-nums">{formatDateOnly(h.holiday_date)}</TableCell>
                  <TableCell className="font-semibold text-foreground">{h.name}</TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" size="icon" aria-label={`${t("settings.editHoliday")}: ${h.name}`} onClick={() => setEditing({ holiday: h, key: Date.now() })}>
                        <Pencil aria-hidden="true" />
                      </Button>
                      <Button variant="ghost" size="icon" disabled={pending} aria-label={`${t("settings.delete")}: ${h.name}`} onClick={() => remove(h)}>
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        )}
      </Panel>
      {editing ? <HolidayDialog key={editing.key} holiday={editing.holiday} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}
