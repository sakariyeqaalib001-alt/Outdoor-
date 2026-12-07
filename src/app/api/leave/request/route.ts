import { revalidatePath } from "next/cache";
import { z } from "zod";
import { t } from "@/lib/i18n";
import { LEAVE_TYPES, leaveErrorKey } from "@/lib/leave";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * A leave request (Phase 17). Runs AS the signed-in user; public.request_leave checks everything — permission, switched-off
 * types (D-49), dates, overlap and the yearly sick-leave limit (D-48). People attach no files: Super Admin attaches the
 * medical certificate (D-49) and the signed form.
 */
const fields = z.object({
  client_request_id: z.string().uuid(),
  leave_type: z.enum(LEAVE_TYPES),
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().trim().min(3).max(500),
});

export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return Response.json({ error: t("auth.notConfigured") }, { status: 503 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: t("leave.errors.invalid") }, { status: 400 });
  }
  const parsed = fields.safeParse(body);
  if (!parsed.success) return Response.json({ error: t("leave.errors.invalid") }, { status: 400 });
  const { error } = await supabase.rpc("request_leave", { p: parsed.data });
  if (error) return Response.json({ error: t(leaveErrorKey(error.message)) }, { status: 400 });
  revalidatePath("/leave", "layout");
  return Response.json({ ok: true, message: t("leave.requested") });
}
