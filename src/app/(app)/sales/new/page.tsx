import type { Metadata } from "next";
import { Ban } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { PageShell } from "@/components/layout/page-shell";
import { Notice } from "@/components/notice";
import { FormSkeleton } from "@/components/page-skeleton";
import { businessMonth } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { getSaleFormData } from "@/server/sales/queries";
import { SaleFormLoader } from "./sale-form-loader";

export const metadata: Metadata = { title: t("sales.newSale") };

async function NewSale() {
  const access = await getAccess();
  if (!can(access, "sales.create")) return <AccessDenied />;
  // D-38: Super Admins do not register sales (nobody could approve them).
  if (access.roles.includes("super_admin")) return <Notice icon={Ban} body={t("sales.errors.superAdmin")} className="mx-auto w-full max-w-2xl" />;
  const data = await getSaleFormData(can(access, "sales.override_city"));
  return <SaleFormLoader data={data} currentMonth={businessMonth(new Date())} />;
}

export default function NewSalePage() {
  return (
    <PageShell title={t("sales.newTitle")} fallback={<FormSkeleton />}>
      <NewSale />
    </PageShell>
  );
}
