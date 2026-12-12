import type { Metadata } from "next";
import { Ban } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { Notice } from "@/components/notice";
import { PageShell } from "@/components/layout/page-shell";
import { FormSkeleton } from "@/components/page-skeleton";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { getCities, getMyVouchers } from "@/server/vouchers/queries";
import { GiveForm, type HeldCard } from "./give-form";

export const metadata: Metadata = { title: t("vouchers.give.title") };

async function Give() {
  const access = await getAccess();
  if (!can(access, "vouchers.distribute")) return <AccessDenied />;
  if (access.roles.includes("super_admin")) return <Notice icon={Ban} body={t("vouchers.mine.superAdmin")} className="mx-auto w-full max-w-2xl" />;
  const [{ campaigns, vouchers }, { cities, myCity }] = await Promise.all([getMyVouchers(), getCities()]);
  const open = new Map(campaigns.filter((c) => c.phase !== "ended").map((c) => [c.campaign_id, c]));
  const cards: HeldCard[] = vouchers
    .filter((v) => v.status === "allocated" && open.has(v.campaign_id))
    .map((v) => {
      const c = open.get(v.campaign_id)!;
      return { code: v.code, seq: v.seq, campaign: c.name, offer: c.voucher_type, customerType: c.customer_type, expiry: c.expiry_date };
    });
  return <GiveForm cards={cards} cities={cities} myCity={myCity} />;
}

export default function GivePage() {
  return (
    <PageShell title={t("vouchers.give.title")} fallback={<FormSkeleton />}>
      <Give />
    </PageShell>
  );
}
