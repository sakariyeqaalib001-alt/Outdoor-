/**
 * WhatsApp Inbox (W6, D-60, T-68): conversation statuses, message kinds and Meta's 24-hour window. The database
 * (public.whatsapp_inbox_*) checks every rule again.
 */
export const INBOX_TABS = ["mine", "new", "all"] as const;
export type InboxTab = (typeof INBOX_TABS)[number];
export const CONVERSATION_STATUSES = ["new", "open", "waiting", "resolved"] as const;
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];
export const MEDIA_KINDS = ["image", "audio", "video", "document", "sticker"] as const;

/** Hours left to reply freely (Meta allows free text for 24 hours after the customer's last message); 0 when closed. */
export function hoursLeft(windowEndsAt: string | null, now = Date.now()): number {
  if (!windowEndsAt) return 0;
  const ms = new Date(windowEndsAt).getTime() - now;
  return ms > 0 ? Math.max(1, Math.ceil(ms / 3_600_000)) : 0;
}
