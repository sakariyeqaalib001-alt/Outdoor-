import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, SearchX } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { FigureList } from "@/components/dashboard/overview";
import { PageShell } from "@/components/layout/page-shell";
import { Notice } from "@/components/notice";
import { DetailSkeleton } from "@/components/page-skeleton";
import { CARD, PAD, Panel } from "@/components/panel";
import { Badge } from "@/components/ui/badge";
import { formatBusinessDateTime, formatMonthLabel } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { formatUSD } from "@/lib/money";
import { monthKeyOf } from "@/lib/sales";
import { cn } from "@/lib/utils";
import { listDecisions } from "@/server/approvals/queries";
import { saleAuditCases } from "@/server/audit/queries";
import { can, getAccess } from "@/server/auth/access";
import { CaseStatusBadge } from "../../audit/audit-ui";
import { NewCaseButton } from "../../audit/case-forms";
import { saleRefunds } from "@/server/refunds/queries";
import { getSale } from "@/server/sales/queries";
import { getSaleVoucher } from "@/server/vouchers/redeem-queries";
import { getConsent } from "@/server/whatsapp/queries";
import { consentText } from "@/components/whatsapp-consent";
import { RefundStatusBadge, RequestRefundButton } from "../../refunds/refund-ui";
import { SaleStatusBadge } from "../sales-table";

export const metadata: Metadata = { title: t("sales.detailTitle") };

const SAVED: Record<string, MessageKey> = { approved: "sales.saved", pending: "sales.savedPending", existing: "sales.alreadySaved" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One line of the History panel: label on the left (above on phones), details on the right. */
function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 border-b border-border/60 py-3 first:pt-0 last:border-b-0 last:pb-0 sm:grid-cols-[minmax(0,9rem)_1fr] sm:gap-3">
      <dt className="text-[13px] text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-[13.5px] font-semibold break-words text-foreground">{children}</dd>
    </div>
  );
}

async function Detail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const sale = UUID.test(id) ? await getSale(id) : null;
  if (!sale) return <Notice icon={SearchX} body={t("sales.notFound")} />;
  const saved = typeof query.saved === "string" ? SAVED[query.saved] : undefined;
  const [decisions, access, refunds, voucher, consent] = await Promise.all([
    listDecisions("sales", sale.id), getAccess(), saleRefunds(sale.id), getSaleVoucher(sale.id), getConsent("sale", sale.id),
  ]);
  // Refund (Phase 12): an approved sale with no refund waiting or approved; the database checks scope again.
  const canRequestRefund =
    can(access, "refunds.submit") && sale.status === "approved" && !refunds.some((r) => r.status !== "rejected");
  // Audit cases about this sale (Phase 9): visible to audit.read holders only (RLS); Super Admin may open one.
  const auditCases = can(access, "audit.read") ? await saleAuditCases(sale.id) : [];
  const canOpenCase = access.permissions["audit.manage"] === "all";

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <Link
        href={`/sales?month=${monthKeyOf(sale.sale_month)}`}
        className="inline-flex w-fit items-center gap-1.5 text-[13.5px] font-semibold text-brand-link underline-offset-4 hover:underline"
      >
        <ArrowLeft className="size-4 stroke-2" aria-hidden="true" />
        {t("sales.back")}
      </Link>
      {saved ? <FormMessage notice={t(saved)} /> : null}

      <section className={cn(CARD, PAD, "flex flex-col gap-4 shadow-[0_1px_2px_rgb(41_48_51/0.04)]")}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <h2 className="text-xl leading-tight break-words text-foreground normal-case">{sale.customer_name}</h2>
            <p className="text-[13px] text-muted-foreground">
              {`${t(`sales.types.${sale.customer_type}`)} · ${sale.product} · ${sale.plan} · ${formatUSD(sale.amount_collected)}`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {sale.free_month ? <Badge variant="secondary">{t("sales.freeMonthBadge")}</Badge> : null}
            {voucher ? <Badge variant="secondary">{voucher.code ? t("vouchers.sale.badge", { code: voucher.code }) : t("vouchers.sale.badgeNoCode")}</Badge> : null}
            <SaleStatusBadge status={sale.status} />
          </div>
        </div>
        {canRequestRefund || canOpenCase ? (
          <div className="flex flex-wrap items-start gap-2 border-t border-border/60 pt-4">
            {canRequestRefund ? <RequestRefundButton saleId={sale.id} collected={sale.amount_collected} /> : null}
            {canOpenCase ? <NewCaseButton saleId={sale.id} label={t("audit.openCaseForSale")} /> : null}
          </div>
        ) : null}
      </section>

      <div className="grid gap-4 md:gap-[18px] lg:grid-cols-2 xl:gap-5">
        <Panel title={t("sales.groups.customer")}>
          <FigureList
            size="md"
            className="grid-cols-1 sm:grid-cols-2"
            items={[
              [t("sales.type"), t(`sales.types.${sale.customer_type}`)],
              [t("sales.phone"), sale.phone ?? "—"],
              [t("sales.index"), sale.index ?? "—"],
              [t("whatsapp.consent.line"), consentText(consent)],
            ]}
          />
        </Panel>
        <Panel title={t("sales.groups.payment")}>
          <FigureList
            size="md"
            className="grid-cols-2 sm:grid-cols-3"
            items={[
              [t("sales.plan"), `${sale.product} · ${sale.plan}`],
              [t("sales.recharge"), formatUSD(sale.unit_price)],
              [t("sales.months"), String(sale.months_paid)],
              [t("sales.installation"), formatUSD(sale.installation_fee)],
              [t("sales.amountCollected"), formatUSD(sale.amount_collected)],
            ]}
          />
        </Panel>
        <Panel title={t("sales.groups.location")}>
          <FigureList
            size="md"
            className="grid-cols-1 sm:grid-cols-2 [&_dd]:break-words"
            items={[
              [t("sales.location"), `${sale.city} · ${sale.district} · ${sale.area_text}`],
              [t("sales.branch"), sale.branch],
              [t("sales.agent"), sale.agent ?? "—"],
              [t("sales.items"), sale.items.length ? sale.items.map((i) => `${i.quantity} × ${i.name}`).join(", ") : t("sales.noItems")],
            ]}
          />
        </Panel>
        <Panel title={t("sales.groups.history")}>
          <dl>
            <Row label={t("sales.submittedAt")}>{formatBusinessDateTime(new Date(sale.submitted_at))}</Row>
            <Row label={t("sales.saleMonth")}>{formatMonthLabel(monthKeyOf(sale.sale_month))}</Row>
            {sale.approved_at ? <Row label={t("sales.approvedAt")}>{formatBusinessDateTime(new Date(sale.approved_at))}</Row> : null}
            {decisions.length ? (
              <Row label={t("sales.decisions")}>
                {decisions.map((d) => (
                  <span key={d.decided_at} className="block [&+&]:mt-2">
                    {d.decision === "approved" ? t("sales.decisionApproved", { by: d.by ?? "—" }) : t("sales.decisionRejected", { by: d.by ?? "—", reason: d.reason ?? "" })}
                    <span className="block text-xs font-normal text-muted-foreground">{formatBusinessDateTime(new Date(d.decided_at))}</span>
                  </span>
                ))}
              </Row>
            ) : null}
            {refunds.length ? (
              <Row label={t("nav.refunds")}>
                {refunds.map((r) => (
                  <span key={r.id} className="block [&+&]:mt-2">
                    <span className="flex flex-wrap items-center gap-2">
                      {formatUSD(r.amount)} · {t(`refunds.reasons.${r.reason}`)}
                      <RefundStatusBadge status={r.status} />
                    </span>
                    <span className="block text-xs font-normal text-muted-foreground">
                      {formatBusinessDateTime(new Date(r.requested_at))} · {r.requester}
                      {r.decision_note ? ` · ${r.decision_note}` : ""}
                    </span>
                  </span>
                ))}
              </Row>
            ) : null}
            {auditCases.length ? (
              <Row label={t("audit.saleCases")}>
                <span className="flex flex-wrap gap-x-4 gap-y-2">
                  {auditCases.map((c) => (
                    <Link key={c.id} href={`/audit/cases/${c.id}`} className="inline-flex items-center gap-2 text-brand-link underline-offset-4 hover:underline">
                      {t("audit.caseNo", { no: String(c.case_no) })}
                      <CaseStatusBadge status={c.outcome && c.status === "resolved" ? c.outcome : c.status} />
                    </Link>
                  ))}
                </span>
              </Row>
            ) : null}
          </dl>
        </Panel>
      </div>
    </div>
  );
}

export default function SaleDetailPage(props: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <PageShell title={t("sales.detailTitle")} fallback={<DetailSkeleton />}>
      <Detail params={props.params} searchParams={props.searchParams} />
    </PageShell>
  );
}
