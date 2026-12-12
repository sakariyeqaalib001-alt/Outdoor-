import "server-only";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { CARD_FIELDS, type CardDesign, type PrintLayout } from "@/lib/voucher-print";
import type { PrintCard, PrintContent } from "./card-pdf";

/** Design & Print (V3, D-58, T-56). Read as the signed-in user; the database functions check vouchers.print. */

async function client() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured");
  return supabase;
}

export type PrintSettings = { qr_base_url: string | null; bleed_mm: number; safe_mm: number; gap_mm: number; crop_marks: boolean };
export type PrintCampaign = {
  campaign_id: string; name: string; offer: string; start_date: string; expiry_date: string; ended: boolean; generated: number;
  printed: number; blank_ready: number; personal_ready: number; artwork_path: string | null; last_design: CardDesign | null;
};
export type BatchStatus = "generated" | "sent" | "printed" | "cancelled";
export type PrintBatchRow = {
  batch_id: string; batch_no: number; campaign_id: string; campaign_name: string; kind: "original" | "reprint"; reprint_of_no: number | null;
  personalised: boolean; design: CardDesign; layout: PrintLayout; card_count: number; first_seq: number | null; last_seq: number | null;
  status: BatchStatus; printed_quantity: number | null; created_at: string; created_by_name: string | null; reprints: number;
};
export type PrintBatch = {
  batch_id: string; batch_no: number; campaign_id: string; campaign_name: string; kind: "original" | "reprint"; reprint_of: string | null;
  reprint_of_no: number | null; reprint_reason: string | null; personalised: boolean; design: CardDesign; layout: PrintLayout;
  content: PrintContent & { artwork_path: string | null }; card_count: number; status: BatchStatus; printed_quantity: number | null;
  created_at: string; created_by_name: string | null; sent_at: string | null; sent_by_name: string | null; printed_at: string | null;
  printed_by_name: string | null; cancelled_at: string | null; cancelled_by_name: string | null; cancel_reason: string | null;
};
export type BatchCard = PrintCard & { print_order: number; voucher_id: string; status: string; times_reprinted: number };

const num = (v: unknown) => Number(v);
/** The details always print in the same order (Name, Phone, City, Agent); the database keeps them as a set. */
const designOf = (d: CardDesign): CardDesign => ({ ...d, fields: CARD_FIELDS.filter((f) => d.fields?.includes(f)) });

export async function getPrintSettings(): Promise<PrintSettings | null> {
  const { data } = await (await client()).from("voucher_print_settings").select("qr_base_url, bleed_mm, safe_mm, gap_mm, crop_marks").maybeSingle();
  if (!data) return null;
  return { qr_base_url: data.qr_base_url, bleed_mm: num(data.bleed_mm), safe_mm: num(data.safe_mm), gap_mm: num(data.gap_mm), crop_marks: data.crop_marks };
}

export async function listPrintCampaigns(): Promise<PrintCampaign[]> {
  const { data, error } = await (await client()).rpc("voucher_print_campaigns");
  if (error) throw new Error(error.message);
  return ((data ?? []) as PrintCampaign[]).map((c) => ({ ...c, last_design: c.last_design ? designOf(c.last_design) : null }));
}

const layoutOf = (l: Record<string, unknown>): PrintLayout => ({
  size: l.size === "us" ? "us" : "iso", bleed_mm: num(l.bleed_mm), safe_mm: num(l.safe_mm), gap_mm: num(l.gap_mm), crop_marks: Boolean(l.crop_marks),
});

export async function listPrintBatches(campaign?: string): Promise<PrintBatchRow[]> {
  const { data, error } = await (await client()).rpc("voucher_print_batches_list", campaign ? { p_campaign: campaign } : {});
  if (error) throw new Error(error.message);
  return ((data ?? []) as (PrintBatchRow & { layout: Record<string, unknown> })[]).map((b) => ({ ...b, design: designOf(b.design), layout: layoutOf(b.layout) }));
}

export async function getPrintBatch(id: string): Promise<{ batch: PrintBatch | null; cards: BatchCard[]; reprints: PrintBatchRow[] }> {
  const supabase = await client();
  const [b, c] = await Promise.all([supabase.rpc("voucher_print_batch_get", { p_batch: id }), supabase.rpc("voucher_print_batch_cards", { p_batch: id })]);
  if (b.error) throw new Error(b.error.message);
  if (c.error) throw new Error(c.error.message);
  const row = ((b.data ?? []) as (PrintBatch & { layout: Record<string, unknown> })[])[0];
  if (!row) return { batch: null, cards: [], reprints: [] };
  const reprints = (await listPrintBatches(row.campaign_id)).filter((r) => r.kind === "reprint" && r.reprint_of_no === row.batch_no);
  return { batch: { ...row, design: designOf(row.design), layout: layoutOf(row.layout) }, cards: (c.data ?? []) as BatchCard[], reprints };
}

export type Selection = { total: number; cards: PrintCard[] };

/** The cards a new batch would take (the first `limit` of them, and how many in all). */
export async function selectPrintCards(campaign: string, personalised: boolean, from: number | null, to: number | null, limit: number): Promise<Selection> {
  const { data, error } = await (await client()).rpc("voucher_print_select", {
    p_campaign: campaign, p_personalised: personalised, p_from: from, p_to: to, p_limit: limit,
  });
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as (PrintCard & { total: number })[];
  return { total: rows[0]?.total ?? 0, cards: rows };
}

/** The campaign picture (private bucket), read as the signed-in user. Null when missing or not allowed. */
export async function readArtwork(path: string | null): Promise<{ bytes: Uint8Array; mime: "image/png" | "image/jpeg" } | null> {
  if (!path) return null;
  const { data, error } = await (await client()).storage.from("voucher-artwork").download(path);
  if (error || !data) return null;
  return { bytes: new Uint8Array(await data.arrayBuffer()), mime: path.endsWith(".png") ? "image/png" : "image/jpeg" };
}
