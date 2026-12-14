import "server-only";
import type { createSupabaseServerClient } from "@/lib/supabase/server";

type Client = NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>;

/**
 * Keep the "Customer agreed to receive WhatsApp messages" answer (W1, D-60) after a sale, lead or voucher hand-out was
 * saved. public.whatsapp_consent_record checks who may answer and takes the phone from the record. A failure here never
 * undoes the save: the customer then simply counts as "not asked".
 */
export async function recordConsent(supabase: Client, source: "sale" | "lead" | "voucher" | "follow_up", id: string, agreed: boolean): Promise<void> {
  const { error } = await supabase.rpc("whatsapp_consent_record", { p_source: source, p_id: id, p_agreed: agreed });
  if (error) console.error(`[whatsapp] consent for a ${source} was not saved`);
}
