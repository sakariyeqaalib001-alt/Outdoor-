import type { Metadata } from "next";
import { AccessDenied } from "@/components/access-denied";
import { Empty } from "@/components/dashboard/parts";
import { PanelsSkeleton } from "@/components/page-skeleton";
import { Panel } from "@/components/panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { businessMonth, formatMonthLabel } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { formatUSD } from "@/lib/money";
import { PAY_RULES } from "@/lib/payroll";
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
  const nextMonth = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`;
  const [rules, groups] = await Promise.all([getRules(), getGroups()]);
  const now = `${current}-01`;

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <Panel title={t("payroll.rulesTitle")} description={t("payroll.rulesIntro")}>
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
                  <TableCell className={r.id === active?.id ? "font-semibold text-foreground" : undefined}>{t(`payroll.rules.${code}` as MessageKey)}</TableCell>
                  <TableCell>{formatMonthLabel(r.effective_month.slice(0, 7))}{r.id === active?.id ? ` · ${t("payroll.inForce")}` : ""}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.pays_salary ? formatUSD(r.base_salary) : t("payroll.salaryElsewhereShort")}</TableCell>
                  <TableCell className="min-w-64 text-sm whitespace-normal">{t(`payroll.modes.${r.incentive_mode}` as MessageKey, { thr: r.threshold, rate: formatUSD(r.rate) })} <span className="text-muted-foreground">({explainIncentive({ incentive_mode: r.incentive_mode, threshold: r.threshold, rate: r.rate, grand_total: 16 })})</span></TableCell>
                  <TableCell className="text-right tabular-nums">{r.band_target}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.band_baseline}</TableCell>
                  {manage ? <TableCell>{r.id === active?.id ? <RuleDialog rule={r} current={current} next={nextMonth} /> : null}</TableCell> : null}
                </TableRow>
              ));
            })}
          </TableBody>
        </Table>
        <p className="text-xs text-muted-foreground">{t("payroll.partMonthRule")}</p>
      </Panel>

      <Panel title={t("payroll.groupsTitle")} description={t("payroll.groupsBody")} action={manage ? <GroupDialog /> : undefined}>
        {groups.length === 0 ? <Empty text={t("payroll.noGroups")} /> : (
          <Table className="min-w-[420px]">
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
                  <TableCell className="font-semibold text-foreground">{g.name}</TableCell>
                  <TableCell>{t(g.is_active ? "reports.yes" : "reports.no")}</TableCell>
                  {manage ? <TableCell><GroupDialog group={g} /></TableCell> : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>
    </div>
  );
}

export default function RulesPage() {
  return (
    <PayrollShell tabs fallback={<PanelsSkeleton count={2} />}>
      <Rules />
    </PayrollShell>
  );
}
