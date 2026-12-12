import type { Metadata } from "next";
import { AccessDenied } from "@/components/access-denied";
import { PageShell } from "@/components/layout/page-shell";
import { FormSkeleton } from "@/components/page-skeleton";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { getPrintSettings, listPrintCampaigns } from "@/server/vouchers/print-queries";
import { PrintForm } from "./print-form";

export const metadata: Metadata = { title: t("vouchers.print.form.title") };

type Search = Promise<{ campaign?: string }>;

async function NewBatch({ searchParams }: { searchParams: Search }) {
  const access = await getAccess();
  if (!can(access, "vouchers.print")) return <AccessDenied />;
  const [{ campaign }, campaigns, settings] = await Promise.all([searchParams, listPrintCampaigns(), getPrintSettings()]);
  if (!settings) return <AccessDenied />;
  return <PrintForm campaigns={campaigns.filter((c) => !c.ended)} settings={settings} initialCampaign={campaign} />;
}

export default function NewPrintBatchPage({ searchParams }: { searchParams: Search }) {
  return (
    <PageShell title={t("vouchers.print.form.title")} fallback={<FormSkeleton />}>
      <NewBatch searchParams={searchParams} />
    </PageShell>
  );
}
