import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, SearchX } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { formatCount } from "@/components/dashboard/parts";
import { PageShell } from "@/components/layout/page-shell";
import { Notice } from "@/components/notice";
import { DetailSkeleton } from "@/components/page-skeleton";
import { CARD, PAD, Panel } from "@/components/panel";
import { StatusBadge } from "@/components/status-badge";
import { formatBusinessDateTime, formatMonthLabel } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { monthKeyOf, type SaleStatus } from "@/lib/sales";
import { assignableUsers, getCase } from "@/server/audit/queries";
import { can, getAccess } from "@/server/auth/access";
import { getSessionId } from "@/server/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { SaleStatusBadge } from "../../../sales/sales-table";
import { CaseStatusBadge, EventCard, ruleName } from "../../audit-ui";
import { CaseActions } from "../../case-forms";

export const metadata: Metadata = { title: t("audit.caseTitlePage") };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One detail line: label on the left (above on phones), value on the right — same as the sale page (R4). */
function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 border-b border-border/60 py-3 first:pt-0 last:border-b-0 last:pb-0 sm:grid-cols-[minmax(0,9rem)_1fr] sm:gap-3">
      <dt className="text-[13px] text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-[13.5px] font-semibold break-words text-foreground">{children}</dd>
    </div>
  );
}

function historyText(h: { action: string; from_status: string | null; to_status: string | null; assignee: string | null }): string {
  if (h.action === "status") return t("audit.history.status", { from: t(`audit.statuses.${h.from_status}` as MessageKey), to: t(`audit.statuses.${h.to_status}` as MessageKey) });
  if (h.action === "assigned") return h.assignee ? t("audit.history.assigned", { name: h.assignee }) : t("audit.history.unassigned");
  return t(`audit.history.${h.action}` as MessageKey);
}

async function Detail({ params }: { params: Promise<{ id: string }> }) {
  const access = await getAccess();
  if (!can(access, "audit.read")) return <AccessDenied />;
  const { id } = await params;
  const c = UUID.test(id) ? await getCase(id) : null;
  if (!c) return <Notice icon={SearchX} body={t("audit.errors.notFound")} />;
  const isAdmin = access.permissions["audit.manage"] === "all";
  const supabase = await createSupabaseServerClient();
  const me = supabase ? (await getSessionId(supabase))?.userId : undefined;
  // Display only — the database decides (Super Admin, or the Auditor assigned to this case).
  const canAct = isAdmin || (access.permissions["audit.manage"] === "own" && c.assigned_to === me);
  const assignees = isAdmin ? await assignableUsers() : [];

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <Link href="/audit" className="inline-flex w-fit items-center gap-1.5 text-[13.5px] font-semibold text-brand-link underline-offset-4 hover:underline">
        <ArrowLeft className="size-4 stroke-2" aria-hidden="true" />
        {t("audit.back")}
      </Link>

      <section className={cn(CARD, PAD, "flex flex-wrap items-start justify-between gap-3 shadow-[0_1px_2px_rgb(41_48_51/0.04)]")}>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-xl leading-tight break-words text-foreground normal-case">{t("audit.caseNo", { no: String(c.case_no) })} · {c.title}</h2>
          <p className="text-[13px] text-muted-foreground">{ruleName(c.rule_code)}</p>
        </div>
        <CaseStatusBadge status={c.status} />
      </section>

      <div className="grid items-start gap-4 md:gap-[18px] lg:grid-cols-2 xl:gap-5">
        <Panel title={t("audit.detailsTitle")}>
          <dl>
            <Row label={t("audit.assignedTo")}>{c.assignee ?? t("audit.unassigned")}</Row>
            <Row label={t("audit.openedAt")}>{formatBusinessDateTime(new Date(c.opened_at))}</Row>
            <Row label={t("audit.lastEvent")}>{formatBusinessDateTime(new Date(c.last_event_at))}</Row>
            {c.outcome ? <Row label={t("audit.outcome")}><CaseStatusBadge status={c.outcome} /></Row> : null}
            <Row label={t("audit.effect")}>{t(`audit.effects.${c.outcome === "confirmed_issue" ? "confirmed" : c.outcome === "false_positive" ? "none" : "hold"}`)}</Row>
          </dl>
        </Panel>
        <Panel title={t("audit.actionsTitle")}>
          <CaseActions caseId={c.id} status={c.status} assignedTo={c.assigned_to} canAct={canAct} canAssign={isAdmin} assignees={assignees} />
        </Panel>
      </div>

      {c.agents.length || c.customers.length ? (
        <Panel title={t("audit.linkedTitle")}>
          <dl>
            {c.agents.length ? (
              <Row label={t("audit.agents")}>
                {c.agents.map((a) => (
                  <span key={a.id} className="mr-3 inline-flex items-center gap-2">
                    {a.name}
                    {a.onHold ? <StatusBadge status="onHold" label={t("audit.onHold")} /> : null}
                  </span>
                ))}
              </Row>
            ) : null}
            {c.customers.length ? <Row label={t("audit.customers")}>{c.customers.map((x) => x.name).join(", ")}</Row> : null}
          </dl>
        </Panel>
      ) : null}

      {c.sales.length ? (
        <Panel title={t("audit.salesTitle")} description={t(c.sales.length === 1 ? "audit.salesOne" : "audit.salesCount", { n: formatCount(c.sales.length) })}>
          <ul className="grid">
            {c.sales.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 py-3 text-[13.5px] first:pt-0 last:border-b-0 last:pb-0">
                <Link className="font-semibold text-brand-link underline-offset-4 hover:underline" href={`/sales/${s.id}`}>{s.customer_name}</Link>
                <span className="text-muted-foreground">{s.agent ?? "—"} · {formatMonthLabel(monthKeyOf(s.sale_month))}</span>
                <span className="flex gap-2">
                  <SaleStatusBadge status={s.status as SaleStatus} />
                  {s.audit === "confirmed_issue" ? <StatusBadge status="rejected" label={t("audit.ineligible")} /> : null}
                  {s.audit === "on_hold" ? <StatusBadge status="onHold" label={t("audit.onHold")} /> : null}
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      {c.events.length ? (
        <Panel title={t("audit.eventsTitle")} description={t(c.events.length === 1 ? "audit.eventsOne" : "audit.eventsListCount", { n: formatCount(c.events.length) })}>
          <div className="grid gap-3">{c.events.map((e) => <EventCard key={e.id} event={e} showCase={false} />)}</div>
        </Panel>
      ) : null}

      <Panel title={t("audit.historyTitle")}>
        <ol className="grid gap-3">
          {c.history.map((h, i) => (
            <li key={i} className="border-l-2 border-brand-highlight/40 pl-3 text-[13.5px]">
              <div className="font-semibold text-foreground">{historyText(h)}</div>
              {h.note ? <div className="whitespace-pre-wrap text-foreground">{h.note}</div> : null}
              <div className="text-xs text-muted-foreground">{h.actor ?? t("audit.system")} · {formatBusinessDateTime(new Date(h.at))}</div>
            </li>
          ))}
        </ol>
      </Panel>
    </div>
  );
}

export default function CasePage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <PageShell title={t("audit.caseTitlePage")} fallback={<DetailSkeleton />}>
      <Detail params={params} />
    </PageShell>
  );
}
