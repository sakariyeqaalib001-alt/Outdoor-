import type { Metadata } from "next";
import { AccessDenied } from "@/components/access-denied";
import { PageShell } from "@/components/layout/page-shell";
import { FormSkeleton } from "@/components/page-skeleton";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { VerifySearch } from "./verify-search";

export const metadata: Metadata = { title: t("nav.voucherVerify") };

/** Branch: type a voucher code (scanning the QR opens /vouchers/verify/<QR identity> directly). V4, D-58. */
async function Verify() {
  const access = await getAccess();
  if (!can(access, "vouchers.redeem")) return <AccessDenied />;
  return <VerifySearch />;
}

export default function VerifyPage() {
  return (
    <PageShell title={t("vouchers.verify.title")} fallback={<FormSkeleton />}>
      <Verify />
    </PageShell>
  );
}
