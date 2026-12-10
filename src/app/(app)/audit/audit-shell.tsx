import type { ReactNode } from "react";
import { PageShell } from "@/components/layout/page-shell";
import { PanelsSkeleton } from "@/components/page-skeleton";
import { t } from "@/lib/i18n";
import { AuditTabs } from "./audit-ui";

/** Page frame shared by the Audit tabs (redesign R8): the tabs show at once, above the loading placeholder. */
export function AuditShell({ children }: { children: ReactNode }) {
  return (
    <PageShell title={t("audit.title")} fallback={<PanelsSkeleton count={1} />} before={<AuditTabs />}>
      {children}
    </PageShell>
  );
}
