import type { Metadata } from "next";
import Link from "next/link";
import { Calculator, Download, TriangleAlert } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { OverviewKpi } from "@/components/dashboard/overview";
import { Empty, formatCount } from "@/components/dashboard/parts";
import { Notice } from "@/components/notice";
import { ListSkeleton } from "@/components/page-skeleton";
import { CARD, PAD, Panel } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { businessMonth, formatBusinessDateTime, formatMonthLabel, isWholeYear, monthsOfPick, pickedMonth } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { formatUSD } from "@/lib/money";
import { sheetTotals } from "@/lib/payroll";
import { monthStart, recentMonths } from "@/lib/sales";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { can, getAccess } from "@/server/auth/access";
import { getSessionId } from "@/server/auth/session";
import { getAdjustments, getLines, getMyLines, getRun } from "@/server/payroll/queries";
import { explainIncentive } from "@/server/payroll/sheet";
import { Banknote, CircleDollarSign, Coins, ShoppingBag, UsersRound, Wallet } from "lucide-react";
import { PayrollShell } from "./payroll-shell";
import { PayrollMonthPicker, PayrollSheet, RunActions, RunStatusBadge } from "./payroll-ui";

export const metadata: Metadata = { title: t("nav.payroll") };

type Search = Promise<Record<string, string | string[] | undefined>>;

/** An agent's own finalized payroll lines (payroll.read own): one payslip per month. */
async function MyPayslips() {
  const supabase = await createSupabaseServerClient();
  const ids = supabase ? await getSessionId(supabase) : null;
  const lines = ids ? await getMyLines(ids.userId) : [];
  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <p className="max-w-3xl text-[13.5px] text-muted-foreground">{t("payroll.myIntro")}</p>
      <Panel title={t("payroll.myTitle")} description={lines.length ? t(lines.length === 1 ? "payroll.payslipsOne" : "payroll.payslipsCount", { n: formatCount(lines.length) }) : undefined}>
        {lines.length === 0 ? <Empty text={t("payroll.noPayslips")} /> : (
        <Table className="min-w-[640px]">
          <TableHeader>
            <TableRow>
              <TableHead>{t("payroll.month")}</TableHead>
              <TableHead className="text-right">{t("payroll.col.grandTotal")}</TableHead>
              <TableHead className="text-right">{t("payroll.col.incentive")}</TableHead>
              <TableHead className="text-right">{t("payroll.col.salary")}</TableHead>
              <TableHead className="text-right">{t("payroll.col.gross")}</TableHead>
              <TableHead><span className="sr-only">{t("payroll.payslip")}</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {lines.map((l) => (
              <TableRow key={l.id}>
                <TableCell className="font-semibold text-foreground">{formatMonthLabel(l.month.slice(0, 7))}</TableCell>
                <TableCell className="text-right tabular-nums">{l.grand_total}</TableCell>
                <TableCell className="text-right tabular-nums">{formatUSD(l.incentive)}</TableCell>
                <TableCell className="text-right tabular-nums">{l.base_salary === null ? t("payroll.salaryElsewhereShort") : formatUSD(l.base_salary)}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{formatUSD(l.gross)}</TableCell>
                <TableCell className="text-right">
                  <a href={`/api/payroll/${l.month}?format=payslip&user=${l.user_id}`} download className="inline-flex items-center gap-1 text-sm font-semibold text-brand-link hover:underline">
                    <Download className="size-4" aria-hidden="true" />{t("payroll.payslip")}
                  </a>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        )}
      </Panel>
    </div>
  );
}

/**
 * All months of a year (owner request, 10 Dec 2026): each started month's payroll status and totals, read-only,
 * from the same run and line lists as the month view. A month is opened to calculate, review, finalize or export.
 */
async function PayrollYear({ year, current }: { year: string; current: string }) {
  const keys = monthsOfPick(year, current).reverse();
  const months = await Promise.all(
    keys.map(async (key) => {
      const run = await getRun(monthStart(key));
      const lines = run ? await getLines(run.id) : [];
      return { key, run, people: lines.length, totals: sheetTotals(lines) };
    })
  );
  const sum = (k: "grand_total" | "revenue" | "incentive" | "base_salary" | "gross") => Math.round(months.reduce((s, m) => s + m.totals[k], 0) * 100) / 100;
  return (
    <Panel title={t("payroll.yearTitle", { year })} description={t("payroll.yearIntro")}>
      {months.length === 0 ? <Empty text={t("payroll.yearNotStarted", { year })} /> : (
        <Table className="min-w-[760px]">
          <TableHeader>
            <TableRow>
              <TableHead>{t("payroll.month")}</TableHead>
              <TableHead>{t("payroll.yearStatus")}</TableHead>
              <TableHead className="text-right">{t("payroll.kpi.people")}</TableHead>
              <TableHead className="text-right">{t("payroll.kpi.units")}</TableHead>
              <TableHead className="text-right">{t("payroll.kpi.revenue")}</TableHead>
              <TableHead className="text-right">{t("payroll.kpi.incentives")}</TableHead>
              <TableHead className="text-right">{t("payroll.kpi.salaries")}</TableHead>
              <TableHead className="text-right">{t("payroll.kpi.gross")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(
              <>
                {months.map((m) => (
                  <TableRow key={m.key}>
                    <TableCell className="font-semibold">
                      <Link href={`/payroll?month=${m.key}`} className="text-brand-link underline-offset-4 hover:underline">{formatMonthLabel(m.key)}</Link>
                    </TableCell>
                    <TableCell><RunStatusBadge status={m.run?.status ?? null} /></TableCell>
                    <TableCell className="text-right tabular-nums">{m.run ? formatCount(m.people) : "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{m.run ? formatCount(m.totals.grand_total) : "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{m.run ? formatUSD(m.totals.revenue) : "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{m.run ? formatUSD(m.totals.incentive) : "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{m.run ? formatUSD(m.totals.base_salary) : "—"}</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{m.run ? formatUSD(m.totals.gross) : "—"}</TableCell>
                  </TableRow>
                ))}
                <TableRow className="bg-muted/40 font-semibold text-foreground hover:bg-muted/40">
                  <TableCell>{t("payroll.yearTotal", { year })}</TableCell>
                  <TableCell />
                  <TableCell className="text-right">—</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCount(sum("grand_total"))}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatUSD(sum("revenue"))}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatUSD(sum("incentive"))}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatUSD(sum("base_salary"))}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatUSD(sum("gross"))}</TableCell>
                </TableRow>
              </>
            )}
          </TableBody>
        </Table>
      )}
    </Panel>
  );
}

/** The month's payroll (FR-PAY-01…15, D-46) for Finance, Auditor and Super Admin. */
async function Payroll({ searchParams }: { searchParams: Search }) {
  const access = await getAccess();
  if (!can(access, "payroll.read")) return <AccessDenied />;
  if (access.permissions["payroll.read"] !== "all") return <MyPayslips />;
  const params = await searchParams;
  const current = businessMonth(new Date());
  // Opens on last month, as before; any month from 2026 to 2036, or All months of a year, can be picked (owner request,
  // 10 Dec 2026).
  const opening = recentMonths(current, 1)[1];
  const month = pickedMonth(params.month, current, { wholeYear: true, fallback: opening });
  if (isWholeYear(month)) {
    return (
      <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
        <PayrollMonthPicker month={month} opening={opening} />
        <p className="max-w-4xl text-[13.5px] text-muted-foreground">{t("payroll.intro")}</p>
        <PayrollYear year={month} current={current} />
      </div>
    );
  }
  const m = monthStart(month);
  const run = await getRun(m);
  const [lines, adjustments] = run ? await Promise.all([getLines(run.id), getAdjustments(run.id)]) : [[], []];
  const totals = sheetTotals(lines);
  const flagged = lines.filter((l) => l.missing_profile || l.zaad_invalid || l.on_hold || l.mismatch);
  const canCalculate = access.permissions["payroll.calculate"] === "all";
  const canFinalize = access.permissions["payroll.finalize"] === "all";
  const explain = Object.fromEntries(lines.map((l) => [l.id, explainIncentive(l)]));

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <PayrollMonthPicker month={month} opening={opening} />
      <p className="max-w-4xl text-[13.5px] text-muted-foreground">{t("payroll.intro")}</p>
      <section className={`${CARD} ${PAD} flex flex-col gap-4`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-lg leading-snug text-foreground normal-case">{formatMonthLabel(month)}</h2>
              <RunStatusBadge status={run?.status ?? null} />
            </div>
            {run?.calculated_at ? <span className="text-[13px] text-muted-foreground">{t("payroll.calculatedAt", { at: formatBusinessDateTime(new Date(run.calculated_at)) })}</span> : null}
            {run?.finalized_at ? <span className="text-[13px] text-muted-foreground">{t("payroll.finalizedAt", { at: formatBusinessDateTime(new Date(run.finalized_at)) })}</span> : null}
          </div>
          {run && lines.length ? (
            <div className="flex flex-wrap gap-2">
              {(["xlsx", "pdf"] as const).map((f) => (
                <Button key={f} asChild variant="outline" className="h-11 md:h-9">
                  <a href={`/api/payroll/${m}?format=${f}`} download><Download aria-hidden="true" />{t(f === "xlsx" ? "reports.exportXlsx" : "reports.exportPdf")}</a>
                </Button>
              ))}
            </div>
          ) : null}
        </div>
        {run?.status !== "finalized" && (canCalculate || canFinalize) ? (
          <div className="border-t border-border/60 pt-4">
            <RunActions month={m} status={run?.status ?? null} canCalculate={canCalculate} canFinalize={canFinalize} blocked={flagged.length > 0} monthOpen={month >= current} />
          </div>
        ) : null}
      </section>

      {run ? (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-3.5 xl:gap-4">
            <OverviewKpi icon={UsersRound} zero={lines.length === 0} label={t("payroll.kpi.people")} value={formatCount(lines.length)} wrapLabel />
            <OverviewKpi icon={ShoppingBag} zero={totals.grand_total === 0} label={t("payroll.kpi.units")} value={formatCount(totals.grand_total)} wrapLabel />
            <OverviewKpi icon={CircleDollarSign} zero={totals.revenue === 0} label={t("payroll.kpi.revenue")} value={formatUSD(totals.revenue)} wrapLabel />
            <OverviewKpi icon={Coins} zero={totals.incentive === 0} label={t("payroll.kpi.incentives")} value={formatUSD(totals.incentive)} wrapLabel />
            <OverviewKpi icon={Banknote} zero={totals.base_salary === 0} label={t("payroll.kpi.salaries")} value={formatUSD(totals.base_salary)} wrapLabel />
            <OverviewKpi icon={Wallet} zero={totals.gross === 0} label={t("payroll.kpi.gross")} value={formatUSD(totals.gross)} wrapLabel />
          </div>
          {flagged.length ? (
            <section className="flex flex-col gap-2 rounded-[12px] border border-brand-warning bg-card px-4 py-3.5">
              <p className="flex items-center gap-2.5 text-[13.5px] font-semibold text-foreground">
                <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-brand-warning/20">
                  <TriangleAlert className="size-4 stroke-[1.9]" />
                </span>
                {t("payroll.warningsTitle", { n: flagged.length })}
              </p>
              <ul className="list-disc pl-[3.25rem] text-[13.5px] text-muted-foreground">
                {flagged.map((l) => (
                  <li key={l.id}>
                    <span className="font-semibold text-foreground">{l.full_name}</span>: {[l.missing_profile && "missing", l.zaad_invalid && "zaad", l.on_hold && "hold", l.mismatch && "mismatch"].filter(Boolean).map((f) => t(`payroll.flagsLong.${f}` as MessageKey)).join("; ")}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {lines.length === 0 ? (
            <Notice icon={Calculator} tone="brand" dashed body={t("payroll.emptyMonth", { month: formatMonthLabel(m.slice(0, 7)) })} />
          ) : (
            <Panel title={t("payroll.sheetBox")} description={t(lines.length === 1 ? "payroll.peopleOne" : "payroll.peopleCount", { n: formatCount(lines.length) })}>
              <PayrollSheet lines={lines} adjustments={adjustments} month={m} explain={explain} finalized={run.status === "finalized"} canExport />
            </Panel>
          )}
        </>
      ) : (
        <Notice icon={Calculator} tone="brand" dashed body={t(canCalculate ? "payroll.notCalculated" : "payroll.notCalculatedRead")} />
      )}
    </div>
  );
}

export default function PayrollPage({ searchParams }: { searchParams: Search }) {
  return (
    <PayrollShell tabs="access" fallback={<ListSkeleton pills={2} tiles={6} />}>
      <Payroll searchParams={searchParams} />
    </PayrollShell>
  );
}

