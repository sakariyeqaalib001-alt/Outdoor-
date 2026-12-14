import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Lock } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { PageShell } from "@/components/layout/page-shell";
import { Notice } from "@/components/notice";
import { FormSkeleton } from "@/components/page-skeleton";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { getLead, getLeadFormData } from "@/server/leads/queries";
import { getConsent } from "@/server/whatsapp/queries";
import { LeadFormLoader } from "../../lead-form-loader";

export const metadata: Metadata = { title: t("leads.editTitle") };

type Params = Promise<{ id: string }>;

/** Edit Lead (L1, D-59): the lead's own agent, their Team Leader or Super Admin, while the lead is open. City never changes. */
async function EditLead({ params }: { params: Params }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const access = await getAccess();
  if (!can(access, "leads.update")) return <AccessDenied />;
  const lead = await getLead(id);
  if (!lead) notFound();
  if (!lead.can_edit) return <Notice icon={Lock} body={t("leads.errors.cannotEdit")} className="mx-auto w-full max-w-2xl" />;
  const [data, consent] = await Promise.all([getLeadFormData(lead.city_id), getConsent("lead", id)]);
  return <LeadFormLoader data={data} lead={lead} consent={consent === true} />;
}

export default function EditLeadPage({ params }: { params: Params }) {
  return (
    <PageShell title={t("leads.editTitle")} fallback={<FormSkeleton />}>
      <EditLead params={params} />
    </PageShell>
  );
}
