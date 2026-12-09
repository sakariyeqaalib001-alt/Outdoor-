import { LogOut } from "lucide-react";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { t } from "@/lib/i18n";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { signOut } from "@/server/auth/actions";
import { getSessionInfo } from "@/server/auth/session";

/** First letters of the first two names, for the round avatar (display only). */
function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
}

/** Signed-in user and sign-out, at the bottom of the sidebar. Reads the session, so it renders inside <Suspense>. */
export async function UserCard() {
  const supabase = await createSupabaseServerClient();
  const info = supabase ? await getSessionInfo(supabase) : null;
  const name = info?.full_name ?? t("user.notSignedIn");
  const role = info?.employment_type ? t(`user.${info.employment_type}`) : "";

  return (
    <SidebarMenu className="gap-0.5">
      <SidebarMenuItem>
        <div className="flex items-center gap-2.5 rounded-lg p-1.5 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0">
          <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-full bg-white/16 text-xs font-semibold">
            {info?.full_name ? initials(info.full_name) : ""}
          </span>
          <span className="flex min-w-0 flex-col leading-tight group-data-[collapsible=icon]:hidden">
            <span className="truncate text-sm font-semibold">{name}</span>
            <span className="truncate text-xs text-white/75">{role}</span>
          </span>
        </div>
      </SidebarMenuItem>
      <SidebarMenuItem className="group-data-[collapsible=icon]:flex group-data-[collapsible=icon]:justify-center">
        <form action={signOut} className="w-full group-data-[collapsible=icon]:w-auto">
          <SidebarMenuButton
            type="submit"
            tooltip={t("user.signOut")}
            className="h-[34px] gap-2.5 rounded-lg px-2.5 text-sm text-white/85 hover:bg-white/10 hover:text-white [&_svg]:size-[17px] [&_svg]:stroke-[1.8]"
          >
            <LogOut aria-hidden="true" />
            <span>{t("user.signOut")}</span>
          </SidebarMenuButton>
        </form>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
