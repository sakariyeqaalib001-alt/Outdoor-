import "server-only";
import { isTrainingSite } from "@/lib/environment";
import { classifyMetaError, metaNumber, type ErrorCategory } from "@/lib/whatsapp";
import { templateMessage, type SendTemplate } from "@/lib/whatsapp-send";

/**
 * Meta's WhatsApp Cloud API (D-60, T-63), on the server only. The keys come from the environment
 * (WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_BUSINESS_ACCOUNT_ID; optional WHATSAPP_GRAPH_VERSION)
 * and are never logged, stored in the database or sent to the browser. The training site never talks to Meta.
 */
const DEFAULT_VERSION = "v23.0";
const TIMEOUT_MS = 15_000;

type MetaEnv = { token: string; phoneNumberId: string; businessAccountId: string; version: string };

/** Which keys are set (names only, for the Settings screen). */
export function whatsappKeyStatus() {
  return {
    training: isTrainingSite(),
    token: Boolean(process.env.WHATSAPP_ACCESS_TOKEN?.trim()),
    phoneNumberId: Boolean(process.env.WHATSAPP_PHONE_NUMBER_ID?.trim()),
    businessAccountId: Boolean(process.env.WHATSAPP_BUSINESS_ACCOUNT_ID?.trim()),
    appSecret: Boolean(process.env.WHATSAPP_APP_SECRET?.trim()),
    verifyToken: Boolean(process.env.WHATSAPP_VERIFY_TOKEN?.trim()),
  };
}

function metaEnv(): MetaEnv | null {
  if (isTrainingSite()) return null;
  const token = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const businessAccountId = process.env.WHATSAPP_BUSINESS_ACCOUNT_ID?.trim();
  if (!token || !phoneNumberId || !businessAccountId) return null;
  const version = /^v\d+\.\d+$/.test(process.env.WHATSAPP_GRAPH_VERSION?.trim() ?? "") ? process.env.WHATSAPP_GRAPH_VERSION!.trim() : DEFAULT_VERSION;
  return { token, phoneNumberId: phoneNumberId.replace(/\D/g, ""), businessAccountId, version };
}

/** The outcome of one call: what the log keeps (no secrets, no message text). */
export type MetaCall<T> = {
  ok: boolean;
  httpStatus: number | null;
  category: ErrorCategory | null;
  errorCode: string | null;
  data: T | null;
};

async function graph<T>(env: MetaEnv, path: string, init?: { method: "POST"; body: unknown }): Promise<MetaCall<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`https://graph.facebook.com/${env.version}/${path}`, {
      method: init?.method ?? "GET",
      headers: { Authorization: `Bearer ${env.token}`, ...(init ? { "Content-Type": "application/json" } : {}) },
      body: init ? JSON.stringify(init.body) : undefined,
      signal: controller.signal,
      cache: "no-store",
    });
    const json = (await res.json().catch(() => null)) as (T & { error?: { code?: number } }) | null;
    if (res.ok && json && !json.error) return { ok: true, httpStatus: res.status, category: null, errorCode: null, data: json };
    const code = typeof json?.error?.code === "number" ? json.error.code : null;
    return { ok: false, httpStatus: res.status, category: classifyMetaError(res.status, code), errorCode: code === null ? null : String(code), data: null };
  } catch (e) {
    const aborted = (e as Error).name === "AbortError";
    return { ok: false, httpStatus: null, category: aborted ? "timeout" : "network", errorCode: null, data: null };
  } finally {
    clearTimeout(timer);
  }
}

const notConfigured = <T>(): MetaCall<T> => ({ ok: false, httpStatus: null, category: "not_configured", errorCode: null, data: null });

export type ConnectionFacts = {
  display_phone_number?: string;
  verified_name?: string;
  name_status?: string;
  quality_rating?: string;
  messaging_limit?: string;
};

/** The number's facts from Meta: number, display name and its approval, quality rating and daily limit. */
export async function checkConnection(): Promise<MetaCall<ConnectionFacts>> {
  const env = metaEnv();
  if (!env) return notConfigured();
  const main = await graph<ConnectionFacts>(env, `${env.phoneNumberId}?fields=display_phone_number,verified_name,name_status,quality_rating`);
  if (!main.ok || !main.data) return main;
  // The daily limit field changed name over time: ask for the current one, then the older one; neither is required.
  const limit = await graph<{ whatsapp_business_manager_messaging_limit?: unknown }>(env, `${env.phoneNumberId}?fields=whatsapp_business_manager_messaging_limit`);
  let messaging = limit.ok ? limit.data?.whatsapp_business_manager_messaging_limit : undefined;
  if (messaging === undefined) {
    const old = await graph<{ messaging_limit_tier?: string }>(env, `${env.phoneNumberId}?fields=messaging_limit_tier`);
    messaging = old.ok ? old.data?.messaging_limit_tier : undefined;
  }
  const text = (v: unknown) => (typeof v === "string" ? v.slice(0, 80) : undefined);
  const limitText = typeof messaging === "string" ? messaging : messaging && typeof messaging === "object" ? JSON.stringify(messaging).slice(0, 80) : undefined;
  return {
    ...main,
    data: {
      display_phone_number: text(main.data.display_phone_number),
      verified_name: text(main.data.verified_name),
      name_status: text(main.data.name_status),
      quality_rating: text(main.data.quality_rating),
      messaging_limit: limitText,
    },
  };
}

/** Meta's ready-made "hello_world" template to one number (a test; the caller checks it is a test number). */
export async function sendHelloWorld(toE164: string): Promise<MetaCall<{ messageId: string }>> {
  const env = metaEnv();
  if (!env) return notConfigured();
  const r = await graph<{ messages?: { id?: string }[] }>(env, `${env.phoneNumberId}/messages`, {
    method: "POST",
    body: { messaging_product: "whatsapp", to: metaNumber(toE164), type: "template", template: { name: "hello_world", language: { code: "en_US" } } },
  });
  const id = r.data?.messages?.[0]?.id;
  return { ...r, data: r.ok && id ? { messageId: id } : null };
}

/** One template for Meta's review: named variables with an example for each (Meta needs them). */
export type MetaTemplateInput = {
  name: string; language: string; category: "marketing" | "utility"; header: string | null; body: string; footer: string | null;
  examples: { param_name: string; example: string }[];
};

/** Send a template to Meta for review (POST /{business account}/message_templates). */
export async function submitTemplate(t: MetaTemplateInput): Promise<MetaCall<{ id: string; status: string; category: string | null }>> {
  const env = metaEnv();
  if (!env) return notConfigured();
  const components: unknown[] = [];
  if (t.header) components.push({ type: "HEADER", format: "TEXT", text: t.header });
  components.push(t.examples.length ? { type: "BODY", text: t.body, example: { body_text_named_params: t.examples } } : { type: "BODY", text: t.body });
  if (t.footer) components.push({ type: "FOOTER", text: t.footer });
  const r = await graph<{ id?: string; status?: string; category?: string }>(env, `${env.businessAccountId}/message_templates`, {
    method: "POST",
    body: { name: t.name, language: t.language, category: t.category.toUpperCase(), parameter_format: "named", components },
  });
  return { ...r, data: r.ok && r.data?.id ? { id: r.data.id, status: r.data.status ?? "PENDING", category: r.data.category ?? null } : null };
}

/** A template's current review status at Meta, and the reason when it was rejected. */
export async function templateStatus(metaTemplateId: string): Promise<MetaCall<{ status: string; reason: string | null; category: string | null }>> {
  const env = metaEnv();
  if (!env) return notConfigured();
  const id = metaTemplateId.replace(/\D/g, "");
  const r = await graph<{ status?: string; rejected_reason?: string; category?: string }>(env, `${id}?fields=status,rejected_reason,category`);
  return { ...r, data: r.ok && r.data ? { status: r.data.status ?? "", reason: r.data.rejected_reason ?? null, category: r.data.category ?? null } : null };
}

/** One approved template to one person (W5): the campaign sender and test sends. */
export async function sendTemplate(toE164: string, t: SendTemplate, vars: Record<string, string>): Promise<MetaCall<{ messageId: string }>> {
  const env = metaEnv();
  if (!env) return notConfigured();
  const r = await graph<{ messages?: { id?: string }[] }>(env, `${env.phoneNumberId}/messages`, { method: "POST", body: templateMessage(toE164, t, vars) });
  const id = r.data?.messages?.[0]?.id;
  return { ...r, data: r.ok && id ? { messageId: id } : null };
}

/** Whether this server can talk to Meta (keys set, not the training site). */
export const metaReady = () => metaEnv() !== null;
