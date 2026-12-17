"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown } from "lucide-react";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { isAvailable, visibleNavigation } from "@/lib/navigation";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const ITEM =
  "h-[34px] gap-2.5 rounded-lg px-2.5 text-sm [&_svg]:size-[17px] [&_svg]:stroke-[1.8] group-data-[collapsible=icon]:rounded-lg";

/**
 * Sidebar menu filtered by the signed-in user's permissions (SDD §7.3 layer 1).
 * Display only: pages and the database check permissions again. Groups fold open and shut (display only);
 * with the sidebar folded to icons every item shows, with a thin line between groups.
 */
export function SidebarNav({ permissions }: { permissions: string[] }) {
  const pathname = usePathname();
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const groups = visibleNavigation(permissions);
  // The most specific menu entry wins (e.g. /vouchers/mine lights My Vouchers, not Vouchers).
  const activeHref = groups
    .flatMap((g) => g.items.map((i) => i.href))
    .filter((h) => (h === "/" ? pathname === "/" : pathname === h || pathname.startsWith(`${h}/`)))
    .sort((x, y) => y.length - x.length)[0];
  return (
    <>
      {groups.map((group, gi) => {
        const open = !closed[group.label];
        const id = `nav-${group.label.replace(/\W/g, "-")}`;
        return (
          <SidebarGroup key={group.label} className="gap-0.5 p-0">
            <SidebarGroupLabel asChild className="h-auto justify-between px-2.5 pt-0.5 pb-1.5 text-[11px] font-semibold tracking-[0.06em] text-white/70 uppercase hover:text-white focus-visible:text-white focus-visible:ring-white/80 group-data-[collapsible=icon]:invisible">
              <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setClosed((c) => ({ ...c, [group.label]: open }))}>
                <span>{t(group.label)}</span>
                <ChevronDown aria-hidden="true" className={cn("!size-3 stroke-2 transition-transform duration-150", !open && "-rotate-90")} />
              </button>
            </SidebarGroupLabel>
            {gi > 0 ? <div aria-hidden="true" className="mx-2 mt-0.5 mb-2 hidden h-px bg-white/12 group-data-[collapsible=icon]:block" /> : null}
            <SidebarGroupContent id={id} className={cn(!open && "hidden group-data-[collapsible=icon]:block")}>
              <SidebarMenu className="gap-0.5">
                {group.items.map((item) => {
                  const available = isAvailable(item);
                  const active = available && item.href === activeHref;
                  const label = t(item.label);
                  const Icon = item.icon;
                  return (
                    <SidebarMenuItem key={item.key} className="group-data-[collapsible=icon]:flex group-data-[collapsible=icon]:justify-center">
                      {active ? <span aria-hidden="true" className="absolute top-2 bottom-2 -left-2.5 w-[3px] rounded-r-[3px] bg-brand-accent" /> : null}
                      {available ? (
                        <SidebarMenuButton
                          asChild
                          isActive={active}
                          tooltip={label}
                          className={cn(
                            ITEM,
                            "text-white/88 hover:bg-white/10 hover:text-white data-[active=true]:bg-sidebar-primary data-[active=true]:font-semibold data-[active=true]:text-white data-[active=true]:hover:bg-sidebar-primary"
                          )}
                        >
                          <Link href={item.href} aria-current={active ? "page" : undefined}>
                            <Icon />
                            <span>{label}</span>
                          </Link>
                        </SidebarMenuButton>
                      ) : (
                        <>
                          <SidebarMenuButton
                            disabled
                            aria-disabled="true"
                            tooltip={t("nav.comingInPhase", { phase: item.phase ?? "" })}
                            className={cn(ITEM, "text-white/55 disabled:opacity-100 aria-disabled:opacity-100")}
                          >
                            <Icon />
                            <span>{label}</span>
                          </SidebarMenuButton>
                          <SidebarMenuBadge className="top-[7px] rounded-[5px] bg-white/12 px-1.5 text-[10.5px] text-white/80">P{item.phase}</SidebarMenuBadge>
                        </>
                      )}
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        );
      })}
    </>
  );
}
