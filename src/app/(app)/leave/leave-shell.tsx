import type { ReactNode } from "react";
import { AppHeader } from "@/components/layout/app-header";
import { PageTabs } from "@/components/page-tabs";
import { t } from "@/lib/i18n";

/** Header and tabs for the leave pages (tabs only for Super Admin; each page checks access itself). */
export function LeaveShell({ children, tabs }: { children: ReactNode; tabs: boolean }) {
  return (
    <>
      <AppHeader title={t("leave.title")} />
      <div className="flex flex-col gap-4 p-4 md:p-6">
        {tabs ? (
          <PageTabs
            label="nav.leave"
            tabs={[
              { href: "/leave", label: "leave.tabRequests" },
              { href: "/leave/entitlements", label: "leave.tabEntitlements" },
            ]}
          />
        ) : null}
        {children}
      </div>
    </>
  );
}
