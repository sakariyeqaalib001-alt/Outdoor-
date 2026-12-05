import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ChevronRight } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { AppHeader } from "@/components/layout/app-header";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { t, type MessageKey } from "@/lib/i18n";
import { getCatalogue } from "@/server/reports/data";

export const metadata: Metadata = { title: t("nav.reports") };

/** Report catalogue (BRD §9.2): only the reports the signed-in user may open. */
async function Catalogue() {
  const catalogue = await getCatalogue();
  if (catalogue.length === 0) return <AccessDenied />;
  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">{t("reports.intro")}</p>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {catalogue.map((c) => (
          <Link key={c.report} href={`/reports/${c.report}`} className="group/report">
            <Card className="h-full transition-colors group-hover/report:bg-muted/40 group-hover/report:ring-brand-highlight/60">
              <CardContent className="flex items-start justify-between gap-3">
                <div>
                  <div className="font-semibold">{t(`reports.names.${c.report}` as MessageKey)}</div>
                  <p className="text-sm text-muted-foreground">{t(`reports.about.${c.report}` as MessageKey)}</p>
                  {c.can_export ? <p className="mt-1 text-xs text-muted-foreground">{t("reports.exportable")}</p> : null}
                </div>
                <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}

export default function ReportsPage() {
  return (
    <>
      <AppHeader title={t("reports.title")} />
      <div className="p-4 md:p-6">
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <Catalogue />
        </Suspense>
      </div>
    </>
  );
}
