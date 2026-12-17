"use client";

import { Fragment, useMemo, useRef, useState, useTransition } from "react";
import { ChevronDown, ChevronRight, Download, Search } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { Empty } from "@/components/dashboard/parts";
import { MonthYearPills } from "@/components/month-year-pills";
import { PILL, PillSelect } from "@/components/pill-select";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatMonthLabel } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { t, type MessageKey } from "@/lib/i18n";
import { formatUSD } from "@/lib/money";
import { sheetTotals, type RunStatus } from "@/lib/payroll";
import { calculatePayroll, finalizePayroll, setReview, type ActionResult } from "@/server/payroll/actions";
import type { Adjustment, Line } from "@/server/payroll/queries";

/**
 * Month (or All months) and Year selectors (separate, owner request 10 Dec 2026) that apply as soon as one changes —
 * filter pills since redesign R10, same `?month=` address. `opening` is the month the page opens on (last month), so
 * that month shows untinted.
 */
export function PayrollMonthPicker({ month, opening }: { month: string; opening: string }) {
  const form = useRef<HTMLFormElement>(null);
  return (
    <form ref={form} className="relative z-20 flex flex-wrap items-center gap-2">
      <MonthYearPills
        key={month}
        value={month}
        current={opening}
        monthLabel={t("payroll.month")}
        allLabel={t("picker.allMonths")}
        onPick={() => requestAnimationFrame(() => form.current?.requestSubmit())}
      />
    </form>
  );
}

export function RunStatusBadge({ status }: { status: RunStatus | null }) {
  if (!status) return <StatusBadge status="reversed" label={t("payroll.status.none")} />;
  return <StatusBadge status={status === "finalized" ? "approved" : status === "under_review" ? "flagged" : "pending"} label={t(`payroll.status.${status}`)} />;
}

/** Calculate / review / finalize, each confirmed. The database refuses anyone not allowed. */
export function RunActions({ month, status, canCalculate, canFinalize, blocked, monthOpen }: {
  month: string; status: RunStatus | null; canCalculate: boolean; canFinalize: boolean; blocked: boolean; monthOpen: boolean;
}) {
  const [confirm, setConfirm] = useState<"calc" | "review" | "draft" | "final" | null>(null);
  const [result, setResult] = useState<ActionResult>();
  const [pending, start] = useTransition();
  const run = (what: NonNullable<typeof confirm>) =>
    start(async () => {
      const r = what === "calc" ? await calculatePayroll(month) : what === "review" ? await setReview(month, true) : what === "draft" ? await setReview(month, false) : await finalizePayroll(month);
      setResult(r);
      setConfirm(null);
    });
  if (status === "finalized") return null;
  const text: Record<NonNullable<typeof confirm>, { title: MessageKey; body: MessageKey; button: MessageKey }> = {
    calc: { title: "payroll.calcTitle", body: "payroll.calcBody", button: status ? "payroll.recalculate" : "payroll.calculate" },
    review: { title: "payroll.reviewTitle", body: "payroll.reviewBody", button: "payroll.sendForReview" },
    draft: { title: "payroll.draftTitle", body: "payroll.draftBody", button: "payroll.toDraft" },
    final: { title: "payroll.finalTitle", body: "payroll.finalBody", button: "payroll.finalize" },
  };
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-2">
        {canCalculate ? <Button className="h-11 md:h-9" variant={status ? "outline" : "default"} onClick={() => setConfirm("calc")}>{t(status ? "payroll.recalculate" : "payroll.calculate")}</Button> : null}
        {canCalculate && status === "draft" ? <Button className="h-11 md:h-9" variant="outline" onClick={() => setConfirm("review")}>{t("payroll.sendForReview")}</Button> : null}
        {canCalculate && status === "under_review" ? <Button className="h-11 md:h-9" variant="ghost" onClick={() => setConfirm("draft")}>{t("payroll.toDraft")}</Button> : null}
        {canFinalize && status === "under_review" ? (
          <Button className="h-11 md:h-9" disabled={blocked || monthOpen} onClick={() => setConfirm("final")} title={blocked ? t("payroll.blockedHint") : monthOpen ? t("payroll.errors.monthOpen") : undefined}>
            {t("payroll.finalize")}
          </Button>
        ) : null}
      </div>
      <FormMessage error={result?.error} notice={result?.ok ? result.message : undefined} />
      {confirm ? (
        <Dialog open onOpenChange={(o) => !o && setConfirm(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="normal-case">{t(text[confirm].title)}</DialogTitle>
              <DialogDescription>{t(text[confirm].body, { month: formatMonthLabel(month.slice(0, 7)) })}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirm(null)}>{t("payroll.cancel")}</Button>
              <Button disabled={pending} onClick={() => run(confirm)}>{t(text[confirm].button)}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}

type SortKey = "line_no" | "full_name" | "grand_total" | "revenue" | "incentive" | "gross";

/** The sheet (November layout) with search, region filter, sorting and the breakdown behind each line. */
export function PayrollSheet({ lines, adjustments, month, explain, finalized, canExport }: {
  lines: Line[]; adjustments: Adjustment[]; month: string; explain: Record<string, string>; finalized: boolean; canExport: boolean;
}) {
  const [q, setQ] = useState("");
  const [group, setGroup] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "line_no", desc: false });
  const [open, setOpen] = useState<string | null>(null);
  const groups = [...new Set(lines.map((l) => l.group_name ?? "—"))];
  const shown = useMemo(() => {
    const list = lines.filter((l) => (!group || (l.group_name ?? "—") === group) && (!q || l.full_name.toLowerCase().includes(q.toLowerCase())));
    return [...list].sort((a, b) => {
      const x = a[sort.key];
      const y = b[sort.key];
      const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
      return sort.desc ? -c : c;
    });
  }, [lines, group, q, sort]);
  const totals = sheetTotals(shown);
  const withAdj = lines.some((l) => l.adjustments !== 0);
  const head = (key: SortKey | null, label: MessageKey, right = false) => (
    <TableHead className={right ? "text-right" : undefined} aria-sort={key && sort.key === key ? (sort.desc ? "descending" : "ascending") : undefined}>
      {key ? (
        <button type="button" className="inline-flex min-h-6 items-center font-semibold hover:text-foreground" onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key !== "full_name" && key !== "line_no" }))}>
          {t(label)}{sort.key === key ? (sort.desc ? " ↓" : " ↑") : ""}
        </button>
      ) : t(label)}
    </TableHead>
  );
  const money = (v: number | null) => (v === null ? "—" : formatUSD(v));
  const cols = 16 + (withAdj ? 1 : 0);

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className={cn(PILL, "w-full cursor-text sm:w-64", q ? "border-brand-highlight/55 bg-brand-highlight/6" : "border-border bg-card")}>
          <Search className="size-4 shrink-0 stroke-2 text-muted-foreground" aria-hidden="true" />
          <span className="sr-only">{t("payroll.search")}</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("payroll.search")}
            className="h-full min-w-0 flex-1 bg-transparent text-base font-semibold text-foreground outline-none placeholder:font-normal placeholder:text-muted-foreground md:text-[13.5px]" />
        </label>
        <PillSelect id="payroll-region" label={t("payroll.col.region")} display={group || t("payroll.allRegions")} blank="" value={group}
          onChange={(e) => setGroup(e.target.value)} pillClassName="max-w-full shrink">
          <option value="">{t("payroll.allRegions")}</option>
          {groups.map((g) => <option key={g} value={g}>{g}</option>)}
        </PillSelect>
      </div>
      {shown.length === 0 ? <Empty text={t("payroll.noLines")} /> : (
        <Table className="min-w-[1280px]">
          <TableHeader>
            <TableRow>
              <TableHead className="w-8"><span className="sr-only">{t("payroll.breakdown")}</span></TableHead>
              {head("line_no", "payroll.col.no", true)}
              {head("full_name", "payroll.col.name")}
              {head(null, "payroll.col.region")}
              {head(null, "payroll.col.ftta", true)}
              {head(null, "payroll.col.fttb", true)}
              {head(null, "payroll.col.ftth", true)}
              {head(null, "payroll.col.lte", true)}
              {head("grand_total", "payroll.col.grandTotal", true)}
              {head(null, "payroll.col.new", true)}
              {head(null, "payroll.col.retention", true)}
              {head("revenue", "payroll.col.revenue", true)}
              {head("incentive", "payroll.col.incentive", true)}
              {head(null, "payroll.col.salary", true)}
              {withAdj ? head(null, "payroll.col.adjustments", true) : null}
              {head("gross", "payroll.col.gross", true)}
              {head(null, "payroll.col.zaad")}
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((l) => {
              const flags = [l.missing_profile && "missing", l.zaad_invalid && "zaad", l.on_hold && "hold", l.mismatch && "mismatch"].filter(Boolean) as string[];
              const isOpen = open === l.id;
              return (
                <Fragment key={l.id}>
                  <TableRow className={flags.length ? "bg-[#F3A843]/10" : undefined}>
                    <TableCell>
                      <button type="button" onClick={() => setOpen(isOpen ? null : l.id)} aria-expanded={isOpen} aria-label={t("payroll.breakdown")} className="text-muted-foreground hover:text-foreground">
                        {isOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                      </button>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{l.line_no}</TableCell>
                    <TableCell className="font-semibold">
                      {l.full_name}
                      {flags.length ? <span className="block text-xs font-normal text-[#B81F3A]">{flags.map((f) => t(`payroll.flags.${f}` as MessageKey)).join(" · ")}</span> : null}
                    </TableCell>
                    <TableCell className="text-sm">{l.group_name ?? "—"}</TableCell>
                    {[l.ftta, l.fttb, l.ftth, l.lte, l.grand_total, l.new_units, l.retention_units].map((v, i) => (
                      <TableCell key={i} className={`text-right tabular-nums ${i === 4 ? "font-semibold" : ""}`}>{v}</TableCell>
                    ))}
                    <TableCell className="text-right tabular-nums">{formatUSD(l.revenue)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatUSD(l.incentive)}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(l.base_salary)}</TableCell>
                    {withAdj ? <TableCell className="text-right tabular-nums">{l.adjustments ? formatUSD(l.adjustments) : "—"}</TableCell> : null}
                    <TableCell className="text-right font-semibold tabular-nums">{formatUSD(l.gross)}</TableCell>
                    <TableCell className="font-mono text-sm">{l.zaad_number ?? "—"}</TableCell>
                  </TableRow>
                  {isOpen ? (
                    <TableRow className="bg-muted/30 hover:bg-muted/30">
                      <TableCell />
                      <TableCell colSpan={cols - 1} className="whitespace-normal">
                        <dl className="grid gap-x-6 gap-y-1.5 py-1 text-[13.5px] sm:grid-cols-2">
                          <div><dt className="inline text-muted-foreground">{t("payroll.rule")}: </dt><dd className="inline font-semibold">{l.pay_rule ? t(`payroll.rules.${l.pay_rule}` as MessageKey) : t("payroll.noProfile")}</dd></div>
                          <div><dt className="inline text-muted-foreground">{t("payroll.col.incentive")}: </dt><dd className="inline">{explain[l.id]}</dd></div>
                          <div>
                            <dt className="inline text-muted-foreground">{t("payroll.col.salary")}: </dt>
                            <dd className="inline">
                              {l.base_salary === null ? t("payroll.salaryElsewhere") : l.days_worked !== null
                                ? t("payroll.partMonth", { full: formatUSD(l.base_full ?? 0), days: l.days_worked })
                                : t("payroll.fullMonth", { full: formatUSD(l.base_full ?? 0) })}
                            </dd>
                          </div>
                          {adjustments.filter((a) => a.user_id === l.user_id).map((a) => (
                            <div key={a.id}><dt className="inline text-muted-foreground">{t("payroll.col.adjustments")}: </dt><dd className="inline">{formatUSD(a.amount)} — {a.reason}</dd></div>
                          ))}
                          {finalized || canExport ? (
                            <div>
                              <a className="inline-flex items-center gap-1 font-semibold text-brand-link hover:underline" href={`/api/payroll/${month}?format=payslip&user=${l.user_id}`} download>
                                <Download className="size-4" aria-hidden="true" />{t("payroll.payslip")}
                              </a>
                            </div>
                          ) : null}
                        </dl>
                      </TableCell>
                    </TableRow>
                  ) : null}
                </Fragment>
              );
            })}
            {shown.length > 0 ? (
              <TableRow className="bg-muted/40 font-semibold hover:bg-muted/40">
                <TableCell />
                <TableCell />
                <TableCell>{t("payroll.total")}</TableCell>
                <TableCell />
                {[totals.ftta, totals.fttb, totals.ftth, totals.lte, totals.grand_total, totals.new_units, totals.retention_units].map((v, i) => (
                  <TableCell key={i} className="text-right tabular-nums">{v}</TableCell>
                ))}
                <TableCell className="text-right tabular-nums">{formatUSD(totals.revenue)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatUSD(totals.incentive)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatUSD(totals.base_salary)}</TableCell>
                {withAdj ? <TableCell className="text-right tabular-nums">{formatUSD(totals.adjustments)}</TableCell> : null}
                <TableCell className="text-right tabular-nums">{formatUSD(totals.gross)}</TableCell>
                <TableCell />
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
