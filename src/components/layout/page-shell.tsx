import { Suspense } from "react";
import { AppHeader } from "./app-header";

/**
 * Page frame of every restyled page (Sales Overview spacing, redesign R3/R4): top bar, the title under it on
 * phones, and a loading placeholder while the page's data loads. `before` (e.g. page tabs) shows at once,
 * above the loading placeholder.
 */
export function PageShell({ title, fallback, before, children }: { title: string; fallback: React.ReactNode; before?: React.ReactNode; children: React.ReactNode }) {
  return (
    <>
      <AppHeader title={title} titleInPageOnMobile />
      <div className="flex flex-1 flex-col gap-4 px-4 pt-4 pb-7 md:px-6 md:pt-[18px] md:pb-8 xl:px-8 xl:pt-5 xl:pb-10">
        <h1 className="text-xl text-foreground normal-case md:hidden">{title}</h1>
        {before}
        <Suspense fallback={fallback}>{children}</Suspense>
      </div>
    </>
  );
}
