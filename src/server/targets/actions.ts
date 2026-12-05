"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { t } from "@/lib/i18n";
import { TARGET_ERRORS, TARGET_KPIS, TARGET_SCOPES } from "@/lib/targets";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Targets (Phase 14, FR-CONF-02/04). Each runs AS the signed-in user through public.save_target / delete_target,
 * which allow Super Admin only (targets.manage), so hiding the buttons is never the control.
 */
export type ActionResult = { ok?: true; error?: string; message?: string };

const month = z.string().regex(/^\d{4}-\d{2}-01$/);
const schema = z.object({
  id: z.string().uuid().optional(),
  scope: z.enum(TARGET_SCOPES),
  owner: z.string().uuid(),
  kpi: z.enum(TARGET_KPIS),
  start_month: month,
  end_month: month,
  value: z.number().min(0).max(10_000_000),
  note: z.string().trim().max(300),
});
export type TargetInput = z.infer<typeof schema>;

function dbError(message: string | undefined): string {
  const key = Object.keys(TARGET_ERRORS).find((k) => message?.includes(k));
  return t(key ? TARGET_ERRORS[key] : "users.errors.genericError");
}

function refresh() {
  revalidatePath("/targets");
  revalidatePath("/", "layout");
}

export async function saveTarget(input: TargetInput): Promise<ActionResult> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { error: t("targets.errors.invalid") };
  const d = parsed.data;
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: t("auth.notConfigured") };
  const { error } = await supabase.rpc("save_target", {
    p: {
      id: d.id ?? null,
      scope: d.scope,
      agent_id: d.scope === "agent" ? d.owner : null,
      team_id: d.scope === "team" ? d.owner : null,
      kpi: d.kpi,
      start_month: d.start_month,
      end_month: d.end_month,
      value: d.value,
      note: d.note || null,
    },
  });
  if (error) return { error: dbError(error.message) };
  refresh();
  return { ok: true, message: t("targets.saved") };
}

export async function deleteTarget(id: string): Promise<ActionResult> {
  if (!z.string().uuid().safeParse(id).success) return { error: t("targets.errors.invalid") };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: t("auth.notConfigured") };
  const { error } = await supabase.rpc("delete_target", { p_id: id });
  if (error) return { error: dbError(error.message) };
  refresh();
  return { ok: true, message: t("targets.deleted") };
}
