import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Download } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { KpiCard, formatCount } from "@/components/dashboard/parts";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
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
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">{t("payroll.myIntro")}</p>
      <div className="overflow-x-auto rounded-lg border bg-white">
        <Table>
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
            {lines.length === 0 ? (
              <TableRow><TableCell colSpan={6} className="py-10 text-center text-muted-foreground">{t("payroll.noPayslips")}</TableCell></TableRow>
            ) : lines.map((l) => (
              <TableRow key={l.id}>
                <TableCell className="font-semibold">{formatMonthLabel(l.month.slice(0, 7))}</TableCell>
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
      </div>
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
    <div className="grid gap-2">
      <h2 className="text-base font-semibold text-foreground normal-case">{t("payroll.yearTitle", { year })}</h2>
      <p className="text-sm text-muted-foreground">{t("payroll.yearIntro")}</p>
      <div className="overflow-x-auto rounded-lg border bg-white">
        <Table>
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
            {months.length === 0 ? (
              <TableRow><TableCell colSpan={8} className="py-10 text-center text-muted-foreground">{t("payroll.yearNotStarted", { year })}</TableCell></TableRow>
            ) : (
              <>
                {months.map((m) => (
                  <TableRow key={m.key}>
                    <TableCell className="font-semibold">
                      <Link href={`/payroll?month=${m.key}`} className="text-brand-link hover:underline">{formatMonthLabel(m.key)}</Link>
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
                <TableRow className="bg-muted/40 font-semibold">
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
      </div>
    </div>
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
  const month = pickedMonth(params.month, current, { wholeYear: true, fallback: recentMonths(current, 1)[1] });
  if (isWholeYear(month)) {
    return (
      <div className="grid gap-4">
        <p className="text-sm text-muted-foreground">{t("payroll.intro")}</p>
        <PayrollMonthPicker month={month} current={current} />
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
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">{t("payroll.intro")}</p>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-4">
          <PayrollMonthPicker month={month} current={current} />
          <div className="grid gap-1 pb-1">
            <RunStatusBadge status={run?.status ?? null} />
            {run?.calculated_at ? <span className="text-xs text-muted-foreground">{t("payroll.calculatedAt", { at: formatBusinessDateTime(new Date(run.calculated_at)) })}</span> : null}
            {run?.finalized_at ? <span className="text-xs text-muted-foreground">{t("payroll.finalizedAt", { at: formatBusinessDateTime(new Date(run.finalized_at)) })}</span> : null}
          </div>
        </div>
        {run && lines.length ? (
          <div className="flex gap-2">
            {(["xlsx", "pdf"] as const).map((f) => (
              <Button key={f} asChild variant="outline">
                <a href={`/api/payroll/${m}?format=${f}`} download><Download aria-hidden="true" />{t(f === "xlsx" ? "reports.exportXlsx" : "reports.exportPdf")}</a>
              </Button>
            ))}
          </div>
        ) : null}
      </div>
      <RunActions month={m} status={run?.status ?? null} canCalculate={canCalculate} canFinalize={canFinalize} blocked={flagged.length > 0} monthOpen={month >= current} />

      {run ? (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <KpiCard icon={UsersRound} label={t("payroll.kpi.people")} value={formatCount(lines.length)} basis={null} size="md" />
            <KpiCard icon={ShoppingBag} label={t("payroll.kpi.units")} value={formatCount(totals.grand_total)} basis={null} size="md" />
            <KpiCard icon={CircleDollarSign} label={t("payroll.kpi.revenue")} value={formatUSD(totals.revenue)} basis={null} size="md" />
            <KpiCard icon={Coins} label={t("payroll.kpi.incentives")} value={formatUSD(totals.incentive)} basis={null} size="md" />
            <KpiCard icon={Banknote} label={t("payroll.kpi.salaries")} value={formatUSD(totals.base_salary)} basis={null} size="md" />
            <KpiCard icon={Wallet} label={t("payroll.kpi.gross")} value={formatUSD(totals.gross)} basis={null} size="md" />
          </div>
          {flagged.length ? (
            <div className="rounded-lg border border-[#F3A843] bg-white p-4 text-sm">
              <p className="font-semibold">{t("payroll.warningsTitle", { n: flagged.length })}</p>
              <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                {flagged.map((l) => (
                  <li key={l.id}>
                    {l.full_name}: {[l.missing_profile && "missing", l.zaad_invalid && "zaad", l.on_hold && "hold", l.mismatch && "mismatch"].filter(Boolean).map((f) => t(`payroll.flagsLong.${f}` as MessageKey)).join("; ")}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {lines.length === 0 ? (
            <p className="rounded-lg border bg-white p-6 text-center text-sm text-muted-foreground">{t("payroll.emptyMonth", { month: formatMonthLabel(m.slice(0, 7)) })}</p>
          ) : (
            <PayrollSheet lines={lines} adjustments={adjustments} month={m} explain={explain} finalized={run.status === "finalized"} canExport />
          )}
        </>
      ) : (
        <p className="rounded-lg border bg-white p-6 text-center text-sm text-muted-foreground">{t(canCalculate ? "payroll.notCalculated" : "payroll.notCalculatedRead")}</p>
      )}
    </div>
  );
}

export default function PayrollPage({ searchParams }: { searchParams: Search }) {
  return (
    <Suspense fallback={<Skeleton className="m-6 h-96" />}>
      <PayrollFrame searchParams={searchParams} />
    </Suspense>
  );
}

async function PayrollFrame({ searchParams }: { searchParams: Search }) {
  const access = await getAccess();
  const tabs = access.permissions["payroll.read"] === "all" || can(access, "settings.manage");
  return (
    <PayrollShell tabs={tabs}>
      <Payroll searchParams={searchParams} />
    </PayrollShell>
  );
}

