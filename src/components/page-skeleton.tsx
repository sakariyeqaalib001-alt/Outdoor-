import { Skeleton } from "@/components/ui/skeleton";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Loading placeholders shaped like the restyled pages (redesign R4), so nothing jumps when the data arrives. */

function Loading({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("flex flex-col gap-4 md:gap-[18px] xl:gap-5", className)} role="status" aria-live="polite">
      <span className="sr-only">{t("states.loading")}</span>
      {children}
    </div>
  );
}

/** Filter pills, four figure tiles and a table panel (My Sales, Free-Month Sales). */
export function ListSkeleton({ pills = 2, tiles = 4 }: { pills?: number; tiles?: number }) {
  return (
    <Loading>
      {pills ? (
        <div className="flex flex-wrap gap-2">
          {Array.from({ length: pills }).map((_, i) => (
            <Skeleton key={i} className="h-[34px] w-36 rounded-lg" />
          ))}
        </div>
      ) : null}
      {tiles ? (
        <div className="grid grid-cols-2 gap-3 md:gap-3.5 xl:grid-cols-4 xl:gap-4">
          {Array.from({ length: tiles }).map((_, i) => (
            <Skeleton key={i} className="h-[104px] rounded-[12px]" />
          ))}
        </div>
      ) : null}
      <Skeleton className="h-96 rounded-[12px]" />
    </Loading>
  );
}

/** Form panels with the summary beside them on wide screens (New Sale). */
export function FormSkeleton() {
  return (
    <Loading className="mx-auto w-full max-w-2xl xl:grid xl:max-w-[1040px] xl:grid-cols-[minmax(0,1fr)_300px] xl:items-start">
      <div className="flex flex-col gap-4">
        <Skeleton className="h-[54px] rounded-[12px]" />
        <Skeleton className="h-72 rounded-[12px]" />
        <Skeleton className="h-96 rounded-[12px]" />
      </div>
      <Skeleton className="h-56 rounded-[12px]" />
    </Loading>
  );
}

/** Header card and four detail panels (Sale detail). */
export function DetailSkeleton() {
  return (
    <Loading>
      <Skeleton className="h-5 w-40 rounded-md" />
      <Skeleton className="h-[92px] rounded-[12px]" />
      <div className="grid gap-4 lg:grid-cols-2">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-44 rounded-[12px]" />
        ))}
      </div>
    </Loading>
  );
}

/** Intro line, figure tiles and the waiting cards in two columns on wide screens (Approvals). */
export function CardsSkeleton({ tiles = 2 }: { tiles?: number }) {
  return (
    <Loading>
      <Skeleton className="h-5 w-3/4 rounded-md" />
      <div className="grid grid-cols-2 gap-3 md:gap-3.5 lg:grid-cols-3 xl:gap-4">
        {Array.from({ length: tiles }).map((_, i) => (
          <Skeleton key={i} className="h-[104px] rounded-[12px]" />
        ))}
      </div>
      <div className="grid gap-3 md:gap-3.5 xl:grid-cols-2 xl:gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-56 rounded-[12px]" />
        ))}
      </div>
    </Loading>
  );
}

/** Intro line and titled panels, side by side on wide screens when `columns` (Product Switch, Refunds, Notifications). */
export function PanelsSkeleton({ count = 2, columns = false, intro = true }: { count?: number; columns?: boolean; intro?: boolean }) {
  return (
    <Loading>
      {intro ? <Skeleton className="h-5 w-3/4 rounded-md" /> : null}
      <div className={cn("grid items-start gap-4 md:gap-[18px] xl:gap-5", columns && "xl:grid-cols-2")}>
        {Array.from({ length: count }).map((_, i) => (
          <Skeleton key={i} className={cn("rounded-[12px]", i === 0 && columns ? "h-[460px]" : "h-72")} />
        ))}
      </div>
    </Loading>
  );
}
