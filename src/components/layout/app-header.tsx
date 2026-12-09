import { Suspense } from "react";
import Link from "next/link";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { BrandLogo } from "./brand-logo";
import { NotificationBell } from "./notification-bell";
import { SidebarToggle } from "./sidebar-toggle";

/**
 * Top bar: brand pattern strip (decorative, never behind text or logo), menu toggle, full logo on white,
 * page title and bell. `titleInPageOnMobile`: on phones the page shows its own title under the bar instead.
 */
export function AppHeader({ title, actions, titleInPageOnMobile }: { title: string; actions?: React.ReactNode; titleInPageOnMobile?: boolean }) {
  return (
    <header className="sticky top-[var(--env-banner-h,0px)] z-10 bg-white">
      <div
        aria-hidden="true"
        className="h-1 w-full bg-[url('/brand/pattern/so-triangle-pattern.jpg')] bg-cover bg-center"
      />
      <div className="flex h-14 items-center gap-3 border-b border-border pr-3 pl-2 md:pr-5 md:pl-3 xl:pr-6 xl:pl-4">
        <SidebarToggle />
        <Link href="/" aria-label={t("nav.dashboardOverview")} className="shrink-0 rounded-md focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
          <BrandLogo variant="primary" height={34} />
        </Link>
        <span aria-hidden="true" className={cn("h-[22px] w-px shrink-0 bg-border", titleInPageOnMobile && "hidden md:block")} />
        <h1 className={cn("min-w-0 truncate text-[17px] text-foreground normal-case", titleInPageOnMobile && "hidden md:block")}>{title}</h1>
        <div className="ml-auto flex items-center gap-2">
          {actions}
          <Suspense fallback={null}>
            <NotificationBell />
          </Suspense>
        </div>
      </div>
    </header>
  );
}
