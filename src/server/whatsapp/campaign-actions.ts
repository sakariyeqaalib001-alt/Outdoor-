"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { t, type MessageKey } from "@/lib/i18n";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { WHATSAPP_ERRORS, whatsappErrorKey } from "@/lib/whatsapp";
import { eatInputToIso, type CampaignSummary } from "@/lib/whatsapp-campaigns";
import type { SendTemplate } from "@/lib/whatsapp-send";
import { can, getAccess } from "@/server/auth/access";
import { previewCampaign } from "./campaigns";
import { metaReady, sendTemplate } from "./meta";
import { runSender } from "./sender";

/**
 * WhatsApp campaigns (W4, D-60, T-66): the live count, save, submit, approve, reject, cancel and duplicate. Each runs AS
 * the signed-in user through database functions that check the permission and every rule (no self-approval, locked
 * once submitted, the sending hours).
 */
const uuid = z.string().uuid();
const fail = (message: string | undefined) => ({
  error: t(whatsappErrorKey(message) as MessageKey),
  code: Object.keys(WHATSAPP_ERRORS).find((k) => k.startsWith("WA_") && message?.includes(k)),
});
export type CampaignResult = { ok?: true; id?: string; error?: string; code?: string; message?: string };
type Result = CampaignResult;

async function rpc(fn: string, args: Record<string, unknown>): Promise<{ data?: unknown; error?: string; code?: string }> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: t("auth.notConfigured") };
  const { data, error } = await supabase.rpc(fn, args);
  if (error) return fail(error.message);
  return { data };
}

const refresh = (id?: string) => {
  revalidatePath("/whatsapp/campaigns");
  if (id) revalidatePath(`/whatsapp/campaigns/${id}`);
};

export async function countCampaign(audience: string, template: string): Promise<{ summary?: CampaignSummary; error?: string }> {
  if (!uuid.safeParse(audience).success || !uuid.safeParse(template).success) return { error: t("whatsapp.campaigns.errors.input") };
  try {
    return { summary: await previewCampaign(audience, template) };
  } catch (e) {
    return fail((e as Error).message);
  }
}

const form = z.object({
  name: z.string().trim().min(3).max(120),
  audience_id: uuid,
  template_id: uuid,
  when: z.enum(["approved", "later"]),
  send_at: z.string().max(20),
});

export async function saveCampaign(id: string | null, input: z.input<typeof form>): Promise<Result> {
  if (id !== null && !uuid.safeParse(id).success) return { error: t("whatsapp.errors.notFound") };
  const parsed = form.safeParse(input);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    return { error: t(field === "name" ? "whatsapp.campaigns.errors.name" : field === "audience_id" ? "whatsapp.campaigns.errors.audience"
      : field === "template_id" ? "whatsapp.campaigns.errors.template" : "whatsapp.campaigns.errors.input") };
  }
  const v = parsed.data;
  const sendAt = v.when === "later" ? eatInputToIso(v.send_at) : null;
  if (v.when === "later" && !sendAt) return { error: t("whatsapp.campaigns.errors.time") };
  const r = await rpc("whatsapp_campaign_save", { p_id: id, p: { name: v.name, audience_id: v.audience_id, template_id: v.template_id, send_at: sendAt } });
  if (r.error) return { error: r.error };
  refresh(r.data as string);
  return { ok: true, id: r.data as string };
}

async function act(id: string, fn: string, args: Record<string, unknown>, message: MessageKey): Promise<Result> {
  if (!uuid.safeParse(id).success) return { error: t("whatsapp.errors.notFound") };
  const r = await rpc(fn, { p_id: id, ...args });
  if (r.error) return { error: r.error, code: r.code };
  refresh(id);
  return { ok: true, message: t(message) };
}

export async function submitCampaign(id: string): Promise<Result> {
  return act(id, "whatsapp_campaign_submit", {}, "whatsapp.campaigns.done.submitted");
}

export async function approveCampaign(id: string): Promise<Result> {
  const r = await act(id, "whatsapp_campaign_approve", {}, "whatsapp.campaigns.done.approved");
  if (r.ok) after(() => runSender().then(() => undefined, () => undefined));   // starts at once when it may (W5)
  return r;
}

export async function pauseCampaign(id: string): Promise<Result> {
  return act(id, "whatsapp_campaign_pause", {}, "whatsapp.campaigns.done.paused");
}

export async function resumeCampaign(id: string): Promise<Result> {
  const r = await act(id, "whatsapp_campaign_resume", {}, "whatsapp.campaigns.done.resumed");
  if (r.ok) after(() => runSender().then(() => undefined, () => undefined));
  return r;
}

/** Send Now (W5): one round of the sender, after a permission check. The database still decides who may be sent. */
export async function sendNow(id: string): Promise<Result> {
  if (!uuid.safeParse(id).success) return { error: t("whatsapp.errors.notFound") };
  if (!can(await getAccess(), "whatsapp.campaigns")) return { error: t("whatsapp.errors.notAllowed") };
  if (!metaReady()) return { error: t("whatsapp.campaigns.errors.notConnected") };
  const run = await runSender();
  refresh(id);
  if (run.state === "busy") return { ok: true, message: t("whatsapp.campaigns.done.busy") };
  if (run.state !== "ok") return { error: t(`whatsapp.campaigns.sender.${run.state === "off" || run.state === "hours" || run.state === "limit" ? run.state : "error"}` as MessageKey) };
  return { ok: true, message: t("whatsapp.campaigns.done.sentNow", { sent: run.sent, failed: run.failed }) };
}

/** Send a Test (W5, answer 1): the campaign's message, with the first person's details, to the test numbers only. */
export async function sendTest(id: string): Promise<Result> {
  if (!uuid.safeParse(id).success) return { error: t("whatsapp.errors.notFound") };
  if (!metaReady()) return { error: t("whatsapp.campaigns.errors.notConnected") };
  const info = await rpc("whatsapp_campaign_test_info", { p_id: id });
  if (info.error) return { error: info.error };
  const { numbers, vars, template } = info.data as { numbers: string[]; vars: Record<string, string>; template: SendTemplate };
  let ok = 0;
  for (const phone of numbers) {
    const r = await sendTemplate(phone, template, vars);
    if (r.ok) ok += 1;
    await rpc("whatsapp_campaign_test_log", {
      p_id: id, p_phone: phone, p_ok: r.ok, p_http: r.httpStatus, p_category: r.category, p_code: r.errorCode, p_message_id: r.data?.messageId ?? null,
    });
  }
  refresh(id);
  if (ok === 0) return { error: t("whatsapp.campaigns.errors.testFailed") };
  return { ok: true, message: t("whatsapp.campaigns.done.tested", { ok, n: numbers.length }) };
}

export async function rejectCampaign(id: string, reason: string): Promise<Result> {
  return act(id, "whatsapp_campaign_reject", { p_reason: String(reason ?? "").trim().slice(0, 300) }, "whatsapp.campaigns.done.rejected");
}

export async function cancelCampaign(id: string, reason: string): Promise<Result> {
  return act(id, "whatsapp_campaign_cancel", { p_reason: String(reason ?? "").trim().slice(0, 300) }, "whatsapp.campaigns.done.cancelled");
}

export async function duplicateCampaign(id: string): Promise<Result> {
  if (!uuid.safeParse(id).success) return { error: t("whatsapp.errors.notFound") };
  const r = await rpc("whatsapp_campaign_duplicate", { p_id: id });
  if (r.error) return { error: r.error };
  refresh();
  return { ok: true, id: r.data as string };
}
