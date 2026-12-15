import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Inbox } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { Empty, formatCount } from "@/components/dashboard/parts";
import { InfoStrip } from "@/components/info-strip";
import { PageShell } from "@/components/layout/page-shell";
import { ListSkeleton } from "@/components/page-skeleton";
import { StatusBadge } from "@/components/status-badge";
import { formatBusinessDateTime } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { displayPhone } from "@/lib/leads";
import { cn } from "@/lib/utils";
import { CONVERSATION_STATUSES, INBOX_TABS, type ConversationStatus, type InboxTab } from "@/lib/whatsapp-inbox";
import { can, getAccess } from "@/server/auth/access";
import { getConversation, inboxPeople, listInbox } from "@/server/whatsapp/inbox";
import { metaReady } from "@/server/whatsapp/meta";
import { AutoRefresh } from "./auto-refresh";
import { ContextPanel } from "./context-panel";
import { ConversationView, STATUS_BADGE } from "./conversation-view";
import { InboxFilters } from "./inbox-filters";

export const metadata: Metadata = { title: t("whatsapp.inbox.title") };

type Search = Promise<Record<string, string | string[] | undefined>>;
const pick = <T extends string>(v: unknown, list: readonly T[]) => (typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : null);

/**
 * WHATSAPP → Inbox (W6, D-60, T-68): the conversation list (Mine · New · All), one conversation with its reply box,
 * and what our records say about the number. Checks for new messages every 20 seconds.
 */
async function Content({ searchParams }: { searchParams: Search }) {
  const access = await getAccess();
  if (!can(access, "whatsapp.inbox")) return <AccessDenied />;
  const manager = can(access, "whatsapp.inbox_assign");
  const params = await searchParams;
  let tab = pick(params.tab, INBOX_TABS) ?? (manager ? "new" : "mine");
  if (tab === "all" && !manager) tab = "mine";
  const status = pick(params.status, CONVERSATION_STATUSES) as ConversationStatus | null;
  const q = typeof params.q === "string" ? params.q.trim().slice(0, 60) : "";
  const selected = typeof params.c === "string" && /^[0-9a-f-]{36}$/.test(params.c) ? params.c : null;
  const [list, conversation, people] = await Promise.all([
    listInbox(tab as InboxTab, status, q),
    selected ? getConversation(selected) : Promise.resolve(null),
    manager ? inboxPeople() : Promise.resolve([]),
  ]);
  const keep = (extra: Record<string, string>) => {
    const p = new URLSearchParams({ tab, ...(status ? { status } : {}), ...(q ? { q } : {}), ...extra });
    return `/whatsapp/inbox?${p.toString()}`;
  };
  const tabs = INBOX_TABS.filter((x) => x !== "all" || manager);

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <AutoRefresh />
      <p className={cn("max-w-3xl text-[13.5px] text-muted-foreground", selected && "hidden md:block")}>{t("whatsapp.inbox.intro")}</p>
      <div className={cn("grid items-start gap-4 md:grid-cols-[300px_minmax(0,1fr)] xl:grid-cols-[300px_minmax(0,1fr)_280px]")}>
        <div className={cn("flex min-w-0 flex-col gap-3", selected && "hidden md:flex")}>
          <nav aria-label={t("whatsapp.inbox.title")} className="flex gap-1 border-b border-border">
            {tabs.map((x) => (
              <Link key={x} href={`/whatsapp/inbox?tab=${x}`} aria-current={x === tab ? "page" : undefined}
                className={cn("-mb-px border-b-2 px-3 pt-1.5 pb-2 text-sm font-semibold whitespace-nowrap",
                  x === tab ? "border-brand-highlight text-brand-link" : "border-transparent text-muted-foreground hover:text-foreground")}>
                {t(`whatsapp.inbox.tabs.${x}`)}
                {x === "new" && list.counts.new > 0 ? <span className="ml-1.5 rounded-full bg-primary px-1.5 text-[11px] text-white tabular-nums">{formatCount(list.counts.new)}</span> : null}
                {x === "mine" && list.counts.mine_unread > 0 ? <span className="ml-1.5 rounded-full bg-primary px-1.5 text-[11px] text-white tabular-nums">{formatCount(list.counts.mine_unread)}</span> : null}
              </Link>
            ))}
          </nav>
          <InboxFilters tab={tab} status={status ?? ""} q={q} />
          {list.rows.length === 0 ? (
            <div className="rounded-[12px] border border-border bg-card p-4"><Empty text={t(status || q ? "whatsapp.inbox.noMatch" : `whatsapp.inbox.empty.${tab as InboxTab}`)} /></div>
          ) : (
            <ul className="flex flex-col overflow-hidden rounded-[12px] border border-border bg-card">
              {list.rows.map((r) => (
                <li key={r.id} className="border-b border-border/60 last:border-b-0">
                  <Link href={keep({ c: r.id })} aria-current={r.id === selected ? "page" : undefined}
                    className={cn("flex flex-col gap-0.5 px-3 py-2.5 transition-colors hover:bg-muted/60", r.id === selected && "bg-brand-highlight/6")}>
                    <span className="flex items-center justify-between gap-2">
                      <span className={cn("truncate text-[13.5px]", r.unread > 0 ? "font-semibold" : "font-medium")}>{r.name ?? displayPhone(r.phone)}</span>
                      <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{formatBusinessDateTime(new Date(r.last_message_at))}</span>
                    </span>
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs text-muted-foreground">{r.preview ?? "—"}</span>
                      {r.unread > 0 ? <span className="shrink-0 rounded-full bg-primary px-1.5 text-[11px] font-semibold text-white tabular-nums"
                        aria-label={t("whatsapp.inbox.unread", { n: r.unread })}>{r.unread}</span> : null}
                    </span>
                    <span className="flex items-center gap-2 text-[11px] text-muted-foreground">
                      <StatusBadge status={STATUS_BADGE[r.status]} label={t(`whatsapp.inbox.statuses.${r.status}`)} />
                      {r.assigned_name ? <span className="truncate">{r.assigned_name}</span> : null}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className={cn("min-w-0", !selected && "hidden md:block")}>
          {selected ? (
            <>
              <Link href={keep({})} className="mb-3 inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-brand-link underline-offset-4 hover:underline md:hidden">
                <ArrowLeft className="size-4 stroke-2" aria-hidden="true" />{t("whatsapp.inbox.back")}
              </Link>
              {conversation ? (
                <ConversationView key={conversation.conversation.id} data={conversation} canAssign={manager} people={people} ready={metaReady()} />
              ) : (
                <InfoStrip tone="warning">{t("whatsapp.inbox.notVisible")}</InfoStrip>
              )}
            </>
          ) : (
            <InfoStrip icon={Inbox}>{t("whatsapp.inbox.pick")}</InfoStrip>
          )}
        </div>

        {conversation ? (
          <div className="md:col-span-2 xl:col-span-1">
            <ContextPanel context={conversation.context} />
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default function InboxPage({ searchParams }: { searchParams: Search }) {
  return (
    <PageShell title={t("whatsapp.inbox.title")} fallback={<ListSkeleton tiles={0} />}>
      <Content searchParams={searchParams} />
    </PageShell>
  );
}
