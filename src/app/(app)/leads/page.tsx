import type { Metadata } from "next";
import Link from "next/link";
import { AlarmClock, BadgeCheck, CalendarClock, Flame, Hourglass, Magnet, Plus, Snowflake, Sprout } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { OverviewKpi } from "@/components/dashboard/overview";
import { Empty, formatCount } from "@/components/dashboard/parts";
import { PageShell } from "@/components/layout/page-shell";
import { ListSkeleton } from "@/components/page-skeleton";
import { Panel } from "@/components/panel";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { businessToday, formatBusinessDate, formatDateOnly } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { displayPhone, LEAD_OUTCOME_BADGE, LEAD_STATUS_BADGE, LEAD_STATUSES } from "@/lib/leads";
import { cn } from "@/lib/utils";
import { can, getAccess } from "@/server/auth/access";
import { getLeadFilterOptions, getLeadOverview, getLeadPeople } from "@/server/leads/queries";
import { LeadFilters, type LeadFilterValues } from "./lead-filters";

export const metadata: Metadata = { title: t("nav.leads") };

type Search = Promise<Record<string, string | string[] | undefined>>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Leads (Lead Management L1, D-59): counts, filters and the list. An agent sees their own leads, a Team Leader their
 * team's, Super Admin all — the database decides. Opens on Open leads (L2); counts follow every filter except status,
 * outcome and No activity.
 */
async function Leads({ searchParams }: { searchParams: Search }) {
  const access = await getAccess();
  if (!can(access, ["leads.read", "leads.create"])) return <AccessDenied />;
  const params = await searchParams;
  const get = (k: string) => (typeof params[k] === "string" ? (params[k] as string) : "");
  const values: LeadFilterValues = {
    status: (LEAD_STATUSES as readonly string[]).includes(get("status")) ? get("status") : "",
    service: get("service") === "other" || UUID.test(get("service")) ? get("service") : "",
    branch_id: UUID.test(get("branch_id")) ? get("branch_id") : "",
    agent_id: UUID.test(get("agent_id")) ? get("agent_id") : "",
    city_id: UUID.test(get("city_id")) ? get("city_id") : "",
    q: get("q").slice(0, 60),
    outcome: ["converted", "lost", "all"].includes(get("outcome")) ? get("outcome") : "",
    stale: get("stale") === "1" ? "1" : "",
  };
  const scope = access.permissions["leads.read"];
  // A Branch Manager sees their branch's leads (L3): read-only, phones masked, with the Agent column and filter.
  const branchView = scope === "own" && can(access, "leads.read_branch") && !can(access, "leads.create");
  const wide = scope === "team" || scope === "all" || branchView;
  const [overview, options, people] = await Promise.all([
    getLeadOverview(Object.fromEntries(Object.entries(values).filter(([, v]) => v))),
    getLeadFilterOptions(),
    wide ? getLeadPeople() : Promise.resolve(undefined),
  ]);
  const { counts, rows } = overview;
  const today = businessToday();
  const canCreate = can(access, "leads.create") && !access.roles.includes("super_admin");
  const services = [...options.products.map((p) => ({ id: p.id, name: p.code })), { id: "other", name: t("leads.service.other") }];

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-3xl text-[13.5px] text-muted-foreground">{t(`leads.intro.${scope === "all" ? "all" : scope === "team" ? "team" : branchView ? "branch" : "own"}`)}</p>
        {canCreate ? <Button asChild className="h-11 md:h-9"><Link href="/leads/new"><Plus aria-hidden="true" />{t("leads.newLead")}</Link></Button> : null}
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-3.5 xl:gap-4">
        <OverviewKpi icon={Magnet} zero={counts.total === 0} label={t("leads.kpi.total")} value={formatCount(counts.total)} wrapLabel />
        <OverviewKpi icon={Flame} zero={counts.hot === 0} label={t("leads.kpi.hot")} value={formatCount(counts.hot)} wrapLabel />
        <OverviewKpi icon={Sprout} zero={counts.potential === 0} label={t("leads.kpi.potential")} value={formatCount(counts.potential)} wrapLabel />
        <OverviewKpi icon={Snowflake} zero={counts.cold === 0} label={t("leads.kpi.cold")} value={formatCount(counts.cold)} wrapLabel />
        <OverviewKpi icon={CalendarClock} zero={counts.due_today === 0} label={t("leads.kpi.dueToday")} value={formatCount(counts.due_today)} wrapLabel />
        <OverviewKpi icon={AlarmClock} zero={counts.overdue === 0} label={t("leads.kpi.overdue")} value={formatCount(counts.overdue)} wrapLabel />
        <OverviewKpi icon={Hourglass} zero={counts.stale === 0} label={t("leads.kpi.stale")} value={formatCount(counts.stale)} href="/leads?stale=1" wrapLabel />
        <OverviewKpi icon={BadgeCheck} zero={counts.converted === 0} label={t("leads.kpi.converted")} value={formatCount(counts.converted)} href="/leads?outcome=converted" wrapLabel />
      </div>
      <LeadFilters
        values={values}
        services={services}
        branches={options.branches}
        people={people}
        cities={scope === "all" ? options.cities : undefined}
      />
      <Panel
        title={t("leads.listTitle")}
        description={overview.shown_total > rows.length
          ? t("leads.listFirst", { n: formatCount(rows.length), total: formatCount(overview.shown_total) })
          : t(rows.length === 1 ? "leads.listOne" : "leads.listCount", { n: formatCount(rows.length) })}
      >
        {rows.length === 0 ? (
          <Empty text={t(Object.values(values).some(Boolean) ? "leads.noMatch" : canCreate ? "leads.noneYet" : "leads.none")} />
        ) : (
          <Table className="min-w-[880px]">
            <TableHeader>
              <TableRow>
                <TableHead>{t("leads.col.lead")}</TableHead>
                <TableHead>{t("leads.col.phone")}</TableHead>
                <TableHead>{t("leads.col.service")}</TableHead>
                <TableHead>{t("leads.col.status")}</TableHead>
                <TableHead>{t("leads.col.followUp")}</TableHead>
                <TableHead>{t("leads.col.branch")}</TableHead>
                {wide ? <TableHead>{t("leads.col.agent")}</TableHead> : null}
                <TableHead>{t("leads.col.registered")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => {
                const overdue = r.outcome === "open" && r.next_follow_up !== null && r.next_follow_up < today;
                const due = r.outcome === "open" && r.next_follow_up === today;
                return (
                  <TableRow key={r.id}>
                    <TableCell className="whitespace-normal">
                      <Link href={`/leads/${r.id}`} className="font-semibold text-brand-link underline-offset-4 hover:underline">
                        {r.customer_kind === "business" && r.business_name ? r.business_name : r.full_name}
                      </Link>
                      <span className="block text-xs text-muted-foreground tabular-nums">
                        {r.lead_no}
                        {r.customer_kind === "business" && r.business_name ? ` · ${r.full_name}` : ""}
                        {r.existing_customer ? ` · ${t("leads.existingCustomer")}` : ""}
                      </span>
                      {r.outcome !== "open" || r.stale ? (
                        <span className="mt-1 flex flex-wrap gap-1.5">
                          {r.outcome !== "open" ? <StatusBadge status={LEAD_OUTCOME_BADGE[r.outcome]} label={t(`leads.outcomes.${r.outcome}`)} /> : null}
                          {r.stale ? <StatusBadge status="pending" label={t("leads.noActivity")} /> : null}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className="tabular-nums">{displayPhone(r.phone)}</TableCell>
                    <TableCell>{r.service}</TableCell>
                    <TableCell><StatusBadge status={LEAD_STATUS_BADGE[r.status]} label={t(`leads.statuses.${r.status}`)} /></TableCell>
                    <TableCell className={cn("tabular-nums", overdue && "font-semibold text-destructive", due && "font-semibold text-foreground")}>
                      {r.next_follow_up ? (due ? t("leads.today") : formatDateOnly(r.next_follow_up)) : "—"}
                      {overdue ? <span className="block text-xs font-normal">{t("leads.overdue")}</span> : null}
                    </TableCell>
                    <TableCell className="whitespace-normal">{r.branch}<span className="block text-xs text-muted-foreground">{r.city}</span></TableCell>
                    {wide ? <TableCell className="whitespace-normal">{r.agent}</TableCell> : null}
                    <TableCell className="tabular-nums">{formatBusinessDate(new Date(r.created_at))}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Panel>
    </div>
  );
}

export default function LeadsPage({ searchParams }: { searchParams: Search }) {
  return (
    <PageShell title={t("leads.title")} fallback={<ListSkeleton pills={4} tiles={6} />}>
      <Leads searchParams={searchParams} />
    </PageShell>
  );
}
