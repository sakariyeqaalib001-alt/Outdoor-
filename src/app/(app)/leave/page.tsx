import type { Metadata } from "next";
import { Suspense } from "react";
import { AccessDenied } from "@/components/access-denied";
import { Section } from "@/components/dashboard/parts";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { businessToday, formatBusinessDateTime, formatPickLabel, pickedMonth } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { dateRange, LEAVE_STATUSES, type LeaveStatus } from "@/lib/leave";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { can, getAccess, type Access } from "@/server/auth/access";
import { getSessionId } from "@/server/auth/session";
import { getBalance, getBalances, getEnabledTypes, getMyRequests, getRequests, getWaiting, type LeaveRow } from "@/server/leave/queries";
import { LeaveShell } from "./leave-shell";
import { CancelLeave, DecideLeave, DocumentLink, LeaveFilters, LeaveStatusBadge, RequestLeaveDialog, UploadDocument } from "./leave-ui";

export const metadata: Metadata = { title: t("nav.leave") };

type Search = Promise<Record<string, string | string[] | undefined>>;

const reviewer = (a: Access) => a.permissions["leave.review"] === "all";

function Decision({ row }: { row: LeaveRow }) {
  return (
    <>
      {row.decider ? <span className="block">{row.decider}</span> : null}
      {row.decided_at ? <span className="block text-xs text-muted-foreground tabular-nums">{formatBusinessDateTime(new Date(row.decided_at))}</span> : null}
      {row.override_reason ? <span className="block text-xs">{t("leave.overrideShown", { reason: row.override_reason })}</span> : null}
      {row.decision_note ? <span className="block text-xs text-muted-foreground">{row.decision_note}</span> : null}
      {row.cancel_reason ? <span className="block text-xs">{t("leave.cancelledShown", { reason: row.cancel_reason })}</span> : null}
      {!row.decided_at ? <span className="text-muted-foreground">—</span> : null}
    </>
  );
}

function What({ row }: { row: LeaveRow }) {
  return (
    <>
      <span className="font-semibold">{t(`leave.types.${row.leave_type}`)}</span>
      <span className="block text-xs text-muted-foreground">{row.reason}</span>
    </>
  );
}

/** An employee's own leave: balance, request button and history. */
async function MyLeave({ userId, pick, current }: { userId: string; pick: string; current: string }) {
  const year = Number(pick.slice(0, 4));
  const today = businessToday();
  const [rows, balance, types] = await Promise.all([getMyRequests(userId), getBalance(null, year), getEnabledTypes()]);
  const showSick = types.includes("sick") || rows.some((r) => r.leave_type === "sick" && r.start_date.startsWith(String(year)));
  // The list follows the Month (or All months) and Year filters; the balance is always for the whole year.
  const shown = rows.filter((r) => r.start_date.startsWith(pick));
  const thisYear = year === Number(today.slice(0, 4));
  const tiles: [string, string][] = [
    [t("leave.entitlement"), balance?.entitlement === null || balance?.entitlement === undefined ? t("leave.notSet") : String(balance.entitlement)],
    [t("leave.used"), String(balance?.used ?? 0)],
    [t("leave.pending"), String(balance?.pending ?? 0)],
    [t("leave.remaining"), balance?.entitlement === null || !balance ? "—" : String(balance.remaining)],
  ];
  const sickTiles: [string, string][] = [
    [t("leave.sickLimit"), String(balance?.sick_limit ?? 15)],
    [t("leave.used"), String(balance?.sick_used ?? 0)],
    [t("leave.pending"), String(balance?.sick_pending ?? 0)],
    [t("leave.remaining"), String(balance?.sick_remaining ?? 0)],
  ];
  return (
    <div className="mx-auto grid w-full max-w-5xl gap-4">
      <p className="text-sm text-muted-foreground">{t("leave.myIntro")}</p>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <LeaveFilters value={pick} current={current} />
        <RequestLeaveDialog
          today={today}
          remaining={thisYear && balance && balance.entitlement !== null ? balance.remaining - balance.pending : null}
          sickRemaining={thisYear && balance ? balance.sick_remaining : null}
          proofAfter={balance?.sick_proof_after ?? 3}
          types={types}
        />
      </div>
      <Card>
        <CardContent className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <p className="col-span-2 text-xs text-muted-foreground sm:col-span-4">{t("leave.annualFor", { year })}</p>
          {tiles.map(([label, value]) => (
            <div key={label}>
              <div className="text-xs text-muted-foreground">{label}</div>
              <div className="text-2xl font-semibold tabular-nums">{value}</div>
            </div>
          ))}
          {showSick ? <p className="col-span-2 border-t pt-3 text-xs text-muted-foreground sm:col-span-4">{t("leave.sickFor", { year })}</p> : null}
          {(showSick ? sickTiles : []).map(([label, value]) => (
            <div key={`sick-${label}`}>
              <div className="text-xs text-muted-foreground">{label}</div>
              <div className="text-2xl font-semibold tabular-nums">{value}</div>
            </div>
          ))}
        </CardContent>
      </Card>
      <Section title={t("leave.myRequests")}>
        <div className="-mx-4 -mb-4 overflow-x-auto border-t">
          <Table className="min-w-[720px]">
            <TableHeader>
              <TableRow>
                <TableHead>{t("leave.dates")}</TableHead>
                <TableHead>{t("leave.type")}</TableHead>
                <TableHead className="text-right">{t("leave.days")}</TableHead>
                <TableHead>{t("leave.status")}</TableHead>
                <TableHead>{t("leave.decision")}</TableHead>
                <TableHead>{t("leave.document")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.length === 0 ? (
                <TableRow><TableCell colSpan={6} className="py-8 text-center text-muted-foreground">{t("leave.noneMine")}</TableCell></TableRow>
              ) : shown.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap tabular-nums">{dateRange(r.start_date, r.end_date)}</TableCell>
                  <TableCell className="max-w-64"><What row={r} /></TableCell>
                  <TableCell className="text-right tabular-nums">{r.working_days}</TableCell>
                  <TableCell><LeaveStatusBadge status={r.status} /></TableCell>
                  <TableCell className="max-w-64 text-sm"><Decision row={r} /></TableCell>
                  <TableCell>
                    <div className="flex flex-col items-start gap-1">
                      {r.attachment_id ? <DocumentLink id={r.id} name={r.document_name ?? ""} /> : null}
                      {r.proof_attachment_id ? <DocumentLink id={r.id} name={r.proof_name ?? ""} proof /> : null}
                      {!r.attachment_id && !r.proof_attachment_id ? <span className="text-muted-foreground">—</span> : null}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Section>
    </div>
  );
}

/** Super Admin: waiting requests and every request of a year (FR-LEAVE-01, 04, 05). */
async function Review({ pick, current, status }: { pick: string; current: string; status: LeaveStatus | null }) {
  const today = businessToday();
  const year = Number(pick.slice(0, 4));
  const [waiting, yearRows] = await Promise.all([getWaiting(), getRequests({ year, status: status ?? undefined })]);
  const rows = yearRows.filter((r) => r.start_date.startsWith(pick));
  const balances = await getBalances(waiting.filter((w) => w.leave_type !== "maternity").map((w) => ({ user_id: w.user_id, year: Number(w.start_date.slice(0, 4)) })));
  const overNow = (w: LeaveRow) => {
    if (w.leave_type !== "annual") return false;
    const b = balances.get(`${w.user_id}:${w.start_date.slice(0, 4)}`);
    return !b || w.working_days > (b.entitlement ?? 0) - b.used;
  };

  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">{t("leave.reviewIntro")}</p>
      <Section title={t("leave.waiting")} description={t("leave.waitingBody", { n: waiting.length })}>
        <div className="-mx-4 -mb-4 overflow-x-auto border-t">
          <Table className="min-w-[860px]">
            <TableHeader>
              <TableRow>
                <TableHead>{t("leave.person")}</TableHead>
                <TableHead>{t("leave.dates")}</TableHead>
                <TableHead>{t("leave.type")}</TableHead>
                <TableHead className="text-right">{t("leave.days")}</TableHead>
                <TableHead>{t("leave.balance")}</TableHead>
                <TableHead className="w-44"><span className="sr-only">{t("leave.decision")}</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {waiting.length === 0 ? (
                <TableRow><TableCell colSpan={6} className="py-8 text-center text-muted-foreground">{t("leave.noneWaiting")}</TableCell></TableRow>
              ) : waiting.map((w) => {
                const b = balances.get(`${w.user_id}:${w.start_date.slice(0, 4)}`);
                const over = overNow(w);
                return (
                  <TableRow key={w.id}>
                    <TableCell>
                      <span className="font-semibold">{w.full_name}</span>
                      <span className="block text-xs text-muted-foreground">{w.department} · {formatBusinessDateTime(new Date(w.requested_at))}</span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">{dateRange(w.start_date, w.end_date)}</TableCell>
                    <TableCell className="max-w-64"><What row={w} /></TableCell>
                    <TableCell className="text-right tabular-nums">{w.working_days}</TableCell>
                    <TableCell className="text-sm">
                      {w.leave_type === "sick" && b ? (
                        <>
                          <span className="block tabular-nums">{t("leave.sickBalanceLine", { used: b.sick_used + b.sick_pending, limit: b.sick_limit })}</span>
                          <div className="mt-1 flex flex-col items-start gap-1">
                            {w.proof_attachment_id ? <DocumentLink id={w.id} name={w.proof_name ?? ""} proof /> : null}
                            {!w.proof_attachment_id && w.working_days > b.sick_proof_after ? <span className="text-xs font-semibold text-[#B81F3A]">{t("leave.proofMissing")}</span> : null}
                            <UploadDocument id={w.id} replace={Boolean(w.proof_attachment_id)} proof />
                          </div>
                        </>
                      ) : w.leave_type !== "annual" ? <span className="text-muted-foreground">{t("leave.notCounted")}</span> : b ? (
                        <>
                          <span className="block tabular-nums">{t("leave.balanceLine", { remaining: b.entitlement === null ? "—" : b.remaining, entitlement: b.entitlement ?? "—" })}</span>
                          {over ? <span className="block text-xs font-semibold text-[#B81F3A]">{t("leave.overShort")}</span> : null}
                        </>
                      ) : "—"}
                    </TableCell>
                    <TableCell><DecideLeave id={w.id} name={w.full_name} days={w.working_days} over={over} /></TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </Section>

      <Section title={t("leave.allTitle", { year: formatPickLabel(pick) })} action={<LeaveFilters value={pick} current={current} status={status} />}>
        <div className="-mx-4 -mb-4 overflow-x-auto border-t">
          <Table className="min-w-[980px]">
            <TableHeader>
              <TableRow>
                <TableHead>{t("leave.person")}</TableHead>
                <TableHead>{t("leave.dates")}</TableHead>
                <TableHead>{t("leave.type")}</TableHead>
                <TableHead className="text-right">{t("leave.days")}</TableHead>
                <TableHead>{t("leave.status")}</TableHead>
                <TableHead>{t("leave.decision")}</TableHead>
                <TableHead>{t("leave.document")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow><TableCell colSpan={7} className="py-8 text-center text-muted-foreground">{t("leave.noneYear")}</TableCell></TableRow>
              ) : rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-semibold">{r.full_name}</TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">{dateRange(r.start_date, r.end_date)}</TableCell>
                  <TableCell className="max-w-56"><What row={r} /></TableCell>
                  <TableCell className="text-right tabular-nums">{r.working_days}</TableCell>
                  <TableCell>
                    <LeaveStatusBadge status={r.status} />
                    {r.status === "approved" && r.start_date > today ? <div className="mt-2"><CancelLeave id={r.id} name={r.full_name} /></div> : null}
                  </TableCell>
                  <TableCell className="max-w-64 text-sm"><Decision row={r} /></TableCell>
                  <TableCell>
                    <div className="flex flex-col items-start gap-2">
                      {r.attachment_id ? <DocumentLink id={r.id} name={r.document_name ?? ""} /> : null}
                      {r.proof_attachment_id ? <DocumentLink id={r.id} name={r.proof_name ?? ""} proof /> : null}
                      {r.leave_type === "sick" && r.status === "approved" ? <UploadDocument id={r.id} replace={Boolean(r.proof_attachment_id)} proof /> : null}
                      {r.status === "approved" ? <UploadDocument id={r.id} replace={Boolean(r.attachment_id)} /> : null}
                      {!r.attachment_id && r.status !== "approved" ? <span className="text-muted-foreground">—</span> : null}
                      {!r.attachment_id && r.status === "approved" ? <span className="text-xs text-[#B81F3A]">{t("leave.documentMissing")}</span> : null}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Section>
    </div>
  );
}

async function Leave({ searchParams }: { searchParams: Search }) {
  const supabase = await createSupabaseServerClient();
  const [access, ids] = await Promise.all([getAccess(supabase), supabase ? getSessionId(supabase) : null]);
  const params = await searchParams;
  // Month (or All months, the default) and Year, 2026–2036 (owner request, 10 Dec 2026). The old ?year= address still works.
  const current = businessToday().slice(0, 7);
  const pick = pickedMonth(params.month ?? params.year, current, { wholeYear: true, fallback: current.slice(0, 4) });
  if (reviewer(access)) {
    const status = typeof params.status === "string" && (LEAVE_STATUSES as readonly string[]).includes(params.status) ? (params.status as LeaveStatus) : null;
    return <Review pick={pick} current={current} status={status} />;
  }
  if (!can(access, "leave.request") || !ids) return <AccessDenied />;
  return <MyLeave userId={ids.userId} pick={pick} current={current} />;
}

async function Tabs({ children }: { children: React.ReactNode }) {
  const access = await getAccess();
  return <LeaveShell tabs={reviewer(access)}>{children}</LeaveShell>;
}

export default function LeavePage({ searchParams }: { searchParams: Search }) {
  return (
    <Suspense fallback={<LeaveShell tabs={false}><Skeleton className="h-96 w-full" /></LeaveShell>}>
      <Tabs>
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <Leave searchParams={searchParams} />
        </Suspense>
      </Tabs>
    </Suspense>
  );
}
