import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Lock } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { PageShell } from "@/components/layout/page-shell";
import { Notice } from "@/components/notice";
import { FormSkeleton } from "@/components/page-skeleton";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { getTemplate, getTemplateFormOptions } from "@/server/whatsapp/templates";
import { TemplateForm } from "../../template-form";

export const metadata: Metadata = { title: t("whatsapp.templates.editTitle") };

type Params = Promise<{ id: string }>;

/** Edit Template (W2): only a Draft or a Rejected template; a submitted one is locked (Duplicate for a new version). */
async function EditTemplate({ params }: { params: Params }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const access = await getAccess();
  if (!can(access, "whatsapp.templates")) return <AccessDenied />;
  const [found, options] = await Promise.all([getTemplate(id), getTemplateFormOptions()]);
  if (!found) notFound();
  if (found.template.status !== "draft" && found.template.status !== "rejected") {
    return <Notice icon={Lock} body={t("whatsapp.templates.errors.locked")} className="mx-auto w-full max-w-2xl" />;
  }
  return <TemplateForm options={options} template={found.template} />;
}

export default function EditTemplatePage({ params }: { params: Params }) {
  return (
    <PageShell title={t("whatsapp.templates.editTitle")} fallback={<FormSkeleton />}>
      <EditTemplate params={params} />
    </PageShell>
  );
}
