import type { Metadata } from "next";
import Link from "next/link";
import { Empty } from "@/components/dashboard/parts";
import { PageShell } from "@/components/layout/page-shell";
import { PanelsSkeleton } from "@/components/page-skeleton";
import { Panel } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { formatBusinessDateTime } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { notificationLink, notificationText } from "@/lib/notifications";
import { cn } from "@/lib/utils";
import { markAllRead } from "@/server/approvals/actions";
import { listNotifications } from "@/server/approvals/queries";

export const metadata: Metadata = { title: t("nav.notifications") };

/** The signed-in user's notifications, newest first; unread ones carry a green dot and bold text (redesign R5). */
async function Notifications() {
  const rows = await listNotifications();
  const unread = rows.filter((r) => !r.read_at).length;
  return (
    <Panel
      title={t("notifications.listTitle")}
      description={unread > 0 ? t("notifications.unread", { count: unread }) : t("notifications.allRead")}
      action={
        unread > 0 ? (
          <form action={markAllRead}>
            <Button type="submit" variant="outline" className="h-11 md:h-9">{t("notifications.markAll")}</Button>
          </form>
        ) : null
      }
    >
      {rows.length === 0 ? (
        <Empty text={t("notifications.none")} />
      ) : (
        <ul className="-mx-2 -my-1 flex flex-col divide-y divide-border/60">
          {rows.map((n) => (
            <li key={n.id}>
              <Link
                href={notificationLink(n.kind, n.entity_id)}
                className="flex items-start gap-3 rounded-lg px-2 py-3 transition-colors hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                <span aria-hidden="true" className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.read_at ? "bg-transparent" : "bg-brand-highlight")} />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5 md:flex-row md:items-baseline md:justify-between md:gap-6">
                  <span className={cn("text-[13.5px] text-foreground", !n.read_at && "font-semibold")}>
                    {n.read_at ? null : <span className="sr-only">{`${t("notifications.unreadLabel")}: `}</span>}
                    {notificationText(n.kind, n.data)}
                  </span>
                  <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums">{formatBusinessDateTime(new Date(n.created_at))}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export default function NotificationsPage() {
  return (
    <PageShell title={t("notifications.title")} fallback={<PanelsSkeleton count={1} intro={false} />}>
      <Notifications />
    </PageShell>
  );
}
