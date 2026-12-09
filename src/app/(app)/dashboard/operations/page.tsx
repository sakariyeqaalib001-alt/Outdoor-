import type { Metadata } from "next";
import { AlarmClock, CircleCheck, CircleSlash, ClipboardCheck, Copy, Hourglass, PackageCheck, PackageOpen, PhoneCall, PhoneOff, Percent, ShieldAlert, ShoppingBag } from "lucide-react";
import { DashboardDenied, DashboardError, DashboardFrame, DashboardShell, loadDashboard, type Search } from "@/components/dashboard/frame";
import { OverviewKpi, Panel, PanelLink } from "@/components/dashboard/overview";
import { BasisTag, formatCount } from "@/components/dashboard/parts";
import { filterQuery } from "@/lib/dashboard";
import { completionRate, sumCounts, type FollowUpCounts } from "@/lib/follow-up";
import { t } from "@/lib/i18n";
import { can } from "@/server/auth/access";
import { getAuditFigures, getFigures, getStock, type AuditFigures, type StockFigure } from "@/server/dashboard/queries";
import { getFollowUpFigures, refreshFollowUps } from "@/server/follow-up/queries";

export const metadata: Metadata = { title: t("nav.dashboardOperations") };

/**
 * Operations (BRD §9.1 audit and stock items; owner's stock cards, D-42): stock received and issued to customers
 * per device, audit figures and sales waiting for approval. Each part shows only to those allowed to see it.
 */
async function Operations({ searchParams }: { searchParams: Search }) {
  const loaded = await loadDashboard(searchParams, ["dashboard.read", "stock.read", "audit.read"]);
  if (!loaded) return <DashboardDenied />;
  const { access, filters } = loaded;
  const seesStock = can(access, "stock.read") && access.permissions["stock.read"] !== "own";
  const seesAudit = can(access, "audit.read");
  const seesSales = can(access, "dashboard.read");
  const canOpenFollowUp = can(access, "followup.read");

  let stock: StockFigure[] = [];
  let audit: AuditFigures | null = null;
  let pending = 0;
  let submitted = 0;
  let followUp: FollowUpCounts | null = null;
  try {
    if (seesSales) await refreshFollowUps(); // create any due follow-up items first (safe to repeat)
    const [s, a, f, fu] = await Promise.all([
      seesStock ? getStock(filters) : Promise.resolve([]),
      seesAudit ? getAuditFigures(filters) : Promise.resolve(null),
      seesSales ? getFigures(filters) : Promise.resolve(null),
      seesSales ? getFollowUpFigures(filters) : Promise.resolve(null),
    ]);
    stock = s;
    audit = a;
    pending = f?.get("pending").units ?? 0;
    submitted = f?.get("submitted_period").units ?? 0;
    followUp = fu ? sumCounts(fu) : null;
  } catch {
    return <DashboardError />;
  }
  const rate = followUp ? completionRate(followUp) : null;
  const received = stock.some((s) => s.received !== null);

  return (
    <DashboardFrame view="/dashboard/operations" loaded={loaded} description={t("dashboard.operations.description")}>
      {seesStock ? (
        <Panel
          title={t("dashboard.operations.stockTitle")}
          description={t(received ? "dashboard.operations.stockBody" : "dashboard.operations.stockTeamBody")}
          action={<PanelLink href="/stock">{t("dashboard.operations.openStock")}</PanelLink>}
        >
          {received ? (
            <div className="grid gap-3 sm:grid-cols-3">
              {stock.map((s) => (
                <OverviewKpi
                  key={`r-${s.item_id}`}
                  size="md"
                  icon={PackageCheck}
                  label={t("dashboard.operations.received", { item: s.name })}
                  value={formatCount(s.received ?? 0)}
                  zero={!s.received}
                  note={t("dashboard.operations.receivedNote")}
                />
              ))}
            </div>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-3">
            {stock.map((s) => (
              <OverviewKpi
                key={`i-${s.item_id}`}
                size="md"
                icon={PackageOpen}
                label={t("dashboard.operations.issued", { item: s.name })}
                value={formatCount(s.issued)}
                zero={!s.issued}
                note={t("dashboard.operations.issuedNote")}
              />
            ))}
          </div>
        </Panel>
      ) : null}

      {seesAudit && audit ? (
        <Panel
          title={t("dashboard.operations.auditTitle")}
          description={t("dashboard.operations.auditBody")}
          action={<PanelLink href="/audit">{t("dashboard.operations.openAudit")}</PanelLink>}
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <OverviewKpi size="md" icon={Copy} label={t("dashboard.operations.duplicates")} value={formatCount(audit.duplicate_attempts)} zero={!audit.duplicate_attempts} note={t("dashboard.operations.duplicatesNote")} />
            <OverviewKpi size="md" icon={ShieldAlert} label={t("dashboard.operations.openCases")} value={formatCount(audit.open_cases)} zero={!audit.open_cases} note={t("dashboard.operations.openCasesNote")} href="/audit" />
            <OverviewKpi size="md" icon={AlarmClock} label={t("dashboard.operations.oldCases")} value={formatCount(audit.older_than_7_days)} zero={!audit.older_than_7_days} note={t("dashboard.operations.oldCasesNote")} href="/audit" />
          </div>
        </Panel>
      ) : null}

      {followUp ? (
        <Panel title={t("dashboard.operations.followUpTitle")} description={t("dashboard.operations.followUpBody")}>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <OverviewKpi size="md" icon={PhoneCall} label={t("followUp.due")} value={formatCount(followUp.due)} zero={!followUp.due} note={t("dashboard.operations.followUpDueNote")} />
            <OverviewKpi size="md" icon={CircleCheck} label={t("followUp.outcomes.active")} value={formatCount(followUp.active)} zero={!followUp.active} />
            <OverviewKpi size="md" icon={CircleSlash} label={t("followUp.outcomes.expire")} value={formatCount(followUp.expire)} zero={!followUp.expire} />
            <OverviewKpi size="md" icon={PhoneOff} label={t("followUp.outcomes.not_reached")} value={formatCount(followUp.not_reached)} zero={!followUp.not_reached} />
            <OverviewKpi
              size="md"
              icon={Hourglass}
              label={t("followUp.noOutcome")}
              value={formatCount(followUp.open + followUp.not_reviewed)}
              zero={!(followUp.open + followUp.not_reviewed)}
              note={t("dashboard.operations.noOutcomeNote", { open: formatCount(followUp.open), late: formatCount(followUp.not_reviewed) })}
              href={followUp.not_reviewed > 0 && canOpenFollowUp ? "/follow-up/overdue" : undefined}
            />
            <OverviewKpi size="md" icon={Percent} label={t("followUp.completion")} value={rate === null ? "—" : `${rate}%`} zero={!rate} note={t("dashboard.operations.completionNote")} />
          </div>
        </Panel>
      ) : null}

      {seesSales ? (
        <Panel title={t("dashboard.operations.approvalsTitle")} description={t("dashboard.operations.approvalsBody")}>
          <div className="grid gap-3 sm:grid-cols-2">
            <OverviewKpi
              size="md"
              icon={ClipboardCheck}
              label={t("dashboard.kpi.pending")}
              value={formatCount(pending)}
              zero={!pending}
              note={t("dashboard.kpi.pendingNote")}
              tag={<BasisTag basis="submitted" />}
              href={`/dashboard/sales${filterQuery(filters, { bucket: "pending" })}`}
            />
            <OverviewKpi
              size="md"
              icon={ShoppingBag}
              label={t("dashboard.operations.submittedPeriod")}
              value={formatCount(submitted)}
              zero={!submitted}
              note={t("dashboard.definition.submitted")}
              tag={<BasisTag basis="submitted" />}
              href={`/dashboard/sales${filterQuery(filters, { bucket: "submitted_period" })}`}
            />
          </div>
        </Panel>
      ) : null}
    </DashboardFrame>
  );
}

export default function OperationsPage({ searchParams }: { searchParams: Search }) {
  return (
    <DashboardShell title={t("dashboard.operations.title")}>
      <Operations searchParams={searchParams} />
    </DashboardShell>
  );
}
