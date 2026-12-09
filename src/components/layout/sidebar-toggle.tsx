"use client";

import { Menu, PanelLeft } from "lucide-react";
import { useSidebar } from "@/components/ui/sidebar";
import { t } from "@/lib/i18n";

/** Header button that folds the sidebar (desktop, tablet) or opens the menu drawer (mobile). */
export function SidebarToggle() {
  const { isMobile, toggleSidebar } = useSidebar();
  const Icon = isMobile ? Menu : PanelLeft;
  return (
    <button
      type="button"
      onClick={toggleSidebar}
      aria-label={t("nav.toggleSidebar")}
      title={t("nav.toggleSidebar")}
      className="flex size-[34px] shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      <Icon aria-hidden="true" className="size-[18px] stroke-[1.8]" />
    </button>
  );
}
