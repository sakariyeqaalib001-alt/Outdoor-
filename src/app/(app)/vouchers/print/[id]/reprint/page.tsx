import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AccessDenied } from "@/components/access-denied";
import { PageShell } from "@/components/layout/page-shell";
import { FormSkeleton } from "@/components/page-skeleton";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { getPrintBatch } from "@/server/vouchers/print-queries";
import { ReprintForm } from "./reprint-form";

export const metadata: Metadata = { title: t("vouchers.print.reprint.title") };

type Params = Promise<{ id: string }>;

async function Reprint({ params }: { params: Params }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const access = await getAccess();
  if (!can(access, "vouchers.print")) return <AccessDenied />;
  const { batch, cards } = await getPrintBatch(id);
  if (!batch || batch.status === "cancelled") notFound();
  return <ReprintForm batchId={batch.batch_id} batchNo={batch.batch_no} campaign={batch.campaign_name} seqs={cards.map((c) => c.seq)} />;
}

export default function ReprintPage({ params }: { params: Params }) {
  return (
    <PageShell title={t("vouchers.print.reprint.title")} fallback={<FormSkeleton />}>
      <Reprint params={params} />
    </PageShell>
  );
}
