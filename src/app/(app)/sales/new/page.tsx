import type { Metadata } from "next";
import { Ban, Ticket } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { PageShell } from "@/components/layout/page-shell";
import { Notice } from "@/components/notice";
import { FormSkeleton } from "@/components/page-skeleton";
import { businessMonth } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { SALE_ERRORS } from "@/lib/sales";
import { can, getAccess } from "@/server/auth/access";
import { getSaleFormData } from "@/server/sales/queries";
import { getSalePrefill } from "@/server/vouchers/redeem-queries";
import { SaleFormLoader } from "./sale-form-loader";

export const metadata: Metadata = { title: t("sales.newSale") };

type Search = Promise<{ voucher?: string }>;

async function NewSale({ searchParams }: { searchParams: Search }) {
  const { voucher } = await searchParams;
  const access = await getAccess();
  if (!can(access, "sales.create")) return <AccessDenied />;
  // D-38: Super Admins do not register sales (nobody could approve them).
  if (access.roles.includes("super_admin")) return <Notice icon={Ban} body={t("sales.errors.superAdmin")} className="mx-auto w-full max-w-2xl" />;
  // From a redeemed voucher (Vouchers V4): the form is filled from it, or the reason it cannot be used is shown.
  let prefill;
  if (voucher !== undefined) {
    const r = /^[0-9a-f-]{36}$/.test(voucher) ? await getSalePrefill(voucher) : { error: "VOUCHER_NOT_YOURS" };
    if ("error" in r) {
      return <Notice icon={Ticket} title={t("vouchers.sale.cannotTitle")} body={t(SALE_ERRORS[Object.keys(SALE_ERRORS).find((k) => r.error.includes(k)) ?? ""] ?? "users.errors.genericError")} className="mx-auto w-full max-w-2xl" />;
    }
    prefill = r.prefill;
  }
  const data = await getSaleFormData(can(access, "sales.override_city"));
  return <SaleFormLoader data={data} currentMonth={businessMonth(new Date())} voucher={prefill} />;
}

export default function NewSalePage({ searchParams }: { searchParams: Search }) {
  return (
    <PageShell title={t("sales.newTitle")} fallback={<FormSkeleton />}>
      <NewSale searchParams={searchParams} />
    </PageShell>
  );
}
