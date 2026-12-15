"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { t, type MessageKey } from "@/lib/i18n";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { whatsappErrorKey } from "@/lib/whatsapp";
import { markRead, metaReady, sendText } from "./meta";

/**
 * WhatsApp Inbox actions (W6, D-60, T-68). Each runs AS the signed-in user through database functions that check the
 * permission and the rules (the team takes New ones; only the person handling a conversation replies, within 24 hours;
 * managers assign and take over). Replies go to Meta from the server; nothing personal is logged.
 */
const uuid = z.string().uuid();
export type InboxResult = { ok?: true; error?: string; message?: string };
const fail = (message: string | undefined): InboxResult => ({ error: t(whatsappErrorKey(message) as MessageKey) });

async function rpc(fn: string, args: Record<string, unknown>): Promise<{ data?: unknown; error?: string }> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: t("auth.notConfigured") };
  const { data, error } = await supabase.rpc(fn, args);
  if (error) return fail(error.message);
  return { data };
}

async function act(id: string, fn: string, args: Record<string, unknown>, message?: MessageKey): Promise<InboxResult> {
  if (!uuid.safeParse(id).success) return { error: t("whatsapp.errors.notFound") };
  const r = await rpc(fn, { p_id: id, ...args });
  if (r.error) return { error: r.error };
  revalidatePath("/whatsapp/inbox");
  return { ok: true, message: message ? t(message) : undefined };
}

export async function takeConversation(id: string): Promise<InboxResult> {
  return act(id, "whatsapp_inbox_take", {}, "whatsapp.inbox.done.taken");
}

export async function assignConversation(id: string, user: string | null): Promise<InboxResult> {
  if (user !== null && !uuid.safeParse(user).success) return { error: t("whatsapp.inbox.errors.person") };
  return act(id, "whatsapp_inbox_assign", { p_user: user }, user ? "whatsapp.inbox.done.assigned" : "whatsapp.inbox.done.unassigned");
}

export async function setConversationStatus(id: string, status: string): Promise<InboxResult> {
  if (!["open", "waiting", "resolved"].includes(status)) return { error: t("whatsapp.inbox.errors.status") };
  return act(id, "whatsapp_inbox_status", { p_status: status });
}

export async function addConversationNote(id: string, note: string): Promise<InboxResult> {
  return act(id, "whatsapp_inbox_note", { p_note: String(note ?? "").slice(0, 2000) }, "whatsapp.inbox.done.noted");
}

export async function optOutConversation(id: string): Promise<InboxResult> {
  return act(id, "whatsapp_inbox_opt_out", {}, "whatsapp.inbox.done.optedOut");
}

/** Reply (text only): the database checks it may be sent, then it goes to Meta, then Meta's answer is recorded. */
export async function sendReply(id: string, text: string): Promise<InboxResult> {
  if (!uuid.safeParse(id).success) return { error: t("whatsapp.errors.notFound") };
  if (!metaReady()) return { error: t("whatsapp.campaigns.errors.notConnected") };
  const prep = await rpc("whatsapp_inbox_reply_prepare", { p_id: id, p_text: String(text ?? "").slice(0, 4096) });
  if (prep.error) return { error: prep.error };
  const { id: messageId, phone } = prep.data as { id: string; phone: string };
  const r = await sendText(phone, String(text).trim());
  const saved = await rpc("whatsapp_inbox_reply_result", {
    p_message: messageId, p_ok: r.ok && Boolean(r.data?.messageId), p_meta_id: r.data?.messageId ?? null, p_http: r.httpStatus,
    p_category: r.category, p_code: r.errorCode,
  });
  revalidatePath("/whatsapp/inbox");
  if (saved.error) return { error: saved.error };
  if (!r.ok) return { error: t(`whatsapp.categories.${r.category ?? "unknown"}` as MessageKey) };
  return { ok: true };
}

/** Opened by the person handling it: unread cleared; the customer's messages marked read at Meta (answer 5). */
export async function markConversationSeen(id: string): Promise<void> {
  if (!uuid.safeParse(id).success) return;
  const r = await rpc("whatsapp_inbox_seen", { p_id: id });
  const metaId = typeof r.data === "string" ? r.data : null;
  if (metaId && metaReady()) after(() => markRead(metaId).then(() => undefined, () => undefined));
}
