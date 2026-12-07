import type { Metadata } from "next";
import { Suspense } from "react";
import { AccessDenied } from "@/components/access-denied";
import { Section } from "@/components/dashboard/parts";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { businessMonth, formatMonthLabel } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { formatUSD } from "@/lib/money";
import { PAY_RULES } from "@/lib/payroll";
import { recentMonths } from "@/lib/sales";
import { can, getAccess } from "@/server/auth/access";
import { getGroups, getRules } from "@/server/payroll/queries";
import { explainIncentive } from "@/server/payroll/sheet";
import { PayrollShell } from "../payroll-shell";
import { GroupDialog, RuleDialog } from "./rules-ui";

export const metadata: Metadata = { title: t("payroll.tabRules") };

/** The four pay rules of D-46 (current values and history) and the payroll groups. Super Admin edits; Finance reads. */
async function Rules() {
  const access = await getAccess();
  const manage = can(access, "settings.manage");
  if (!manage && access.permissions["payroll.read"] !== "all") return <AccessDenied />;
  const current = businessMonth(new Date());
  const [y, m] = current.split("-").map(Number);
  const next = new Date(Date.UTC(y, m, 1));
  const months = [`${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`, ...recentMonths(current, 12)];
  const [rules, groups] = await Promise.all([getRules(), getGroups()]);
  const now = `${current}-01`;

  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">{t("payroll.rulesIntro")}</p>
      <div className="overflow-x-auto rounded-lg border bg-white">
        <Table className="min-w-[900px]">
          <TableHeader>
            <TableRow>
              <TableHead>{t("payroll.rule")}</TableHead>
              <TableHead>{t("payroll.effectiveFrom")}</TableHead>
              <TableHead className="text-right">{t("payroll.col.salary")}</TableHead>
              <TableHead>{t("payroll.col.incentive")}</TableHead>
              <TableHead className="text-right">{t("payroll.bandTarget")}</TableHead>
              <TableHead className="text-right">{t("payroll.bandBaseline")}</TableHead>
              {manage ? <TableHead className="w-12"><span className="sr-only">{t("payroll.editRule")}</span></TableHead> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {PAY_RULES.map((code) => {
              const versions = rules.filter((r) => r.code === code);
              const active = versions.find((r) => r.effective_month <= now) ?? versions[versions.length - 1];
              return versions.map((r) => (
                <TableRow key={r.id} className={r.id === active?.id ? undefined : "text-muted-foreground"}>
                  <TableCell className={r.id === active?.id ? "font-semibold" : undefined}>{t(`payroll.rules.${code}` as MessageKey)}</TableCell>
                  <TableCell>{formatMonthLabel(r.effective_month.slice(0, 7))}{r.id === active?.id ? ` · ${t("payroll.inForce")}` : ""}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.pays_salary ? formatUSD(r.base_salary) : t("payroll.salaryElsewhereShort")}</TableCell>
                  <TableCell className="text-sm">{t(`payroll.modes.${r.incentive_mode}` as MessageKey, { thr: r.threshold, rate: formatUSD(r.rate) })} <span className="text-muted-foreground">({explainIncentive({ incentive_mode: r.incentive_mode, threshold: r.threshold, rate: r.rate, grand_total: 16 })})</span></TableCell>
                  <TableCell className="text-right tabular-nums">{r.band_target}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.band_baseline}</TableCell>
                  {manage ? <TableCell>{r.id === active?.id ? <RuleDialog rule={r} months={months} /> : null}</TableCell> : null}
                </TableRow>
              ));
            })}
          </TableBody>
        </Table>
      </div>
      <p className="text-xs text-muted-foreground">{t("payroll.partMonthRule")}</p>

      <Section title={t("payroll.groupsTitle")} description={t("payroll.groupsBody")} action={manage ? <GroupDialog /> : undefined}>
        <div className="-mx-4 -mb-4 overflow-x-auto border-t">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-right">{t("payroll.groupOrder")}</TableHead>
                <TableHead>{t("payroll.groupName")}</TableHead>
                <TableHead>{t("payroll.groupActive")}</TableHead>
                {manage ? <TableHead className="w-12"><span className="sr-only">{t("payroll.editGroup")}</span></TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {groups.map((g) => (
                <TableRow key={g.id}>
                  <TableCell className="text-right tabular-nums">{g.sort_order}</TableCell>
                  <TableCell className="font-semibold">{g.name}</TableCell>
                  <TableCell>{t(g.is_active ? "reports.yes" : "reports.no")}</TableCell>
                  {manage ? <TableCell><GroupDialog group={g} /></TableCell> : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Section>
    </div>
  );
}

export default function RulesPage() {
  return (
    <PayrollShell tabs>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <Rules />
      </Suspense>
    </PayrollShell>
  );
}
