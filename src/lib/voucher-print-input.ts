import { z } from "zod";
import { CARD_COLORS, CARD_FIELDS, LIMITS, TEMPLATES } from "@/lib/voucher-print";

/** What the Design & Print form sends (V3, T-56). The database checks it all again. */
export const designInput = z.object({
  template: z.enum(TEMPLATES),
  color: z.enum(CARD_COLORS),
  fields: z.array(z.enum(CARD_FIELDS)).max(4),
  headline: z.string().trim().min(LIMITS.headline[0]).max(LIMITS.headline[1]),
  description: z.string().trim().max(LIMITS.description),
  back: z.boolean(),
});
export const layoutInput = z.object({
  size: z.enum(["iso", "us"]),
  bleed_mm: z.number().min(LIMITS.bleed[0]).max(LIMITS.bleed[1]),
  safe_mm: z.number().min(LIMITS.safe[0]).max(LIMITS.safe[1]),
  gap_mm: z.number().min(LIMITS.gap[0]).max(LIMITS.gap[1]),
  crop_marks: z.boolean(),
});
const seqInput = z.number().int().min(1).max(50000).nullable();
export const batchInput = z.object({
  campaign_id: z.string().uuid(),
  personalised: z.boolean(),
  from_seq: seqInput,
  to_seq: seqInput,
  design: designInput,
  layout: layoutInput,
});
export type BatchInput = z.input<typeof batchInput>;
