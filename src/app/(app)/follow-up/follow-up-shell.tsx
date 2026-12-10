import type { ReactNode } from "react";
import { AccessDenied } from "@/components/access-denied";
import { PageShell } from "@/components/layout/page-shell";
import { PanelsSkeleton } from "@/components/page-skeleton";
import { PageTabs } from "@/components/page-tabs";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";

async function Guarded({ children }: { children: ReactNode }) {
  const access = await getAccess();
  if (!can(access, "followup.read")) return <AccessDenied />;
  return children;
}

/** Header, tabs and the followup.read check shared by the follow-up pages; the database checks every call again. */
export function FollowUpShell({ children }: { children: ReactNode }) {
  return (
    <PageShell
      title={t("followUp.title")}
      fallback={<PanelsSkeleton count={1} />}
      before={
        <PageTabs
          label="nav.followUp"
          tabs={[
            { href: "/follow-up", label: "followUp.tabDue" },
            { href: "/follow-up/overdue", label: "followUp.tabOverdue" },
          ]}
        />
      }
    >
      <Guarded>{children}</Guarded>
    </PageShell>
  );
}
