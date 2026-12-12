/**
 * Voucher Design & Print (V3, D-58, T-56) — the choices and the sheet arithmetic shared by the form (summary) and the
 * PDF. All sizes are millimetres; the sheet is A4 portrait. A cell is one card plus its bleed on every side.
 */

export const TEMPLATES = ["ticket", "form", "artwork"] as const;
export type Template = (typeof TEMPLATES)[number];

/** Brand colours a card can use for its band, labels and headline (all pass white text at large sizes). */
export const CARD_COLORS = ["green900", "green700", "blue700", "purple700", "pink700", "orange700"] as const;
export type CardColor = (typeof CARD_COLORS)[number];

export const CARD_FIELDS = ["name", "phone", "city", "agent"] as const;
export type CardField = (typeof CARD_FIELDS)[number];

export const CARD_SIZES = { iso: { w: 85, h: 55 }, us: { w: 88.9, h: 50.8 } } as const;
export type CardSize = keyof typeof CARD_SIZES;

export const A4 = { w: 210, h: 297 } as const;

export type CardDesign = { template: Template; color: CardColor; fields: CardField[]; headline: string; description: string; back: boolean };
export type PrintLayout = { size: CardSize; bleed_mm: number; safe_mm: number; gap_mm: number; crop_marks: boolean };

export const LIMITS = { bleed: [0, 5], safe: [2, 6], gap: [0, 10], headline: [2, 60], description: 160 } as const;

export type Grid = { cols: number; rows: number; perSheet: number; cellW: number; cellH: number; originX: number; originY: number; margin: number; gap: number };

/** How the cards sit on an A4 sheet: as many as fit, centred, leaving room for the cutting marks. */
export function sheetGrid(l: PrintLayout): Grid {
  const card = CARD_SIZES[l.size];
  const margin = l.crop_marks ? 8 : 5; // room for 4 mm cutting marks 2 mm off the bleed
  const cellW = card.w + 2 * l.bleed_mm;
  const cellH = card.h + 2 * l.bleed_mm;
  const fit = (room: number, cell: number) => Math.max(0, Math.floor((room - 2 * margin + l.gap_mm + 1e-9) / (cell + l.gap_mm)));
  const cols = fit(A4.w, cellW);
  const rows = fit(A4.h, cellH);
  const gridW = cols * cellW + Math.max(0, cols - 1) * l.gap_mm;
  const gridH = rows * cellH + Math.max(0, rows - 1) * l.gap_mm;
  return { cols, rows, perSheet: cols * rows, cellW, cellH, originX: (A4.w - gridW) / 2, originY: (A4.h - gridH) / 2, margin, gap: l.gap_mm };
}

/**
 * Top-left corner (mm from the sheet's top-left) of the cell for card `index` on its sheet. The back sheet mirrors the
 * columns, so after a long-edge double-sided print each back lands exactly behind its front.
 */
export function cellOrigin(g: Grid, index: number, back = false): { x: number; y: number } {
  const row = Math.floor(index / g.cols);
  const col = index % g.cols;
  const c = back ? g.cols - 1 - col : col;
  return { x: g.originX + c * (g.cellW + g.gap), y: g.originY + row * (g.cellH + g.gap) };
}

export const sheetsFor = (cards: number, perSheet: number) => (perSheet > 0 ? Math.ceil(cards / perSheet) : 0);

/** The address inside the QR code: it opens the verification screen for this voucher's QR identity (V4). */
export const qrUrl = (base: string, token: string) => `${base.replace(/\/+$/, "")}/vouchers/verify/${token}`;

/** "No 00042" — the card number as printed. */
export const cardNumber = (seq: number) => `No ${String(seq).padStart(5, "0")}`;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2027-01-31" → "31 Jan 2027" (printed on the card: no day/month confusion). */
export function cardDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`;
}

/**
 * Card numbers typed for a reprint: "5, 12-15 #20" → [5, 12, 13, 14, 15, 20]. Null when something is not a number or
 * a range runs backwards; at most `max` cards.
 */
export function parseCardList(text: string, max = 5000): number[] | null {
  const out = new Set<number>();
  const parts = text.split(/[\s,;]+/).map((p) => p.replace(/^#/, "")).filter(Boolean);
  if (!parts.length) return null;
  for (const p of parts) {
    const m = /^(\d{1,6})(?:[-–](\d{1,6}))?$/.exec(p);
    if (!m) return null;
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    if (a < 1 || b < a || b - a >= max) return null;
    for (let n = a; n <= b; n++) out.add(n);
    if (out.size > max) return null;
  }
  return [...out].sort((x, y) => x - y);
}

/** "1–8, 12, 15–16" — a sorted list of card numbers as short ranges. */
export function cardRanges(seqs: number[]): string {
  const s = [...seqs].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < s.length; i++) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    out.push(i === j ? `#${s[i]}` : `#${s[i]}–${s[j]}`);
    i = j;
  }
  return out.join(", ");
}

/** A PNG or JPG picture's kind and size in pixels, from its first bytes (the upload checks it). Null for anything else. */
export function imageSize(b: Uint8Array): { kind: "png" | "jpg"; width: number; height: number } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    return { kind: "png", width: v.getUint32(16), height: v.getUint32(20) };
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 8 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const marker = b[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { kind: "jpg", width: v.getUint16(i + 7), height: v.getUint16(i + 5) };
      }
      i += 2 + v.getUint16(i + 2);
    }
  }
  return null;
}
