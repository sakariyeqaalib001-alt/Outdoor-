import Link from "next/link";
import { after } from "next/server";
import { Bell } from "lucide-react";
import { palette } from "@/lib/brand";
import { t } from "@/lib/i18n";
import { unreadCount } from "@/server/approvals/queries";
import { deliverPendingEmails } from "@/server/email/deliver";
import { makeLeadReminders } from "@/server/leads/queries";
import { runDailyRetention } from "@/server/retention/queries";

/** Bell with the unread count, in the top bar (SDD §18). Rendered inside a Suspense boundary. */
export async function NotificationBell() {
  let count = 0;
  try {
    // Lead Management L2: today's "follow-up due" messages are made when the agent opens the app (D-59).
    await makeLeadReminders();
    // Data retention (P20-2, D-28): the daily clean-up runs the first time anyone opens a page each day.
    await runDailyRetention();
    count = await unreadCount();
  } catch {
    return null;
  }
  // Waiting alert emails also go out whenever anyone opens a page (the in-app bell is the main alert, D-41).
  after(() => deliverPendingEmails().catch(() => undefined));
  const label = count > 0 ? `${t("notifications.bell")} — ${t("notifications.unread", { count })}` : t("notifications.bell");
  return (
    <Link
      href="/notifications"
      aria-label={label}
      className="relative inline-flex size-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      <Bell aria-hidden="true" className="size-[19px] stroke-[1.8]" />
      {count > 0 ? (
        // Orange-700 (not orange-500) so the white number passes WCAG AA at this small size.
        <span
          className="absolute top-[3px] right-0.5 flex h-[17px] min-w-[17px] items-center justify-center rounded-full border-2 border-white px-1 text-[10.5px] leading-none font-bold text-white tabular-nums"
          style={{ backgroundColor: palette.orange700 }}
        >
          {count > 99 ? "99+" : count}
        </span>
      ) : null}
    </Link>
  );
}
