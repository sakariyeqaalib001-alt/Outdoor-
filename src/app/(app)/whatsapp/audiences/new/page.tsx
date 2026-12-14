import type { Metadata } from "next";
import { AccessDenied } from "@/components/access-denied";
import { PageShell } from "@/components/layout/page-shell";
import { FormSkeleton } from "@/components/page-skeleton";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { getAudienceOptions } from "@/server/whatsapp/audiences";
import { AudienceBuilder } from "../audience-builder";

export const metadata: Metadata = { title: t("whatsapp.audiences.newTitle") };

/** New Audience (W3, D-60): Marketing Manager and Super Admin. */
async function NewAudience() {
  const access = await getAccess();
  if (!can(access, "whatsapp.audiences")) return <AccessDenied />;
  return <AudienceBuilder options={await getAudienceOptions()} />;
}

export default function NewAudiencePage() {
  return (
    <PageShell title={t("whatsapp.audiences.newTitle")} fallback={<FormSkeleton />}>
      <NewAudience />
    </PageShell>
  );
}
