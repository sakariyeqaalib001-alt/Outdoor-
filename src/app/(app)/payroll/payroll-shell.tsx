import type { ReactNode } from "react";
import { AppHeader } from "@/components/layout/app-header";
import { PageTabs } from "@/components/page-tabs";
import { t } from "@/lib/i18n";

/** Header and tabs for the payroll pages (the tabs only matter to Finance / Super Admin; pages check access themselves). */
export function PayrollShell({ children, tabs }: { children: ReactNode; tabs: boolean }) {
  return (
    <>
      <AppHeader title={t("payroll.title")} />
      <div className="flex flex-col gap-4 p-4 md:p-6">
        {tabs ? (
          <PageTabs
            label="nav.payroll"
            tabs={[
              { href: "/payroll", label: "payroll.tabSheet" },
              { href: "/payroll/profiles", label: "payroll.tabProfiles" },
              { href: "/payroll/rules", label: "payroll.tabRules" },
            ]}
          />
        ) : null}
        {children}
      </div>
    </>
  );
}
