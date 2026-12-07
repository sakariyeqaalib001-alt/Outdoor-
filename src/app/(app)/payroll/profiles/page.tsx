import type { Metadata } from "next";
import { Suspense } from "react";
import { AccessDenied } from "@/components/access-denied";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { businessMonth, formatBusinessDate, formatMonthLabel } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { formatUSD } from "@/lib/money";
import { monthStart, recentMonths } from "@/lib/sales";
import { can, getAccess } from "@/server/auth/access";
import { getGroups, getPayrollPeople } from "@/server/payroll/queries";
import { PayrollShell } from "../payroll-shell";
import { ProfileDialog } from "./profile-ui";

export const metadata: Metadata = { title: t("payroll.tabProfiles") };

/** Payroll profiles (D-46): rule, region, salary, ZAAD and order per person. Super Admin edits; Finance reads. */
async function Profiles() {
  const access = await getAccess();
  const manage = can(access, "settings.manage");
  if (!manage && access.permissions["payroll.read"] !== "all") return <AccessDenied />;
  const current = businessMonth(new Date());
  const [y, m] = current.split("-").map(Number);
  const ahead = [2, 1].map((i) => {
    const d = new Date(Date.UTC(y, m - 1 + i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
  const months = [...ahead, ...recentMonths(current, 12)];
  const [people, groups] = await Promise.all([getPayrollPeople(monthStart(current)), getGroups()]);
  const missing = people.filter((p) => p.is_active && !p.profile_id).length;

  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">{t("payroll.profilesIntro", { month: formatMonthLabel(current) })}</p>
      {missing ? <p className="rounded-lg border border-[#F3A843] bg-white p-3 text-sm">{t("payroll.missingProfiles", { n: missing })}</p> : null}
      <div className="overflow-x-auto rounded-lg border bg-white">
        <Table className="min-w-[980px]">
          <TableHeader>
            <TableRow>
              <TableHead>{t("payroll.col.name")}</TableHead>
              <TableHead>{t("payroll.col.region")}</TableHead>
              <TableHead>{t("payroll.rule")}</TableHead>
              <TableHead className="text-right">{t("payroll.col.salary")}</TableHead>
              <TableHead>{t("payroll.col.zaad")}</TableHead>
              <TableHead>{t("payroll.startEnd")}</TableHead>
              <TableHead>{t("payroll.effectiveFrom")}</TableHead>
              {manage ? <TableHead className="w-12"><span className="sr-only">{t("payroll.editProfile")}</span></TableHead> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {people.map((p) => (
              <TableRow key={p.user_id} className={!p.profile_id && p.is_active ? "bg-[#F3A843]/10" : undefined}>
                <TableCell className="font-semibold">
                  {p.full_name}
                  {!p.is_active ? <span className="ml-2 text-xs font-normal text-muted-foreground">{t("targets.inactive")}</span> : null}
                  {p.roles.includes("team_leader") ? <span className="ml-2 text-xs font-normal text-muted-foreground">{t("payroll.teamLeader")}</span> : null}
                </TableCell>
                <TableCell>{p.group_name ?? "—"}</TableCell>
                <TableCell>{p.pay_rule ? t(`payroll.rules.${p.pay_rule}` as MessageKey) : <span className="text-[#B81F3A]">{t("payroll.noProfile")}</span>}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {p.pay_rule === "permanent" ? t("payroll.salaryElsewhereShort") : p.base_salary !== null ? formatUSD(p.base_salary) : p.pay_rule ? t("payroll.ruleSalary") : "—"}
                </TableCell>
                <TableCell className="font-mono text-sm">{p.zaad_number ?? "—"}</TableCell>
                <TableCell className="text-sm tabular-nums">
                  {formatBusinessDate(new Date(`${p.start_date}T12:00:00Z`))}{p.end_date ? ` – ${formatBusinessDate(new Date(`${p.end_date}T12:00:00Z`))}` : ""}
                </TableCell>
                <TableCell className="text-sm">{p.effective_month ? formatMonthLabel(p.effective_month.slice(0, 7)) : "—"}</TableCell>
                {manage ? <TableCell><ProfileDialog person={p} groups={groups} months={months} month={current} /></TableCell> : null}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

export default function ProfilesPage() {
  return (
    <PayrollShell tabs>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <Profiles />
      </Suspense>
    </PayrollShell>
  );
}
