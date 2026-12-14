import "server-only";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { SendTemplate } from "@/lib/whatsapp-send";
import { metaReady, sendTemplate } from "./meta";

/**
 * The WhatsApp campaign sender (W5, D-60, T-67). Runs on the server with the secret key and calls ONLY
 * whatsapp_send_claim and whatsapp_send_result: the database decides who may be messaged now (Live, 08:00–20:00 East
 * Africa Time, the campaign's time, Meta's approval, the daily limit, each person checked again) and claims them first,
 * so a message is never sent twice. Logs counts only — never numbers, names or message text.
 */
const BATCH = 20;
const KEY = Symbol.for("sogasho.whatsappSenderRunning");

type Item = { id: string; phone: string; vars: Record<string, string>; template: SendTemplate };
export type SenderRun = { configured: boolean; state: string; sent: number; failed: number };

export async function runSender(limit = BATCH): Promise<SenderRun> {
  if (!metaReady()) return { configured: false, state: "not_configured", sent: 0, failed: 0 };
  const admin = createSupabaseAdminClient();
  if (!admin) return { configured: false, state: "not_configured", sent: 0, failed: 0 };
  const g = globalThis as unknown as Record<symbol, boolean | undefined>;
  if (g[KEY]) return { configured: true, state: "busy", sent: 0, failed: 0 };
  g[KEY] = true;
  try {
    const { data, error } = await admin.rpc("whatsapp_send_claim", { p_limit: Math.min(Math.max(limit, 1), 50) });
    if (error) {
      console.error(`[whatsapp] claim failed: ${error.message}`);
      return { configured: true, state: "error", sent: 0, failed: 0 };
    }
    const claim = data as { state: { state: string }; items: Item[] };
    let sent = 0;
    let failed = 0;
    for (const item of claim.items) {
      const r = await sendTemplate(item.phone, item.template, item.vars ?? {});
      const { error: saveError } = await admin.rpc("whatsapp_send_result", {
        p_id: item.id, p_ok: r.ok && Boolean(r.data?.messageId), p_message_id: r.data?.messageId ?? null, p_http: r.httpStatus,
        p_category: r.category, p_code: r.errorCode,
      });
      if (saveError) console.error(`[whatsapp] result not saved: ${saveError.message}`);
      if (r.ok) sent += 1;
      else failed += 1;
    }
    if (claim.items.length) console.log(`[whatsapp] sender: ${sent} sent, ${failed} not sent`);
    return { configured: true, state: claim.state.state, sent, failed };
  } finally {
    g[KEY] = false;
  }
}
