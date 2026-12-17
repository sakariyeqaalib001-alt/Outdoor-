import type { ReactNode } from "react";
import { AccessDenied } from "@/components/access-denied";
import { PageShell } from "@/components/layout/page-shell";
import { PanelsSkeleton } from "@/components/page-skeleton";
import { PageTabs } from "@/components/page-tabs";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";

/** Renders the page content only for settings.manage; the database checks again on every change. */
async function Guarded({ children }: { children: ReactNode }) {
  const access = await getAccess();
  if (!can(access, "settings.manage")) return <AccessDenied />;
  return children;
}

/**
 * Header, tabs and permission check shared by every Settings page (SDD §9), in the shared page frame (redesign R11):
 * the tabs show above the loading placeholder.
 */
export function SettingsShell({ children, fallback }: { children: ReactNode; fallback?: ReactNode }) {
  return (
    <PageShell
      title={t("settings.title")}
      fallback={fallback ?? <PanelsSkeleton count={2} />}
      before={
        <PageTabs
          label="nav.settings"
          tabs={[
            { href: "/settings", label: "settings.tabGeneral" },
            { href: "/settings/branches", label: "settings.tabBranches" },
            { href: "/settings/districts", label: "settings.tabDistricts" },
            { href: "/settings/lists", label: "settings.tabLists" },
            { href: "/settings/leads", label: "settings.tabLeads" },
            { href: "/settings/whatsapp", label: "settings.tabWhatsApp" },
            { href: "/settings/holidays", label: "settings.tabHolidays" },
            { href: "/settings/retention", label: "settings.tabRetention" },
            { href: "/settings/readiness", label: "settings.tabReadiness" },
          ]}
        />
      }
    >
      <Guarded>{children}</Guarded>
    </PageShell>
  );
}
