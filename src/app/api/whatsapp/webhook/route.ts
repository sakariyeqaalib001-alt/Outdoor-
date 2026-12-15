import { timingSafeEqual } from "node:crypto";
import { isTrainingSite } from "@/lib/environment";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { readWebhook, validSignature } from "@/lib/whatsapp-send";

/**
 * Meta's WhatsApp webhook (W5–W6, D-60, T-67, T-68): message statuses (sent, delivered, read, failed), customer messages
 * for the Inbox, and STOP / JOOJI replies.
 * GET answers Meta's one-time check with WHATSAPP_VERIFY_TOKEN; every POST must carry Meta's signature made with
 * WHATSAPP_APP_SECRET. Uses the secret key to call ONLY whatsapp_status_update, whatsapp_stop_received and
 * whatsapp_inbound_message (W6, T-68: customer messages kept for the Inbox). Logs counts only — never numbers or message text. The training site has no webhook.
 */
const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export async function GET(request: Request) {
  const token = process.env.WHATSAPP_VERIFY_TOKEN?.trim() ?? "";
  const url = new URL(request.url);
  const challenge = url.searchParams.get("hub.challenge") ?? "";
  if (isTrainingSite() || token.length < 16 || url.searchParams.get("hub.mode") !== "subscribe"
      || !same(url.searchParams.get("hub.verify_token") ?? "", token) || !/^[\w-]{1,200}$/.test(challenge)) {
    return new Response("forbidden", { status: 403 });
  }
  return new Response(challenge, { status: 200, headers: { "content-type": "text/plain" } });
}

export async function POST(request: Request) {
  if (isTrainingSite()) return new Response("not found", { status: 404 });
  const raw = await request.text();
  if (raw.length > 1_000_000 || !validSignature(raw, request.headers.get("x-hub-signature-256"), process.env.WHATSAPP_APP_SECRET?.trim())) {
    return new Response("forbidden", { status: 403 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response("bad request", { status: 400 });
  }
  const admin = createSupabaseAdminClient();
  if (!admin) return new Response("not configured", { status: 503 });
  const content = readWebhook(body);
  for (const s of content.statuses) {
    const { error } = await admin.rpc("whatsapp_status_update", { p_message_id: s.id, p_status: s.status, p_at: s.at, p_code: s.code });
    if (error) console.error(`[whatsapp] status not saved: ${error.message}`);
  }
  for (const phone of content.stops) {
    const { error } = await admin.rpc("whatsapp_stop_received", { p_phone: phone });
    if (error) console.error(`[whatsapp] STOP not saved: ${error.message}`);
  }
  for (const m of content.inbound) {
    const { error } = await admin.rpc("whatsapp_inbound_message", { p: m });
    if (error) console.error(`[whatsapp] message not saved: ${error.message}`);
  }
  return new Response("ok", { status: 200 });
}
