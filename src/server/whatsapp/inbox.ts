import "server-only";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { ConversationStatus, InboxTab } from "@/lib/whatsapp-inbox";

/**
 * WhatsApp Inbox reads (W6, D-60, T-68) through database functions that check whatsapp.inbox / whatsapp.inbox_assign:
 * the team sees New conversations and their own; managers see all.
 */
async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured");
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export type InboxRow = {
  id: string; phone: string; name: string | null; status: ConversationStatus; assigned_to: string | null; assigned_name: string | null;
  last_message_at: string; last_inbound_at: string | null; preview: string | null; unread: number;
};
export type InboxList = { counts: { new: number; mine: number; mine_unread: number }; rows: InboxRow[] };

export const listInbox = (tab: InboxTab, status: ConversationStatus | null, q: string) =>
  rpc<InboxList>("whatsapp_inbox_list", { p_tab: tab, p_status: status, p_q: q });

export type InboxMessage = {
  id: string; direction: "in" | "out"; kind: string; body: string | null; has_media: boolean; media_name: string | null;
  status: string | null; error_category: string | null; at: string; by: string | null;
};
export type CampaignMessage = {
  campaign: string; campaign_id: string; at: string; status: string; header: string | null; body: string; footer: string | null; vars: Record<string, string>;
};
export type InboxEvent = { id: string; action: string; details: Record<string, unknown>; note: string | null; at: string; actor: string | null; to: string | null };
export type ContactContext = {
  customer: { id: string; name: string } | null;
  sale: { id: string; status: string; product: string; branch: string; city: string; customer_type: string; approved_at: string | null;
    months_paid: number; paid_until: string | null; follow_up: string | null } | null;
  leads: { id: string; lead_no: string; name: string; status: string; outcome: string }[];
  vouchers: { id: string; code: string; campaign: string; status: string }[];
  campaigns: { id: string; name: string; status: string; sent_at: string }[];
  opted_out: boolean;
};
export type Conversation = {
  conversation: {
    id: string; phone: string; profile_name: string | null; status: ConversationStatus; assigned_to: string | null; assigned_name: string | null;
    name: string | null; last_inbound_at: string | null; window_ends_at: string | null; can_reply: boolean; mine: boolean; unread_count: number;
  };
  messages: InboxMessage[];
  campaign_messages: CampaignMessage[];
  events: InboxEvent[];
  context: ContactContext;
};

export const getConversation = (id: string) => rpc<Conversation | null>("whatsapp_inbox_get", { p_id: id });
export const inboxPeople = () => rpc<{ id: string; name: string }[]>("whatsapp_inbox_people");
