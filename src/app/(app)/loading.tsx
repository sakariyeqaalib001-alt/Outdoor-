import { AppHeader } from "@/components/layout/app-header";
import { ListSkeleton } from "@/components/page-skeleton";
import { t } from "@/lib/i18n";

/**
 * Shown while a page of the system loads: the top bar and a placeholder shaped like the restyled pages (redesign R12),
 * with the same spacing as the page frame, so nothing jumps when the page appears.
 */
export default function Loading() {
  return (
    <>
      <AppHeader title={t("states.loading")} />
      <div className="flex flex-1 flex-col gap-4 px-4 pt-4 pb-7 md:px-6 md:pt-[18px] md:pb-8 xl:px-8 xl:pt-5 xl:pb-10">
        <ListSkeleton pills={2} tiles={4} />
      </div>
    </>
  );
}
