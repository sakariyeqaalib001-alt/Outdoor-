"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { displayPhone } from "@/lib/leads";
import { t, type MessageKey } from "@/lib/i18n";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { whatsappErrorKey, WHATSAPP_MODES, type ErrorCategory } from "@/lib/whatsapp";
import { checkConnection, sendHelloWorld } from "./meta";

/**
 * WhatsApp W1 actions (D-60, T-63). Every change runs AS the signed-in user through a database function that checks
 * the permission again; calls to Meta happen here on the server with the keys from the environment and are written to
 * the WhatsApp call log (never the keys or the message text).
 */
export type WhatsAppResult = { ok?: true; error?: string; message?: string };

async function client() {
  return createSupabaseServerClient();
}

const fail = (message: string | undefined): WhatsAppResult => ({ error: t(whatsappErrorKey(message)) });
const categoryMessage = (c: ErrorCategory | null): string => t(`whatsapp.categories.${c ?? "unknown"}` as MessageKey);

export async function saveWhatsAppSettings(mode: string, testNumbers: string[], support: string, dailyLimit: number): Promise<WhatsAppResult> {
  if (!(WHATSAPP_MODES as readonly string[]).includes(mode)) return { error: t("whatsapp.errors.mode") };
  const numbers = z.array(z.string().max(25)).max(10).safeParse(testNumbers.map((n) => n.trim()).filter(Boolean));
  if (!numbers.success) return { error: t("whatsapp.errors.testNumbers") };
  if (!Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 100000) return { error: t("whatsapp.errors.dailyLimit") };
  const supabase = await client();
  if (!supabase) return { error: t("auth.notConfigured") };
  const { error } = await supabase.rpc("whatsapp_config_save", { p_mode: mode, p_test_numbers: numbers.data, p_support: support.trim(), p_daily_limit: dailyLimit });
  if (error) return fail(error.message);
  revalidatePath("/settings/whatsapp");
  return { ok: true, message: t("whatsapp.settings.saved") };
}

/** Ask Meta for the number's facts and keep the result (Super Admin; the log call checks the permission). */
export async function testWhatsAppConnection(): Promise<WhatsAppResult> {
  const supabase = await client();
  if (!supabase) return { error: t("auth.notConfigured") };
  // Check the permission before calling Meta: the settings row is readable only with whatsapp.settings.
  const { data: allowed } = await supabase.from("whatsapp_config").select("mode").maybeSingle();
  if (!allowed) return { error: t("whatsapp.errors.notAllowed") };
  const r = await checkConnection();
  const { error } = await supabase.rpc("whatsapp_log_call", {
    p_operation: "connection_check", p_ok: r.ok, p_http_status: r.httpStatus, p_error_category: r.category, p_error_code: r.errorCode,
    p_message_id: null, p_details: {}, p_check: r.ok ? r.data : null,
  });
  if (error) return fail(error.message);
  revalidatePath("/settings/whatsapp");
  return r.ok ? { ok: true, message: t("whatsapp.connection.ok") } : { error: categoryMessage(r.category) };
}

/** Send Meta's "hello_world" template to one of the saved test numbers (mode Test or Live). */
export async function sendWhatsAppTest(phone: string): Promise<WhatsAppResult> {
  const supabase = await client();
  if (!supabase) return { error: t("auth.notConfigured") };
  const { data: config } = await supabase.from("whatsapp_config").select("mode, test_numbers").maybeSingle();
  if (!config) return { error: t("whatsapp.errors.notAllowed") };
  if (config.mode === "off") return { error: t("whatsapp.test.modeOff") };
  if (!(config.test_numbers as string[]).includes(phone)) return { error: t("whatsapp.test.notTestNumber") };
  const r = await sendHelloWorld(phone);
  const { error } = await supabase.rpc("whatsapp_log_call", {
    p_operation: "test_message", p_ok: r.ok, p_http_status: r.httpStatus, p_error_category: r.category, p_error_code: r.errorCode,
    p_message_id: r.data?.messageId ?? null, p_details: { template: "hello_world" }, p_check: null,
  });
  if (error) return fail(error.message);
  revalidatePath("/settings/whatsapp");
  return r.ok ? { ok: true, message: t("whatsapp.test.sent", { phone: displayPhone(phone) }) } : { error: categoryMessage(r.category) };
}

export async function addOptOut(phone: string, reason: string, note: string): Promise<WhatsAppResult> {
  const supabase = await client();
  if (!supabase) return { error: t("auth.notConfigured") };
  const { error } = await supabase.rpc("whatsapp_opt_out_add", { p_phone: phone, p_reason: reason, p_note: note.trim() || null });
  if (error) return fail(error.message);
  revalidatePath("/whatsapp/opt-outs");
  return { ok: true, message: t("whatsapp.optOuts.added") };
}

export async function removeOptOut(id: string, reason: string): Promise<WhatsAppResult> {
  if (!z.string().uuid().safeParse(id).success) return { error: t("whatsapp.errors.notFound") };
  const supabase = await client();
  if (!supabase) return { error: t("auth.notConfigured") };
  const { error } = await supabase.rpc("whatsapp_opt_out_remove", { p_id: id, p_reason: reason.trim() });
  if (error) return fail(error.message);
  revalidatePath("/whatsapp/opt-outs");
  return { ok: true, message: t("whatsapp.optOuts.removed") };
}
