import type { ReactNode } from "react";
import { AccessDenied } from "@/components/access-denied";
import { PageShell } from "@/components/layout/page-shell";
import { PanelsSkeleton } from "@/components/page-skeleton";
import { PageTabs } from "@/components/page-tabs";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";

async function Guarded({ children }: { children: ReactNode }) {
  const access = await getAccess();
  if (!can(access, ["stock.read", "stock.receive", "stock.transfer"])) return <AccessDenied />;
  return children;
}

/**
 * Header, tabs and the stock.read check shared by every Stock page; the database checks every action again.
 * Same page frame as the other restyled pages (redesign R7): the tabs show at once, above the loading placeholder.
 */
export function StockShell({ children }: { children: ReactNode }) {
  return (
    <PageShell
      title={t("stock.title")}
      fallback={<PanelsSkeleton count={2} />}
      before={
        <PageTabs
          label="nav.stock"
          tabs={[
            { href: "/stock", label: "stock.tabOverview" },
            { href: "/stock/deliveries", label: "stock.tabDeliveries" },
            { href: "/stock/returns", label: "stock.tabReturns" },
            { href: "/stock/history", label: "stock.tabHistory" },
          ]}
        />
      }
    >
      <Guarded>{children}</Guarded>
    </PageShell>
  );
}
