import { Suspense } from "react";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { t } from "@/lib/i18n";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { PermittedNav } from "@/components/layout/permitted-nav";
import { UserCard } from "@/components/layout/user-card";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <SidebarProvider>
      {/* Keyboard users jump past the menu (WCAG 2.4.1, P20-3); shown only when focused. */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-primary-foreground focus:ring-3 focus:ring-ring/50 focus:outline-none"
      >
        {t("layout.skipToContent")}
      </a>
      <AppSidebar
        nav={
          <Suspense fallback={<div className="space-y-2 p-3">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}</div>}>
            <PermittedNav />
          </Suspense>
        }
        footer={
          <Suspense fallback={<Skeleton className="h-12 w-full" />}>
            <UserCard />
          </Suspense>
        }
      />
      <SidebarInset id="main-content" tabIndex={-1} className="min-w-0 bg-muted/50 outline-none">{children}</SidebarInset>
    </SidebarProvider>
  );
}
