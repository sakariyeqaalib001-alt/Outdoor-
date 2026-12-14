"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { FOLLOW_UP_ERRORS, FOLLOW_UP_OUTCOMES } from "@/lib/follow-up";
import { t } from "@/lib/i18n";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { sendAlertEmailsLater } from "@/server/audit/actions";
import { recordConsent } from "@/server/whatsapp/consent";

/**
 * Record a follow-up outcome (Phase 13, FR-FUP-03, FR-FUP-05). Runs AS the signed-in user through
 * public.record_follow_up, which checks followup.update and stores who and when; a later change is logged.
 */
export type ActionResult = { ok?: true; error?: string; message?: string };

const schema = z.object({
  id: z.string().uuid(),
  outcome: z.enum(FOLLOW_UP_OUTCOMES),
  note: z.string().trim().max(500),
});

function dbError(message: string | undefined): string {
  const key = Object.keys(FOLLOW_UP_ERRORS).find((k) => message?.includes(k));
  return t(key ? FOLLOW_UP_ERRORS[key] : "users.errors.genericError");
}

/** whatsapp: the "agreed to receive WhatsApp messages" tick box (WhatsApp W3, D-60), kept for the customer's phone. */
export async function recordFollowUp(input: { id: string; outcome: string; note: string; whatsapp?: boolean }): Promise<ActionResult> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { error: t("followUp.errors.outcome") };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: t("auth.notConfigured") };
  const { error } = await supabase.rpc("record_follow_up", {
    p_id: parsed.data.id,
    p_outcome: parsed.data.outcome,
    p_note: parsed.data.note || null,
  });
  if (error) return { error: dbError(error.message) };
  if (typeof input.whatsapp === "boolean") await recordConsent(supabase, "follow_up", parsed.data.id, input.whatsapp);
  await sendAlertEmailsLater(); // FOLLOWUP_SKEW alerts, when switched on
  revalidatePath("/follow-up");
  return { ok: true, message: t("followUp.saved") };
}
