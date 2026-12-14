import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { FormMessage } from "@/components/auth/form-message";
import { PageShell } from "@/components/layout/page-shell";
import { FormSkeleton } from "@/components/page-skeleton";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { getAudience, getAudienceOptions } from "@/server/whatsapp/audiences";
import { AudienceBuilder } from "../audience-builder";

export const metadata: Metadata = { title: t("whatsapp.audiences.title") };

type Params = Promise<{ id: string }>;
type Search = Promise<Record<string, string | string[] | undefined>>;

/** A saved audience (W3): the same builder, filled in; Save Changes and Switch Off / On. */
async function Audience({ params, searchParams }: { params: Params; searchParams: Search }) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const access = await getAccess();
  if (!can(access, "whatsapp.audiences")) return <AccessDenied />;
  const [audience, options] = await Promise.all([getAudience(id), getAudienceOptions()]);
  if (!audience) notFound();
  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <Link href="/whatsapp/audiences" className="inline-flex w-fit items-center gap-1.5 text-[13.5px] font-semibold text-brand-link underline-offset-4 hover:underline">
        <ArrowLeft className="size-4 stroke-2" aria-hidden="true" />{t("whatsapp.audiences.back")}
      </Link>
      {query.saved ? <FormMessage notice={t("whatsapp.audiences.saved")} /> : null}
      {!audience.is_active ? <FormMessage error={t("whatsapp.audiences.offNote")} /> : null}
      <AudienceBuilder key={audience.id} options={options} audience={audience} />
    </div>
  );
}

export default function AudiencePage({ params, searchParams }: { params: Params; searchParams: Search }) {
  return (
    <PageShell title={t("whatsapp.audiences.title")} fallback={<FormSkeleton />}>
      <Audience params={params} searchParams={searchParams} />
    </PageShell>
  );
}
