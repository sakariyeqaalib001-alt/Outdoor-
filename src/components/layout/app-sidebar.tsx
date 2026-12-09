"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader, SidebarRail, useSidebar } from "@/components/ui/sidebar";
import { BrandLogo } from "@/components/layout/brand-logo";

/** Tablet widths start with the sidebar folded to icons (redesign, T-38); the toggle opens it again. */
const TABLET = "(min-width: 768px) and (max-width: 1279px)";

function FoldOnTablet() {
  const { setOpen } = useSidebar();
  useEffect(() => {
    if (window.matchMedia(TABLET).matches) setOpen(false);
  }, [setOpen]);
  return null;
}

export function AppSidebar({ nav, footer }: { nav: React.ReactNode; footer: React.ReactNode }) {
  return (
    <Sidebar collapsible="icon" className="top-[var(--env-banner-h,0px)] h-[calc(100svh-var(--env-banner-h,0px))] group-data-[side=left]:border-r-0">
      <FoldOnTablet />
      {/* SO! mark on a white tile (logo only on white, 30 px minimum — brand rule). The full logo is in the header. */}
      <SidebarHeader className="h-[60px] shrink-0 justify-center px-3.5 py-0 group-data-[collapsible=icon]:hidden">
        <Link href="/" className="w-fit rounded-[9px] focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-none">
          <BrandLogo variant="mark" height={30} className="rounded-[9px]" priority />
        </Link>
      </SidebarHeader>

      <SidebarContent className="gap-3.5 px-2.5 pt-1.5 pb-3.5 group-data-[collapsible=icon]:pt-4">{nav}</SidebarContent>

      <SidebarFooter className="border-t border-white/12 p-2.5">{footer}</SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
