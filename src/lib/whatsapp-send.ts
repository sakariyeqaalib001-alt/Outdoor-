import { createHmac, timingSafeEqual } from "node:crypto";
import { metaNumber } from "@/lib/whatsapp";
import { variablesIn } from "@/lib/whatsapp-templates";

/**
 * WhatsApp W5 (D-60, T-67): the message Meta needs for one person, and reading Meta's webhook safely. Pure functions
 * (no keys, no network) so they are unit-tested.
 */
export type SendTemplate = { meta_name: string; language: string; header: string | null; body: string };

/** The /messages request body: the approved template by its Meta name, with each named variable filled in. */
export function templateMessage(toE164: string, t: SendTemplate, vars: Record<string, string>) {
  const names = variablesIn(t.body);
  const template: Record<string, unknown> = { name: t.meta_name, language: { code: t.language } };
  if (names.length) {
    template.components = [{
      type: "body",
      parameters: names.map((name) => ({ type: "text", parameter_name: name, text: String(vars[name] ?? "").slice(0, 1000) })),
    }];
  }
  return { messaging_product: "whatsapp", recipient_type: "individual", to: metaNumber(toE164), type: "template", template };
}

/** Meta signs each webhook call: X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(app secret, raw body). */
export function validSignature(raw: string, header: string | null, secret: string | undefined): boolean {
  if (!secret || secret.length < 16 || !header?.startsWith("sha256=")) return false;
  const given = Buffer.from(header.slice("sha256=".length), "hex");
  const expected = createHmac("sha256", secret).update(raw, "utf8").digest();
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** A reply that is just STOP or JOOJI (any capitals, spaces or a full stop around it). */
export function isStopWord(text: string | null | undefined): boolean {
  return /^(stop|jooji)$/i.test(String(text ?? "").trim().replace(/[.!]+$/, ""));
}

export type WebhookStatus = { id: string; status: "sent" | "delivered" | "read" | "failed"; at: string | null; code: string | null };
/** One customer message for the Inbox (W6): the number as Meta sends it, Meta's id, its kind, text and media id. */
export type InboundMessage = {
  phone: string; meta_id: string; kind: string; body: string | null; media_id: string | null; mime: string | null; filename: string | null;
  at: string | null; name: string | null;
};
export type WebhookContent = { statuses: WebhookStatus[]; stops: string[]; inbound: InboundMessage[] };

const MEDIA = ["image", "audio", "video", "document", "sticker"] as const;
const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.slice(0, max) : null);

/** What a customer message says, by its kind (text, caption, the button they pressed, a location, a reaction…). */
function messageText(m: Record<string, unknown>): string | null {
  const part = (k: string) => (m[k] ?? {}) as Record<string, unknown>;
  switch (m.type) {
    case "text": return str(part("text").body, 4096);
    case "button": return str(part("button").text, 4096);
    case "interactive": {
      const i = part("interactive");
      return str((i.button_reply as { title?: string } | undefined)?.title ?? (i.list_reply as { title?: string } | undefined)?.title, 4096);
    }
    case "reaction": return str(part("reaction").emoji, 20);
    case "location": {
      const l = part("location");
      return str([l.name, l.address, l.latitude !== undefined ? `(${l.latitude}, ${l.longitude})` : null].filter(Boolean).join(" "), 4096);
    }
    case "contacts": {
      const list = (m.contacts as { name?: { formatted_name?: string } }[] | undefined) ?? [];
      return str(list.map((c) => c.name?.formatted_name).filter(Boolean).join(", "), 4096);
    }
    default: return (MEDIA as readonly string[]).includes(String(m.type)) ? str(part(String(m.type)).caption, 4096) : null;
  }
}

const STATUSES = ["sent", "delivered", "read", "failed"] as const;

/** Pick out message statuses, customer messages (for the Inbox) and STOP replies (the sender's number). */
export function readWebhook(body: unknown): WebhookContent {
  const out: WebhookContent = { statuses: [], stops: [], inbound: [] };
  const entries = (body as { object?: string; entry?: unknown[] })?.object === "whatsapp_business_account" ? (body as { entry: unknown[] }).entry : [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    for (const change of ((entry as { changes?: unknown[] }).changes ?? [])) {
      const value = (change as { field?: string; value?: Record<string, unknown> });
      if (value.field !== "messages" || !value.value) continue;
      for (const s of (value.value.statuses as Record<string, unknown>[] | undefined) ?? []) {
        const status = String(s.status ?? "");
        if (typeof s.id !== "string" || !(STATUSES as readonly string[]).includes(status)) continue;
        const ts = Number(s.timestamp);
        const code = (s.errors as { code?: number }[] | undefined)?.[0]?.code;
        out.statuses.push({
          id: s.id.slice(0, 200), status: status as WebhookStatus["status"],
          at: Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000).toISOString() : null, code: typeof code === "number" ? String(code) : null,
        });
      }
      const names = new Map(((value.value.contacts as { wa_id?: string; profile?: { name?: string } }[] | undefined) ?? [])
        .map((c) => [String(c.wa_id ?? ""), c.profile?.name ?? null] as const));
      for (const m of (value.value.messages as Record<string, unknown>[] | undefined) ?? []) {
        if (typeof m.from !== "string") continue;
        const phone = m.from.replace(/\D/g, "").slice(0, 20);
        const text = messageText(m);
        if ((m.type === "text" || m.type === "button") && isStopWord(text)) out.stops.push(phone);
        const type = String(m.type ?? "unsupported");
        const media = (MEDIA as readonly string[]).includes(type) ? ((m[type] ?? {}) as Record<string, unknown>) : null;
        const ts = Number(m.timestamp);
        out.inbound.push({
          phone, meta_id: String(m.id ?? "").slice(0, 200), kind: type, body: text,
          media_id: media ? str(media.id, 100) : null, mime: media ? str(media.mime_type, 100) : null, filename: media ? str(media.filename, 200) : null,
          at: Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000).toISOString() : null, name: str(names.get(m.from), 100),
        });
      }
    }
  }
  return out;
}
