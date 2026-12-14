import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { PageShell } from "@/components/layout/page-shell";
import { FormSkeleton } from "@/components/page-skeleton";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { getCampaign, getCampaignOptions } from "@/server/whatsapp/campaigns";
import { CampaignForm } from "../../campaign-form";

export const metadata: Metadata = { title: t("whatsapp.campaigns.editTitle") };

type Params = Promise<{ id: string }>;

/** Edit Campaign (W4): only a Draft or Rejected campaign; anything else goes back to its page. */
async function EditCampaign({ params }: { params: Params }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const access = await getAccess();
  if (!can(access, "whatsapp.campaigns")) return <AccessDenied />;
  const [found, options] = await Promise.all([getCampaign(id), getCampaignOptions()]);
  if (!found) notFound();
  const c = found.campaign;
  if (c.status !== "draft" && c.status !== "rejected") redirect(`/whatsapp/campaigns/${id}`);
  // A template no longer offered (e.g. Meta rejected it) is left out so a new one must be chosen.
  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <Link href={`/whatsapp/campaigns/${id}`} className="inline-flex w-fit items-center gap-1.5 text-[13.5px] font-semibold text-brand-link underline-offset-4 hover:underline">
        <ArrowLeft className="size-4 stroke-2" aria-hidden="true" />{t("whatsapp.campaigns.backToCampaign")}
      </Link>
      <CampaignForm options={options} campaign={{ id: c.id, name: c.name, audience_id: c.audience_id, template_id: c.template_id, send_at: c.send_at }} />
    </div>
  );
}

export default function EditCampaignPage({ params }: { params: Params }) {
  return (
    <PageShell title={t("whatsapp.campaigns.editTitle")} fallback={<FormSkeleton />}>
      <EditCampaign params={params} />
    </PageShell>
  );
}
