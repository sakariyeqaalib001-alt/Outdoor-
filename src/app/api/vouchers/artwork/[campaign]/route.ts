import { randomUUID } from "node:crypto";
import { t } from "@/lib/i18n";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { imageSize } from "@/lib/voucher-print";
import { voucherErrorText } from "@/server/vouchers/actions";

/**
 * Campaign picture for the Artwork design (V3, T-56): POST a PNG or JPG (≤ 5 MB, at least 300 × 300 px), checked by its
 * first bytes. It is stored AS the signed-in user in the private bucket voucher-artwork at campaign/<id>/<uuid>.<ext>
 * (Storage policy: vouchers.print), then recorded by public.voucher_campaign_artwork_set, which checks it all again.
 * Earlier pictures are kept: batches made with them still point to them.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX = 5 * 1024 * 1024;

export async function POST(request: Request, ctx: { params: Promise<{ campaign: string }> }) {
  const { campaign } = await ctx.params;
  if (!UUID.test(campaign)) return Response.json({ error: t("vouchers.errors.invalid") }, { status: 404 });
  const supabase = await createSupabaseServerClient();
  if (!supabase) return Response.json({ error: t("auth.notConfigured") }, { status: 503 });
  if (Number(request.headers.get("content-length") ?? 0) > MAX + 64 * 1024) return Response.json({ error: t("vouchers.print.errors.fileSize") }, { status: 413 });
  let file: File | null = null;
  try {
    const value = (await request.formData()).get("file");
    file = value instanceof File ? value : null;
  } catch {
    file = null;
  }
  if (!file || file.size === 0) return Response.json({ error: t("vouchers.print.errors.fileType") }, { status: 400 });
  if (file.size > MAX) return Response.json({ error: t("vouchers.print.errors.fileSize") }, { status: 413 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = imageSize(bytes);
  if (!kind) return Response.json({ error: t("vouchers.print.errors.fileType") }, { status: 415 });
  if (kind.width < 300 || kind.height < 300) return Response.json({ error: t("vouchers.print.errors.fileSmall") }, { status: 400 });

  const mime = kind.kind === "png" ? "image/png" : "image/jpeg";
  const path = `campaign/${campaign.toLowerCase()}/${randomUUID()}.${kind.kind}`;
  const upload = await supabase.storage.from("voucher-artwork").upload(path, bytes, { contentType: mime, upsert: false });
  if (upload.error) return Response.json({ error: t("vouchers.errors.notAllowed") }, { status: 403 });
  const { error } = await supabase.rpc("voucher_campaign_artwork_set", { p_campaign: campaign, p_path: path, p_mime: mime, p_size: bytes.length });
  if (error) return Response.json({ error: await voucherErrorText(error.message) }, { status: 400 });
  return Response.json({ ok: true, message: t("vouchers.print.form.uploaded") });
}
