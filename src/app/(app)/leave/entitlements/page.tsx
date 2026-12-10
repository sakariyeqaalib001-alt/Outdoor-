import type { Metadata } from "next";
import { CalendarX } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { Empty, formatCount } from "@/components/dashboard/parts";
import { InfoStrip } from "@/components/info-strip";
import { ListSkeleton } from "@/components/page-skeleton";
import { Panel } from "@/components/panel";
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
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <LeaveFilters value={String(year)} current={current} yearOnly />
      <p className="max-w-4xl text-[13.5px] text-muted-foreground">{t("leave.entitlementsIntro")}</p>
      {missing ? <InfoStrip icon={CalendarX} tone="warning">{t("leave.missingEntitlements", { n: missing, year })}</InfoStrip> : null}
      <Panel title={t("leave.entitlementsBox", { year })} description={people.length ? t(people.length === 1 ? "leave.peopleOne" : "leave.peopleCount", { n: formatCount(people.length) }) : undefined}>
        {people.length === 0 ? <Empty text={t("leave.nobody")} /> : (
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
            {people.map((p) => (
              <TableRow key={p.user_id} className={p.is_active && p.entitlement === null ? "bg-[#F3A843]/10" : undefined}>
                <TableCell className="font-semibold text-foreground">
                  {p.full_name}
                  {!p.is_active ? <span className="ml-2 text-xs font-normal text-muted-foreground">{t("targets.inactive")}</span> : null}
                </TableCell>
                <TableCell className="text-right tabular-nums">{p.entitlement ?? <span className="text-muted-foreground">{t("leave.notSet")}</span>}</TableCell>
                <TableCell className="text-right tabular-nums">{p.used}</TableCell>
                <TableCell className="text-right tabular-nums">{p.pending}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{p.entitlement === null ? "—" : p.remaining}</TableCell>
                <TableCell className="text-right tabular-nums">{p.sick_used + p.sick_pending}</TableCell>
                <TableCell className="min-w-40 text-sm whitespace-normal text-muted-foreground">{p.note ?? ""}</TableCell>
                {edit ? <TableCell><EntitlementDialog userId={p.user_id} name={p.full_name} year={year} days={p.entitlement} note={p.note} /></TableCell> : null}
              </TableRow>
            ))}
          </TableBody>
        </Table>
        )}
      </Panel>
    </div>
  );
}

export default function EntitlementsPage({ searchParams }: { searchParams: Search }) {
  return (
    <LeaveShell tabs fallback={<ListSkeleton pills={1} tiles={0} />}>
      <Entitlements searchParams={searchParams} />
    </LeaveShell>
  );
}
