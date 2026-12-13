import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Lock } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { PageShell } from "@/components/layout/page-shell";
import { Notice } from "@/components/notice";
import { FormSkeleton } from "@/components/page-skeleton";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { getLead, getLeadFormData, getLostReasons } from "@/server/leads/queries";
import { FollowUpForm } from "./follow-up-form";

export const metadata: Metadata = { title: t("leads.followUp.title") };

type Params = Promise<{ id: string }>;

/** Record Follow-up (L2, D-59): the lead's agent or their Team Leader, while the lead is open. */
async function RecordFollowUp({ params }: { params: Params }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const access = await getAccess();
  if (!can(access, "leads.update")) return <AccessDenied />;
  const lead = await getLead(id);
  if (!lead) notFound();
  if (!lead.can_follow_up) return <Notice icon={Lock} body={t(lead.outcome === "open" ? "leads.errors.followUpRole" : "leads.errors.closed")} className="mx-auto w-full max-w-2xl" />;
  const [reasons, data] = await Promise.all([getLostReasons(), getLeadFormData(lead.city_id)]);
  return (
    <FollowUpForm
      lead={{ id: lead.id, lead_no: lead.lead_no, name: lead.customer_kind === "business" && lead.business_name ? lead.business_name : lead.full_name, status: lead.status, service: lead.service }}
      reasons={reasons.filter((r) => r.is_active)}
      today={data.today}
      days={data.days}
    />
  );
}

export default function RecordFollowUpPage({ params }: { params: Params }) {
  return (
    <PageShell title={t("leads.followUp.title")} fallback={<FormSkeleton />}>
      <RecordFollowUp params={params} />
    </PageShell>
  );
}
