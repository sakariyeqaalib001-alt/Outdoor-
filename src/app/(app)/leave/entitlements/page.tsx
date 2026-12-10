import type { Metadata } from "next";
import { Suspense } from "react";
import { AccessDenied } from "@/components/access-denied";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { businessToday, pickerYears } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { getAccess } from "@/server/auth/access";
import { getLeavePeople } from "@/server/leave/queries";
import { LeaveShell } from "../leave-shell";
import { EntitlementDialog, LeaveFilters } from "../leave-ui";

export const metadata: Metadata = { title: t("leave.tabEntitlements") };

type Search = Promise<Record<string, string | string[] | undefined>>;

/** Super Admin: annual leave days per person and year (FR-LEAVE-01). */
async function Entitlements({ searchParams }: { searchParams: Search }) {
  const access = await getAccess();
  const edit = access.permissions["leave.assign"] === "all";
  if (!edit && access.permissions["leave.review"] !== "all") return <AccessDenied />;
  const params = await searchParams;
  // Entitlements are yearly, so this page keeps a Year filter only (2026–2036, owner request 10 Dec 2026).
  const current = businessToday().slice(0, 7);
  const years = pickerYears(current);
  const year = typeof params.year === "string" && years.includes(params.year) ? Number(params.year) : Number(current.slice(0, 4));
  const people = await getLeavePeople(year);
  const missing = people.filter((p) => p.is_active && p.entitlement === null).length;

  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">{t("leave.entitlementsIntro")}</p>
      <LeaveFilters value={String(year)} current={current} yearOnly />
      {missing ? <p className="rounded-lg border border-[#F3A843] bg-white p-3 text-sm">{t("leave.missingEntitlements", { n: missing, year })}</p> : null}
      <div className="overflow-x-auto rounded-lg border bg-white">
        <Table className="min-w-[760px]">
          <TableHeader>
            <TableRow>
              <TableHead>{t("leave.person")}</TableHead>
              <TableHead className="text-right">{t("leave.entitlement")}</TableHead>
              <TableHead className="text-right">{t("leave.used")}</TableHead>
              <TableHead className="text-right">{t("leave.pending")}</TableHead>
              <TableHead className="text-right">{t("leave.remaining")}</TableHead>
              <TableHead className="text-right">{t("leave.sickColumn")}</TableHead>
              <TableHead>{t("leave.noteOptional")}</TableHead>
              {edit ? <TableHead className="w-12"><span className="sr-only">{t("leave.edit")}</span></TableHead> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {people.length === 0 ? (
              <TableRow><TableCell colSpan={edit ? 8 : 7} className="py-8 text-center text-muted-foreground">{t("leave.nobody")}</TableCell></TableRow>
            ) : people.map((p) => (
              <TableRow key={p.user_id} className={p.is_active && p.entitlement === null ? "bg-[#F3A843]/10" : undefined}>
                <TableCell className="font-semibold">
                  {p.full_name}
                  {!p.is_active ? <span className="ml-2 text-xs font-normal text-muted-foreground">{t("targets.inactive")}</span> : null}
                </TableCell>
                <TableCell className="text-right tabular-nums">{p.entitlement ?? <span className="text-muted-foreground">{t("leave.notSet")}</span>}</TableCell>
                <TableCell className="text-right tabular-nums">{p.used}</TableCell>
                <TableCell className="text-right tabular-nums">{p.pending}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{p.entitlement === null ? "—" : p.remaining}</TableCell>
                <TableCell className="text-right tabular-nums">{p.sick_used + p.sick_pending}</TableCell>
                <TableCell className="text-sm text-muted-foreground">{p.note ?? ""}</TableCell>
                {edit ? <TableCell><EntitlementDialog userId={p.user_id} name={p.full_name} year={year} days={p.entitlement} note={p.note} /></TableCell> : null}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

export default function EntitlementsPage({ searchParams }: { searchParams: Search }) {
  return (
    <LeaveShell tabs>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <Entitlements searchParams={searchParams} />
      </Suspense>
    </LeaveShell>
  );
}
