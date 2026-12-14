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
export type WebhookContent = { statuses: WebhookStatus[]; stops: string[]; messages: number };

const STATUSES = ["sent", "delivered", "read", "failed"] as const;

/** Pick out message statuses, STOP replies (the sender's number) and how many other replies arrived. */
export function readWebhook(body: unknown): WebhookContent {
  const out: WebhookContent = { statuses: [], stops: [], messages: 0 };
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
      for (const m of (value.value.messages as Record<string, unknown>[] | undefined) ?? []) {
        const text = m.type === "text" ? (m.text as { body?: string } | undefined)?.body
          : m.type === "button" ? (m.button as { text?: string } | undefined)?.text : null;
        if (typeof m.from === "string" && isStopWord(text)) out.stops.push(m.from.replace(/\D/g, "").slice(0, 20));
        else out.messages += 1;
      }
    }
  }
  return out;
}
