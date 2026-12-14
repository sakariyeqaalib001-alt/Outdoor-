import type { Metadata } from "next";
import { AccessDenied } from "@/components/access-denied";
import { PageShell } from "@/components/layout/page-shell";
import { FormSkeleton } from "@/components/page-skeleton";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { getCampaignOptions } from "@/server/whatsapp/campaigns";
import { CampaignForm } from "../campaign-form";

export const metadata: Metadata = { title: t("whatsapp.campaigns.newTitle") };

/** New Campaign (W4, D-60): Marketing Manager and Super Admin. */
async function NewCampaign() {
  const access = await getAccess();
  if (!can(access, "whatsapp.campaigns")) return <AccessDenied />;
  return <CampaignForm options={await getCampaignOptions()} />;
}

export default function NewCampaignPage() {
  return (
    <PageShell title={t("whatsapp.campaigns.newTitle")} fallback={<FormSkeleton />}>
      <NewCampaign />
    </PageShell>
  );
}
