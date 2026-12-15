"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCheck, Clock, FileText, Hand, Image as ImageIcon, MessageCircleOff, Mic, NotebookPen, RotateCcw, Send, UserPlus } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import type { StatusKey } from "@/lib/brand";
import { formatBusinessDateTime } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { displayPhone } from "@/lib/leads";
import { cn } from "@/lib/utils";
import { hoursLeft, MEDIA_KINDS, type ConversationStatus } from "@/lib/whatsapp-inbox";
import { fillVariables } from "@/lib/whatsapp-templates";
import {
  addConversationNote, assignConversation, markConversationSeen, optOutConversation, sendReply, setConversationStatus, takeConversation, type InboxResult,
} from "@/server/whatsapp/inbox-actions";
import type { Conversation, InboxEvent, InboxMessage } from "@/server/whatsapp/inbox";

export const STATUS_BADGE: Record<ConversationStatus, StatusKey> = { new: "pending", open: "active", waiting: "onHold", resolved: "approved" };
const TEXTAREA =
  "min-h-20 w-full resize-y rounded-lg border border-input bg-white px-3 py-2 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20 md:text-sm";
const when = (v: string | null) => (v ? formatBusinessDateTime(new Date(v)) : "—");

type Item =
  | { type: "message"; at: string; m: InboxMessage }
  | { type: "campaign"; at: string; name: string; text: string; status: string }
  | { type: "event"; at: string; e: InboxEvent };

function eventLine(e: InboxEvent): string {
  const who = e.actor ?? t("whatsapp.inbox.events.system");
  switch (e.action) {
    case "taken": return t("whatsapp.inbox.events.taken", { who });
    case "assigned": return t("whatsapp.inbox.events.assigned", { who, to: e.to ?? "—" });
    case "unassigned": return t("whatsapp.inbox.events.unassigned", { who });
    case "status": return t("whatsapp.inbox.events.status", { who, status: t(`whatsapp.inbox.statuses.${String(e.details.to) as ConversationStatus}`) });
    case "reopened": return t("whatsapp.inbox.events.reopened");
    case "opt_out": return t("whatsapp.inbox.events.optOut", { who });
    default: return e.action;
  }
}

function MediaLine({ m }: { m: InboxMessage }) {
  const Icon = m.kind === "image" || m.kind === "sticker" || m.kind === "video" ? ImageIcon : m.kind === "audio" ? Mic : FileText;
  return (
    <a href={`/api/whatsapp/media/${m.id}`} target="_blank" rel="noopener noreferrer"
      className="mb-1 flex items-center gap-2 rounded-md bg-muted px-2 py-1.5 text-[13px] font-semibold text-brand-link underline-offset-4 hover:underline">
      <Icon className="size-4 shrink-0" aria-hidden="true" />
      {m.media_name ?? t(`whatsapp.inbox.kinds.${m.kind}` as MessageKey)}
      <span className="font-normal text-muted-foreground">· {t("whatsapp.inbox.openMedia")}</span>
    </a>
  );
}

function Bubble({ m }: { m: InboxMessage }) {
  const out = m.direction === "out";
  const media = (MEDIA_KINDS as readonly string[]).includes(m.kind) && m.has_media;
  return (
    <div className={cn("flex", out ? "justify-end" : "justify-start")}>
      <div className={cn("max-w-[85%] rounded-[10px] px-3 py-2 text-[13.5px] leading-relaxed shadow-[0_1px_1px_rgb(41_48_51/0.08)]",
        out ? "rounded-tr-sm bg-primary/10" : "rounded-tl-sm border border-border bg-white")}>
        {media ? <MediaLine m={m} /> : null}
        {m.body ? <p className="break-words whitespace-pre-line">{m.body}</p>
          : !media ? <p className="text-muted-foreground italic">{t(`whatsapp.inbox.kinds.${m.kind}` as MessageKey)}</p> : null}
        <p className="mt-1 flex items-center justify-end gap-1 text-[11px] text-muted-foreground tabular-nums">
          {out && m.by ? `${m.by} · ` : ""}{when(m.at)}
          {out && m.status ? (
            <span className={cn("ml-1 font-semibold", m.status === "failed" && "text-destructive", m.status === "read" && "text-brand-link")}>
              {m.status === "read" ? <CheckCheck className="inline size-3.5" aria-hidden="true" /> : null} {t(`whatsapp.inbox.replyStatus.${m.status}` as MessageKey)}
            </span>
          ) : null}
        </p>
      </div>
    </div>
  );
}

/** One conversation (W6): who handles it, its buttons, the thread with notes and history, and the reply box. */
export function ConversationView({ data, canAssign, people, ready }: {
  data: Conversation; canAssign: boolean; people: { id: string; name: string }[]; ready: boolean;
}) {
  const router = useRouter();
  const c = data.conversation;
  const [reply, setReply] = useState("");
  const [note, setNote] = useState("");
  const [showNote, setShowNote] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [assignTo, setAssignTo] = useState(c.assigned_to ?? "");
  const [result, setResult] = useState<InboxResult>();
  const [pending, start] = useTransition();
  const left = hoursLeft(c.window_ends_at);

  // Opened by the person handling it: unread cleared, the customer sees blue ticks.
  useEffect(() => {
    if (c.mine && c.unread_count > 0) void markConversationSeen(c.id);
  }, [c.id, c.mine, c.unread_count]);

  const run = (fn: () => Promise<InboxResult>, after?: () => void) =>
    start(async () => {
      const r = await fn();
      setResult(r);
      if (r.ok) after?.();
      router.refresh();
    });

  const items: Item[] = [
    ...data.messages.map((m) => ({ type: "message" as const, at: m.at, m })),
    ...data.campaign_messages.map((cm) => ({
      type: "campaign" as const, at: cm.at, name: cm.campaign, status: cm.status,
      text: [cm.header, fillVariables(cm.body, cm.vars ?? {}), cm.footer].filter(Boolean).join("\n"),
    })),
    ...data.events.map((e) => ({ type: "event" as const, at: e.at, e })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  const takeable = !c.mine && (c.assigned_to === null || canAssign);
  return (
    <section className="flex min-h-[70vh] flex-col rounded-[12px] border border-border bg-card" aria-label={t("whatsapp.inbox.conversation")}>
      <header className="flex flex-col gap-3 border-b border-border p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-lg leading-tight font-semibold break-words normal-case">{c.name ?? displayPhone(c.phone)}</h2>
            <p className="text-[13px] text-muted-foreground tabular-nums">
              {displayPhone(c.phone)}{c.profile_name && c.profile_name !== c.name ? ` · ${t("whatsapp.inbox.waName", { name: c.profile_name })}` : ""}
            </p>
          </div>
          <StatusBadge status={STATUS_BADGE[c.status]} label={t(`whatsapp.inbox.statuses.${c.status}`)} />
        </div>
        <p className="text-[13px]">
          {c.assigned_to ? t(c.mine ? "whatsapp.inbox.handledByYou" : "whatsapp.inbox.handledBy", { name: c.assigned_name ?? "—" }) : t("whatsapp.inbox.nobody")}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {takeable ? (
            <Button type="button" disabled={pending} className="h-11 md:h-9" onClick={() => run(() => takeConversation(c.id))}>
              <Hand aria-hidden="true" />{t(c.assigned_to ? "whatsapp.inbox.takeOver" : "whatsapp.inbox.take")}
            </Button>
          ) : null}
          {(c.mine || (canAssign && c.assigned_to)) && c.status !== "waiting" ? (
            <Button type="button" variant="outline" disabled={pending} className="h-11 md:h-9" onClick={() => run(() => setConversationStatus(c.id, "waiting"))}>
              <Clock aria-hidden="true" />{t("whatsapp.inbox.waiting")}
            </Button>
          ) : null}
          {(c.mine || (canAssign && c.assigned_to)) && c.status !== "resolved" ? (
            <Button type="button" variant="outline" disabled={pending} className="h-11 md:h-9" onClick={() => run(() => setConversationStatus(c.id, "resolved"))}>
              <CheckCheck aria-hidden="true" />{t("whatsapp.inbox.resolve")}
            </Button>
          ) : null}
          {(c.mine || (canAssign && c.assigned_to)) && c.status !== "open" ? (
            <Button type="button" variant="outline" disabled={pending} className="h-11 md:h-9" onClick={() => run(() => setConversationStatus(c.id, "open"))}>
              <RotateCcw aria-hidden="true" />{t("whatsapp.inbox.reopen")}
            </Button>
          ) : null}
          <Button type="button" variant="outline" disabled={pending} className="h-11 md:h-9" onClick={() => setShowNote((s) => !s)}>
            <NotebookPen aria-hidden="true" />{t("whatsapp.inbox.addNote")}
          </Button>
          {!data.context.opted_out ? (
            <Button type="button" variant="outline" disabled={pending} className="h-11 text-destructive md:h-9" onClick={() => { setResult(undefined); setConfirmStop(true); }}>
              <MessageCircleOff aria-hidden="true" />{t("whatsapp.inbox.optOut")}
            </Button>
          ) : null}
        </div>
        {canAssign ? (
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-48 flex-1 space-y-1.5 sm:max-w-xs">
              <Label htmlFor="ib-assign">{t("whatsapp.inbox.assignTo")}</Label>
              <NativeSelect id="ib-assign" value={assignTo} onChange={(e) => setAssignTo(e.target.value)}>
                <option value="">{t("whatsapp.inbox.nobodyOption")}</option>
                {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </NativeSelect>
            </div>
            <Button type="button" variant="outline" disabled={pending || assignTo === (c.assigned_to ?? "")} className="h-11 md:h-9"
              onClick={() => run(() => assignConversation(c.id, assignTo || null))}>
              <UserPlus aria-hidden="true" />{t("whatsapp.inbox.assign")}
            </Button>
          </div>
        ) : null}
        {showNote ? (
          <div className="grid gap-2 rounded-[10px] border border-dashed border-border bg-muted/50 p-3">
            <Label htmlFor="ib-note">{t("whatsapp.inbox.noteLabel")}</Label>
            <textarea id="ib-note" rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} className={TEXTAREA} />
            <div>
              <Button type="button" disabled={pending || !note.trim()} className="h-11 md:h-9"
                onClick={() => run(() => addConversationNote(c.id, note), () => { setNote(""); setShowNote(false); })}>
                {t("whatsapp.inbox.saveNote")}
              </Button>
            </div>
          </div>
        ) : null}
        <FormMessage error={confirmStop ? undefined : result?.error} notice={result?.ok ? result.message : undefined} />
      </header>

      <ol className="flex flex-1 flex-col gap-2.5 overflow-y-auto bg-muted/40 p-4" aria-label={t("whatsapp.inbox.thread")}>
        {items.length === 0 ? <li className="text-center text-[13px] text-muted-foreground">{t("whatsapp.inbox.noMessages")}</li> : null}
        {items.map((item, i) => (
          <li key={`${item.type}-${i}`}>
            {item.type === "message" ? <Bubble m={item.m} /> : item.type === "campaign" ? (
              <div className="flex justify-end">
                <div className="max-w-[85%] rounded-[10px] rounded-tr-sm border border-brand-highlight/40 bg-white px-3 py-2 text-[13.5px] leading-relaxed">
                  <p className="mb-1 text-[11px] font-semibold text-brand-link">{t("whatsapp.inbox.campaignLabel", { name: item.name })}</p>
                  <p className="break-words whitespace-pre-line">{item.text}</p>
                  <p className="mt-1 text-right text-[11px] text-muted-foreground tabular-nums">
                    {when(item.at)} · {t(`whatsapp.campaigns.people.statuses.${item.status === "left_out" ? "pending" : item.status}` as MessageKey)}
                  </p>
                </div>
              </div>
            ) : item.e.action === "note" ? (
              <div className="mx-auto max-w-[90%] rounded-[10px] border border-dashed border-border bg-card px-3 py-2 text-[13px]">
                <p className="text-[11px] font-semibold text-muted-foreground">{t("whatsapp.inbox.noteBy", { who: item.e.actor ?? "—", when: when(item.at) })}</p>
                <p className="break-words whitespace-pre-line">{item.e.note}</p>
              </div>
            ) : (
              <p className="text-center text-[12px] text-muted-foreground">{`${eventLine(item.e)} · ${when(item.at)}`}</p>
            )}
          </li>
        ))}
      </ol>

      <footer className="border-t border-border p-4">
        {!c.mine ? (
          <p className="text-[13px] text-muted-foreground">{t(c.assigned_to ? "whatsapp.inbox.replyNotYours" : "whatsapp.inbox.replyTakeFirst")}</p>
        ) : !c.can_reply ? (
          <p className="text-[13px] text-muted-foreground">{t("whatsapp.inbox.windowClosed")}</p>
        ) : (
          <div className="grid gap-2">
            <Label htmlFor="ib-reply">{t("whatsapp.inbox.replyLabel")}</Label>
            <textarea id="ib-reply" rows={3} maxLength={4096} value={reply} onChange={(e) => setReply(e.target.value)} className={TEXTAREA} />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                {t(left === 1 ? "whatsapp.inbox.windowOne" : "whatsapp.inbox.window", { n: left, when: when(c.window_ends_at) })}
                {!ready ? ` ${t("whatsapp.inbox.notConnected")}` : ""}
              </p>
              <Button type="button" disabled={pending || !reply.trim() || !ready} className="h-11 md:h-9"
                onClick={() => run(() => sendReply(c.id, reply), () => setReply(""))}>
                <Send aria-hidden="true" />{pending ? t("whatsapp.working") : t("whatsapp.inbox.send")}
              </Button>
            </div>
          </div>
        )}
      </footer>

      {confirmStop ? (
        <Dialog open onOpenChange={(o) => !o && !pending && setConfirmStop(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="normal-case">{t("whatsapp.inbox.optOutTitle")}</DialogTitle>
              <DialogDescription>{t("whatsapp.inbox.optOutBody")}</DialogDescription>
            </DialogHeader>
            <div className="rounded-[10px] border border-border bg-muted/50 p-3 text-[13px]">
              <div className="flex justify-between gap-3 py-0.5"><span className="text-muted-foreground">{t("whatsapp.inbox.customer")}</span><span className="font-semibold">{c.name ?? "—"}</span></div>
              <div className="flex justify-between gap-3 py-0.5"><span className="text-muted-foreground">{t("whatsapp.inbox.phone")}</span><span className="font-semibold tabular-nums">{displayPhone(c.phone)}</span></div>
            </div>
            <FormMessage error={result?.error} />
            <DialogFooter>
              <Button type="button" variant="outline" disabled={pending} onClick={() => setConfirmStop(false)}>{t("whatsapp.cancel")}</Button>
              <Button type="button" variant="destructive" disabled={pending} onClick={() => run(() => optOutConversation(c.id), () => setConfirmStop(false))}>
                {pending ? t("whatsapp.working") : t("whatsapp.inbox.optOutConfirm")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </section>
  );
}
