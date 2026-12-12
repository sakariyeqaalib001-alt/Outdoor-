import type { Metadata } from "next";
import { AccessDenied } from "@/components/access-denied";
import { PageShell } from "@/components/layout/page-shell";
import { FormSkeleton } from "@/components/page-skeleton";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { listAllocatableAgents, listCampaigns } from "@/server/vouchers/queries";
import { AllocateForm } from "./allocate-form";

export const metadata: Metadata = { title: t("vouchers.alloc.title") };

type Search = Promise<{ campaign?: string }>;

async function Allocate({ searchParams }: { searchParams: Search }) {
  const access = await getAccess();
  if (!can(access, "vouchers.allocate")) return <AccessDenied />;
  const [{ campaign }, campaigns, agents] = await Promise.all([searchParams, listCampaigns(), listAllocatableAgents()]);
  const open = campaigns.filter((c) => c.phase !== "ended" && c.unallocated > 0);
  return <AllocateForm campaigns={open} agents={agents} initialCampaign={campaign} />;
}

export default function AllocatePage({ searchParams }: { searchParams: Search }) {
  return (
    <PageShell title={t("vouchers.alloc.title")} fallback={<FormSkeleton />}>
      <Allocate searchParams={searchParams} />
    </PageShell>
  );
}
