import type { Metadata } from "next";
import { AccessDenied } from "@/components/access-denied";
import { PageShell } from "@/components/layout/page-shell";
import { FormSkeleton } from "@/components/page-skeleton";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { getTemplateFormOptions } from "@/server/whatsapp/templates";
import { TemplateForm } from "../template-form";

export const metadata: Metadata = { title: t("whatsapp.templates.newTitle") };

/** New Template (W2, D-60): Marketing Manager and Super Admin. */
async function NewTemplate() {
  const access = await getAccess();
  if (!can(access, "whatsapp.templates")) return <AccessDenied />;
  return <TemplateForm options={await getTemplateFormOptions()} />;
}

export default function NewTemplatePage() {
  return (
    <PageShell title={t("whatsapp.templates.newTitle")} fallback={<FormSkeleton />}>
      <NewTemplate />
    </PageShell>
  );
}
