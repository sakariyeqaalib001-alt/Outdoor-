import { createSupabaseServerClient } from "@/lib/supabase/server";
import { buildVoucherPdf } from "@/server/vouchers/card-pdf";
import { getPrintBatch, readArtwork } from "@/server/vouchers/print-queries";

/**
 * A print batch's PDF (V3, T-56): GET /api/vouchers/print/<batch>/pdf. Rebuilt from the batch's frozen design, layout and
 * wording, so it is the same file every time. vouchers.print is checked by the database; each download is logged
 * (public.voucher_print_log_download refuses a cancelled batch). Refusals carry no data.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!UUID.test(id)) return Response.json({ error: "not_found" }, { status: 404 });
  const supabase = await createSupabaseServerClient();
  if (!supabase) return Response.json({ error: "not_configured" }, { status: 503 });
  try {
    const { batch, cards } = await getPrintBatch(id);
    if (!batch) return Response.json({ error: "not_found" }, { status: 404 });
    const logged = await supabase.rpc("voucher_print_log_download", { p_batch: id, p_preview: false });
    if (logged.error) return Response.json({ error: "not_available" }, { status: 409 });
    const artwork = batch.design.template === "artwork" ? await readArtwork(batch.content.artwork_path) : null;
    const bytes = await buildVoucherPdf({ cards, design: batch.design, layout: batch.layout, content: batch.content, artwork, batchNo: batch.batch_no });
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="sogasho-vouchers-batch-${batch.batch_no}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (((error as Error).message ?? "").includes("not allowed")) return Response.json({ error: "forbidden" }, { status: 403 });
    console.error("[vouchers] batch PDF failed");
    return Response.json({ error: "failed" }, { status: 500 });
  }
}
