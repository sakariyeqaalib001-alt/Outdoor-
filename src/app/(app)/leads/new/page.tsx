import type { Metadata } from "next";
import { Ban } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { PageShell } from "@/components/layout/page-shell";
import { Notice } from "@/components/notice";
import { FormSkeleton } from "@/components/page-skeleton";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { getLeadFormData } from "@/server/leads/queries";
import { LeadFormLoader } from "../lead-form-loader";

export const metadata: Metadata = { title: t("leads.newTitle") };

/** New Lead (Lead Management L1, D-59): Sales Agents and Team Leaders; Super Admins do not register leads. */
async function NewLead() {
  const access = await getAccess();
  if (!can(access, "leads.create")) return <AccessDenied />;
  if (access.roles.includes("super_admin")) return <Notice icon={Ban} body={t("leads.errors.superAdmin")} className="mx-auto w-full max-w-2xl" />;
  const data = await getLeadFormData();
  return <LeadFormLoader data={data} />;
}

export default function NewLeadPage() {
  return (
    <PageShell title={t("leads.newTitle")} fallback={<FormSkeleton />}>
      <NewLead />
    </PageShell>
  );
}
