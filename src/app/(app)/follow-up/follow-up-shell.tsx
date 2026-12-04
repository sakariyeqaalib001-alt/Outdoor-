import { Suspense, type ReactNode } from "react";
import { AccessDenied } from "@/components/access-denied";
import { AppHeader } from "@/components/layout/app-header";
import { PageTabs } from "@/components/page-tabs";
import { Skeleton } from "@/components/ui/skeleton";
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
    <>
      <AppHeader title={t("followUp.title")} />
      <div className="flex flex-col gap-4 p-4 md:p-6">
        <PageTabs
          label="nav.followUp"
          tabs={[
            { href: "/follow-up", label: "followUp.tabDue" },
            { href: "/follow-up/overdue", label: "followUp.tabOverdue" },
          ]}
        />
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <Guarded>{children}</Guarded>
        </Suspense>
      </div>
    </>
  );
}
