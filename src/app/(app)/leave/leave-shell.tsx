import { Suspense, type ReactNode } from "react";
import { PageShell } from "@/components/layout/page-shell";
import { PanelsSkeleton } from "@/components/page-skeleton";
import { PageTabs } from "@/components/page-tabs";
import { t } from "@/lib/i18n";
import { getAccess } from "@/server/auth/access";

const TABS = (
  <PageTabs
    label="nav.leave"
    tabs={[
      { href: "/leave", label: "leave.tabRequests" },
      { href: "/leave/entitlements", label: "leave.tabEntitlements" },
    ]}
  />
);

/** The tabs for Super Admin only (leave.review all), shown as soon as access is known. */
async function TabsByAccess() {
  const access = await getAccess();
  return access.permissions["leave.review"] === "all" ? TABS : null;
}

/**
 * Header and tabs for the leave pages, in the shared page frame (redesign R10): the tabs show above the loading
 * placeholder. tabs "access" shows them only to Super Admin; each page checks access itself.
 */
export function LeaveShell({ children, tabs, fallback }: { children: ReactNode; tabs: boolean | "access"; fallback?: ReactNode }) {
  return (
    <PageShell
      title={t("leave.title")}
      fallback={fallback ?? <PanelsSkeleton count={2} />}
      before={tabs === "access" ? <Suspense fallback={null}><TabsByAccess /></Suspense> : tabs ? TABS : undefined}
    >
      {children}
    </PageShell>
  );
}
