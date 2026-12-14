import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft, ArrowRightLeft, BadgeCheck, CircleCheck, CircleX, Hourglass, type LucideIcon, Pencil, PencilLine, PhoneCall, RotateCcw, Sparkles, Tag,
} from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { FigureList } from "@/components/dashboard/overview";
import { InfoStrip } from "@/components/info-strip";
import { PageShell } from "@/components/layout/page-shell";
import { DetailSkeleton } from "@/components/page-skeleton";
import { CARD, PAD, Panel } from "@/components/panel";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { businessToday, formatBusinessDateTime, formatDateOnly } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { displayPhone, LEAD_OUTCOME_BADGE, LEAD_STATUS_BADGE } from "@/lib/leads";
import { can, getAccess } from "@/server/auth/access";
import { getAssignableAgents, getLead, getLeadFormData, type LeadEvent } from "@/server/leads/queries";
import { ReassignDialog, ReopenDialog } from "./lead-actions";
import { getConsent } from "@/server/whatsapp/queries";
import { consentText } from "@/components/whatsapp-consent";

export const metadata: Metadata = { title: t("nav.leads") };

type Params = Promise<{ id: string }>;
type Search = Promise<{ saved?: string }>;

const SAVED = ["new", "existing", "updated", "followUp", "lost"] as const;

const FIELD_LABEL: Record<string, MessageKey> = {
  customer_kind: "leads.form.customerKind", full_name: "leads.form.fullName", business_name: "leads.form.businessName", phone: "leads.form.phone",
  product_id: "leads.form.service", service_other: "leads.form.service", branch_id: "leads.form.branch", district_id: "leads.form.district",
  area: "leads.form.area", next_follow_up: "leads.form.nextFollowUp", notes: "leads.form.notes",
};

const ICON: Record<LeadEvent["action"], LucideIcon> = {
  created: Sparkles, updated: PencilLine, status_changed: Tag, follow_up: PhoneCall, reassigned: ArrowRightLeft,
  lost: CircleX, converted: BadgeCheck, reopened: RotateCcw,
};

const statusName = (s: unknown) => t(`leads.statuses.${String(s)}` as MessageKey);

/** One timeline line in plain words, and an optional second line. */
function describe(e: LeadEvent): [string, string | null] {
  const d = e.details;
  switch (e.action) {
    case "created":
      return [t("leads.history.created", { status: statusName(d.status) }), null];
    case "status_changed":
      return [t("leads.history.statusChanged", { from: statusName(d.from), to: statusName(d.to) }), null];
    case "follow_up": {
      const f = e.follow_up;
      if (!f) return [t("leads.history.followUpShort"), null];
      const head = t("leads.history.followUp", { method: t(`leads.methods.${f.method}`), reached: t(f.reached ? "leads.followUp.reachedYes" : "leads.followUp.reachedNo") });
      const next = f.next_follow_up ? ` · ${t("leads.history.next", { date: formatDateOnly(f.next_follow_up) })}` : "";
      return [head, `“${f.comment}”${next}`];
    }
    case "reassigned":
      return [t("leads.history.reassigned", { from: String(d.from_name ?? "—"), to: String(d.to_name ?? "—") }), String(d.reason ?? "")];
    case "lost":
      return [t("leads.history.lost", { reason: String(d.reason ?? "—") }), null];
    case "converted":
      return [t(d.was === "lost" ? "leads.history.convertedFromLost" : "leads.history.converted"), null];
    case "reopened":
      return [t("leads.history.reopened", { status: statusName(d.status) }), String(d.reason ?? "")];
    default: {
      const fields = [...new Set(((d.fields as string[]) ?? []).map((f) => t(FIELD_LABEL[f] ?? "leads.history.other").toLowerCase()))];
      return [t("leads.history.updated", { fields: fields.join(", ") }), null];
    }
  }
}

/** One lead (L1–L2, D-59): details, next follow-up, outcome, the actions allowed to the caller and the full timeline. */
async function Lead({ params, searchParams }: { params: Params; searchParams: Search }) {
  const [{ id }, { saved }] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const access = await getAccess();
  if (!can(access, "leads.read")) return <AccessDenied />;
  const l = await getLead(id);
  if (!l) notFound();
  const today = businessToday();
  const overdue = l.outcome === "open" && l.next_follow_up !== null && l.next_follow_up < today;
  const title = l.customer_kind === "business" && l.business_name ? l.business_name : l.full_name;
  const [options, formData, consent] = await Promise.all([
    l.can_reassign ? getAssignableAgents(l.id) : Promise.resolve([]),
    l.can_reopen ? getLeadFormData(l.city_id) : Promise.resolve(null),
    getConsent("lead", l.id),
  ]);

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <Link href="/leads" className="flex w-fit items-center gap-1 text-[13.5px] font-semibold text-brand-link underline-offset-4 hover:underline">
        <ArrowLeft aria-hidden="true" className="size-3.5 stroke-2" />{t("leads.back")}
      </Link>
      {saved && (SAVED as readonly string[]).includes(saved) ? (
        <InfoStrip icon={CircleCheck}>{t(`leads.saved.${saved}` as MessageKey, { no: l.lead_no })}</InfoStrip>
      ) : null}
      <section className={`${CARD} ${PAD} flex flex-wrap items-start justify-between gap-3`}>
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-lg leading-snug break-words text-foreground normal-case">{title}</h2>
            <StatusBadge status={LEAD_STATUS_BADGE[l.status]} label={t(`leads.statuses.${l.status}`)} />
            <StatusBadge status={LEAD_OUTCOME_BADGE[l.outcome]} label={t(`leads.outcomes.${l.outcome}`)} />
            {l.stale ? <StatusBadge status="pending" label={t("leads.noActivity")} /> : null}
            {l.existing_customer ? <StatusBadge status="onHold" label={t("leads.existingCustomer")} /> : null}
          </div>
          <p className="text-[13px] text-muted-foreground tabular-nums">
            {t("leads.headerLine", { no: l.lead_no, agent: l.agent, at: formatBusinessDateTime(new Date(l.created_at)) })}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {l.can_follow_up ? (
            <Button asChild className="h-11 md:h-9"><Link href={`/leads/${l.id}/follow-up`}><PhoneCall aria-hidden="true" />{t("leads.followUp.button")}</Link></Button>
          ) : null}
          {l.can_edit ? (
            <Button asChild variant="outline" className="h-11 md:h-9"><Link href={`/leads/${l.id}/edit`}><Pencil aria-hidden="true" />{t("leads.edit")}</Link></Button>
          ) : null}
          {l.can_reassign ? <ReassignDialog leadId={l.id} leadNo={l.lead_no} customer={title} agent={l.agent} options={options} /> : null}
          {l.can_reopen && formData ? (
            <ReopenDialog leadId={l.id} leadNo={l.lead_no} customer={title} lostReason={l.lost_reason ?? "—"} today={formData.today} days={formData.days} />
          ) : null}
        </div>
      </section>
      {l.outcome === "converted" ? (
        <InfoStrip icon={BadgeCheck}>
          {t("leads.convertedStrip", { date: formatBusinessDateTime(new Date(l.converted_at ?? l.last_activity_at)) })}{" "}
          {l.converted_sale_id && can(access, "sales.read") ? (
            <Link href={`/sales/${l.converted_sale_id}`} className="font-semibold text-brand-link underline-offset-4 hover:underline">{t("leads.openSale")}</Link>
          ) : null}
        </InfoStrip>
      ) : l.outcome === "lost" ? (
        <InfoStrip icon={CircleX}>{t("leads.lostStrip", { reason: l.lost_reason ?? "—", date: formatBusinessDateTime(new Date(l.lost_at ?? l.last_activity_at)) })}</InfoStrip>
      ) : l.stale ? (
        <InfoStrip icon={Hourglass} tone="warning">{t("leads.staleStrip")}</InfoStrip>
      ) : null}
      <div className="grid gap-4 md:gap-[18px] lg:grid-cols-2 xl:gap-5">
        <Panel title={t("leads.form.customerSection")}>
          <FigureList size="md" className="grid-cols-2" items={[
            [t("leads.form.customerKind"), t(`leads.kinds.${l.customer_kind}`)],
            [t("leads.form.phone"), displayPhone(l.phone)],
            [t(l.customer_kind === "business" ? "leads.form.contactName" : "leads.form.fullName"), l.full_name],
            ...(l.customer_kind === "business" ? [[t("leads.form.businessName"), l.business_name ?? "—"] as [string, string]] : []),
            [t("whatsapp.consent.line"), consentText(consent)],
          ]} />
        </Panel>
        <Panel title={t("leads.form.interestSection")}>
          <FigureList size="md" className="grid-cols-2" items={[
            [t("leads.form.service"), l.service],
            [t("leads.form.status"), t(`leads.statuses.${l.status}`)],
            [t(l.status === "cold" ? "leads.form.reengage" : "leads.form.nextFollowUp"),
              l.outcome !== "open" ? "—" : l.next_follow_up ? `${formatDateOnly(l.next_follow_up)}${overdue ? ` · ${t("leads.overdue")}` : l.next_follow_up === today ? ` · ${t("leads.today")}` : ""}` : "—"],
            [t("leads.lastActivity"), formatBusinessDateTime(new Date(l.last_activity_at))],
          ]} />
        </Panel>
        <Panel title={t("leads.form.whereSection")}>
          <FigureList size="md" className="grid-cols-2" items={[
            [t("leads.form.city"), l.city],
            [t("leads.form.district"), l.district],
            [t("leads.form.area"), l.area],
            [t("leads.form.branch"), l.branch],
          ]} />
        </Panel>
        <Panel title={t("leads.form.notes")}>
          <p className="text-[13.5px] whitespace-pre-line text-foreground">{l.notes ?? t("leads.noNotes")}</p>
        </Panel>
      </div>
      <Panel title={t("leads.history.title")} description={t("leads.history.body")}>
        <ol className="flex flex-col">
          {l.events.map((e, i) => {
            const Icon = ICON[e.action] ?? PencilLine;
            const [head, sub] = describe(e);
            return (
              <li key={`${e.occurred_at}-${i}`} className="flex items-start gap-3 border-b border-border/60 py-3 first:pt-0 last:border-b-0 last:pb-0">
                <span className="flex size-[34px] shrink-0 items-center justify-center rounded-[9px] bg-primary/10 text-primary">
                  <Icon aria-hidden="true" className="size-[17px] stroke-[1.8]" />
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-[13.5px] font-semibold text-foreground">{head}</span>
                  {sub ? <span className="text-[13px] break-words whitespace-pre-line text-muted-foreground">{sub}</span> : null}
                  <span className="text-xs text-muted-foreground tabular-nums">{formatBusinessDateTime(new Date(e.occurred_at))} · {e.actor ?? "—"}</span>
                </div>
              </li>
            );
          })}
        </ol>
      </Panel>
    </div>
  );
}

export default function LeadPage({ params, searchParams }: { params: Params; searchParams: Search }) {
  return (
    <PageShell title={t("leads.title")} fallback={<DetailSkeleton />}>
      <Lead params={params} searchParams={searchParams} />
    </PageShell>
  );
}
