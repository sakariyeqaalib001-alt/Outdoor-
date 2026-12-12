import { t } from "@/lib/i18n";
import { batchInput } from "@/lib/voucher-print-input";
import { sheetGrid } from "@/lib/voucher-print";
import { buildVoucherPdf } from "@/server/vouchers/card-pdf";
import { getPrintSettings, listPrintCampaigns, readArtwork, selectPrintCards } from "@/server/vouchers/print-queries";

/**
 * Preview of a print batch before it is made (V3, T-56): POST the form's choices, get the first A4 sheet as a PDF marked
 * PREVIEW. Nothing is saved. The database functions check vouchers.print; without it the answer is 403 and carries no data.
 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: t("vouchers.print.errors.design") }, { status: 400 });
  }
  const parsed = batchInput.safeParse(body);
  if (!parsed.success) return Response.json({ error: t("vouchers.print.errors.design") }, { status: 400 });
  const input = parsed.data;
  try {
    const [campaigns, settings] = await Promise.all([listPrintCampaigns(), getPrintSettings()]);
    const campaign = campaigns.find((c) => c.campaign_id === input.campaign_id);
    if (!campaign) return Response.json({ error: t("vouchers.errors.notAllowed") }, { status: 404 });
    const grid = sheetGrid(input.layout);
    const pick = await selectPrintCards(input.campaign_id, input.personalised, input.from_seq, input.to_seq, Math.max(1, grid.perSheet));
    if (!pick.cards.length) return Response.json({ error: t("vouchers.print.errors.empty") }, { status: 400 });
    const artwork = input.design.template === "artwork" ? await readArtwork(campaign.artwork_path) : null;
    const bytes = await buildVoucherPdf({
      cards: pick.cards, design: input.design, layout: input.layout, preview: true, artwork,
      content: {
        campaign_name: campaign.name, offer: campaign.offer, start_date: campaign.start_date, expiry_date: campaign.expiry_date,
        qr_base_url: settings?.qr_base_url ?? null,
      },
    });
    return new Response(new Uint8Array(bytes), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": 'inline; filename="voucher-preview.pdf"', "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (((error as Error).message ?? "").includes("not allowed")) return Response.json({ error: t("vouchers.errors.notAllowed") }, { status: 403 });
    console.error("[vouchers] preview failed");
    return Response.json({ error: t("vouchers.print.form.previewFailed") }, { status: 500 });
  }
}
