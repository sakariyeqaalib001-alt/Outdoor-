import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AccessDenied } from "@/components/access-denied";
import { PageShell } from "@/components/layout/page-shell";
import { FormSkeleton } from "@/components/page-skeleton";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { getCampaign, listVoucherTypes } from "@/server/vouchers/queries";
import { getCampaignBranches, listBranches } from "@/server/vouchers/redeem-queries";
import { CampaignForm } from "../../campaign-form";

export const metadata: Metadata = { title: t("vouchers.editTitle") };

type Params = Promise<{ id: string }>;

async function EditCampaign({ params }: { params: Params }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const access = await getAccess();
  if (!can(access, "vouchers.manage")) return <AccessDenied />;
  const [{ summary: c, voucherTypeId }, offers, branches, accepted] = await Promise.all([getCampaign(id), listVoucherTypes(), listBranches(), getCampaignBranches(id)]);
  if (!c) notFound();
  return (
    <CampaignForm
      offers={offers}
      branches={branches}
      accepted={{ all: accepted.all, ids: accepted.ids.filter((b) => branches.some((x) => x.id === b)) }}
      locked={c.generated - c.unallocated > 0}
      campaign={{ id: c.campaign_id, name: c.name, customer_type: c.customer_type, voucher_type_id: voucherTypeId ?? "", start_date: c.start_date, expiry_date: c.expiry_date }}
    />
  );
}

export default function EditCampaignPage({ params }: { params: Params }) {
  return (
    <PageShell title={t("vouchers.editTitle")} fallback={<FormSkeleton />}>
      <EditCampaign params={params} />
    </PageShell>
  );
}
