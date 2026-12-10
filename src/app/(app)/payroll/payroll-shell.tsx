import { Suspense, type ReactNode } from "react";
import { PageShell } from "@/components/layout/page-shell";
import { PanelsSkeleton } from "@/components/page-skeleton";
import { PageTabs } from "@/components/page-tabs";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";

const TABS = (
  <PageTabs
    label="nav.payroll"
    tabs={[
      { href: "/payroll", label: "payroll.tabSheet" },
      { href: "/payroll/profiles", label: "payroll.tabProfiles" },
      { href: "/payroll/rules", label: "payroll.tabRules" },
    ]}
  />
);

/** The tabs for Finance / Super Admin only (an agent's payslip page has none), shown as soon as access is known. */
async function TabsByAccess() {
  const access = await getAccess();
  return access.permissions["payroll.read"] === "all" || can(access, "settings.manage") ? TABS : null;
}

/**
 * Header and tabs for the payroll pages, in the shared page frame (redesign R10): the tabs show above the loading
 * placeholder. tabs "access" shows them only to Finance / Super Admin; pages check access themselves.
 */
export function PayrollShell({ children, tabs, fallback }: { children: ReactNode; tabs: boolean | "access"; fallback?: ReactNode }) {
  return (
    <PageShell
      title={t("payroll.title")}
      fallback={fallback ?? <PanelsSkeleton count={2} />}
      before={tabs === "access" ? <Suspense fallback={null}><TabsByAccess /></Suspense> : tabs ? TABS : undefined}
    >
      {children}
    </PageShell>
  );
}
