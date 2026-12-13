import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CircleCheck, Pencil } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { FigureList } from "@/components/dashboard/overview";
import { InfoStrip } from "@/components/info-strip";
import { PageShell } from "@/components/layout/page-shell";
import { DetailSkeleton } from "@/components/page-skeleton";
import { CARD, PAD, Panel } from "@/components/panel";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { businessToday, formatBusinessDateTime, formatDateOnly } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { displayPhone, LEAD_OUTCOME_BADGE, LEAD_STATUS_BADGE } from "@/lib/leads";
import { can, getAccess } from "@/server/auth/access";
import { getLead, type LeadEvent } from "@/server/leads/queries";

export const metadata: Metadata = { title: t("nav.leads") };

type Params = Promise<{ id: string }>;
type Search = Promise<{ saved?: string }>;

const FIELD_LABEL: Record<string, MessageKey> = {
  customer_kind: "leads.form.customerKind", full_name: "leads.form.fullName", business_name: "leads.form.businessName", phone: "leads.form.phone",
  product_id: "leads.form.service", service_other: "leads.form.service", branch_id: "leads.form.branch", district_id: "leads.form.district",
  area: "leads.form.area", next_follow_up: "leads.form.nextFollowUp", notes: "leads.form.notes",
};

/** One history line in plain words. */
function describe(e: LeadEvent): string {
  if (e.action === "created") return t("leads.history.created", { status: t(`leads.statuses.${String(e.details.status)}` as MessageKey) });
  if (e.action === "status_changed") {
    return t("leads.history.statusChanged", {
      from: t(`leads.statuses.${String(e.details.from)}` as MessageKey), to: t(`leads.statuses.${String(e.details.to)}` as MessageKey),
    });
  }
  const fields = [...new Set(((e.details.fields as string[]) ?? []).map((f) => t(FIELD_LABEL[f] ?? "leads.history.other").toLowerCase()))];
  return t("leads.history.updated", { fields: fields.join(", ") });
}

/** One lead (L1, D-59): details, the next follow-up and the history. Edit while open, for whoever may update it. */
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

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <Link href="/leads" className="flex w-fit items-center gap-1 text-[13.5px] font-semibold text-brand-link underline-offset-4 hover:underline">
        <ArrowLeft aria-hidden="true" className="size-3.5 stroke-2" />{t("leads.back")}
      </Link>
      {saved === "new" || saved === "existing" || saved === "updated" ? (
        <InfoStrip icon={CircleCheck}>{t(`leads.saved.${saved}`, { no: l.lead_no })}</InfoStrip>
      ) : null}
      <section className={`${CARD} ${PAD} flex flex-wrap items-start justify-between gap-3`}>
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-lg leading-snug break-words text-foreground normal-case">{title}</h2>
            <StatusBadge status={LEAD_STATUS_BADGE[l.status]} label={t(`leads.statuses.${l.status}`)} />
            <StatusBadge status={LEAD_OUTCOME_BADGE[l.outcome]} label={t(`leads.outcomes.${l.outcome}`)} />
            {l.existing_customer ? <StatusBadge status="onHold" label={t("leads.existingCustomer")} /> : null}
          </div>
          <p className="text-[13px] text-muted-foreground tabular-nums">
            {t("leads.headerLine", { no: l.lead_no, agent: l.agent, at: formatBusinessDateTime(new Date(l.created_at)) })}
          </p>
        </div>
        {l.can_edit ? (
          <Button asChild variant="outline" className="h-11 md:h-9"><Link href={`/leads/${l.id}/edit`}><Pencil aria-hidden="true" />{t("leads.edit")}</Link></Button>
        ) : null}
      </section>
      <div className="grid gap-4 md:gap-[18px] lg:grid-cols-2 xl:gap-5">
        <Panel title={t("leads.form.customerSection")}>
          <FigureList size="md" className="grid-cols-2" items={[
            [t("leads.form.customerKind"), t(`leads.kinds.${l.customer_kind}`)],
            [t("leads.form.phone"), displayPhone(l.phone)],
            [t(l.customer_kind === "business" ? "leads.form.contactName" : "leads.form.fullName"), l.full_name],
            ...(l.customer_kind === "business" ? [[t("leads.form.businessName"), l.business_name ?? "—"] as [string, string]] : []),
          ]} />
        </Panel>
        <Panel title={t("leads.form.interestSection")}>
          <FigureList size="md" className="grid-cols-2" items={[
            [t("leads.form.service"), l.service],
            [t("leads.form.status"), t(`leads.statuses.${l.status}`)],
            [t(l.status === "cold" ? "leads.form.reengage" : "leads.form.nextFollowUp"),
              l.next_follow_up ? `${formatDateOnly(l.next_follow_up)}${overdue ? ` · ${t("leads.overdue")}` : l.next_follow_up === today ? ` · ${t("leads.today")}` : ""}` : "—"],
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
        <Table className="min-w-[560px]">
          <TableHeader>
            <TableRow>
              <TableHead>{t("leads.history.when")}</TableHead>
              <TableHead>{t("leads.history.what")}</TableHead>
              <TableHead>{t("leads.history.by")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {l.events.map((e, i) => (
              <TableRow key={`${e.occurred_at}-${i}`}>
                <TableCell className="tabular-nums">{formatBusinessDateTime(new Date(e.occurred_at))}</TableCell>
                <TableCell className="whitespace-normal">{describe(e)}</TableCell>
                <TableCell>{e.actor ?? "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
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
