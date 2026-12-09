import { Skeleton } from "@/components/ui/skeleton";
import { t } from "@/lib/i18n";

/** Loading state for a dashboard view: tabs, pill filters, four KPI cards and two panels (Sales Overview layout). */
export function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5" role="status" aria-live="polite">
      <span className="sr-only">{t("states.loading")}</span>
      <div className="flex gap-2 border-b border-border pb-2.5">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-6 w-28 rounded-md" />
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-8 w-32 rounded-full" />
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3 md:gap-3.5 xl:grid-cols-4 xl:gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-[136px] rounded-[12px]" />
        ))}
      </div>
      <div className="grid gap-3 md:grid-cols-2 md:gap-3.5 xl:gap-4">
        <Skeleton className="h-72 rounded-[12px]" />
        <Skeleton className="h-72 rounded-[12px]" />
      </div>
    </div>
  );
}
