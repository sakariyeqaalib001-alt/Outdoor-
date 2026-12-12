import type { Metadata } from "next";
import { AccessDenied } from "@/components/access-denied";
import { PageShell } from "@/components/layout/page-shell";
import { FormSkeleton } from "@/components/page-skeleton";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { listVoucherTypes } from "@/server/vouchers/queries";
import { listBranches } from "@/server/vouchers/redeem-queries";
import { CampaignForm } from "../campaign-form";

export const metadata: Metadata = { title: t("vouchers.newTitle") };

async function NewCampaign() {
  const access = await getAccess();
  if (!can(access, "vouchers.manage")) return <AccessDenied />;
  const [offers, branches] = await Promise.all([listVoucherTypes(), listBranches()]);
  return <CampaignForm offers={offers} branches={branches} />;
}

export default function NewCampaignPage() {
  return (
    <PageShell title={t("vouchers.newTitle")} fallback={<FormSkeleton />}>
      <NewCampaign />
    </PageShell>
  );
}
