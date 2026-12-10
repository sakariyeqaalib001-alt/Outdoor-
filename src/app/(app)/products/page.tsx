import type { Metadata } from "next";
import { AccessDenied } from "@/components/access-denied";
import { PageShell } from "@/components/layout/page-shell";
import { PanelsSkeleton } from "@/components/page-skeleton";
import { businessToday } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { listProducts } from "@/server/settings/queries";
import { ProductsView } from "./products-view";

export const metadata: Metadata = { title: t("nav.products") };

async function ProductsContent() {
  const access = await getAccess();
  if (!can(access, ["prices.manage", "settings.manage"])) return <AccessDenied />;
  const { products, plans, prices } = await listProducts();
  return (
    <ProductsView
      products={products}
      plans={plans}
      prices={prices}
      today={businessToday()}
      canManage={can(access, "prices.manage")}
    />
  );
}

export default function ProductsPage() {
  return (
    <PageShell title={t("products.title")} fallback={<PanelsSkeleton count={3} intro={false} />}>
      <ProductsContent />
    </PageShell>
  );
}
