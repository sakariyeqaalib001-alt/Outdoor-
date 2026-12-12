import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import {
  clip, degrees, endPath, PDFDocument, popGraphicsState, pushGraphicsState, rectangle, rgb, setCharacterSpacing,
  type PDFFont, type PDFImage, type PDFPage, type RGB,
} from "pdf-lib";
import qrcode from "qrcode-generator";
import { palette } from "@/lib/brand";
import { t } from "@/lib/i18n";
import {
  A4, cardDate, cardNumber, cellOrigin, CARD_SIZES, qrUrl, sheetGrid, sheetsFor,
  type CardDesign, type CardField, type PrintLayout,
} from "@/lib/voucher-print";

/**
 * Print-ready voucher cards (V3, D-58, T-56). A4 portrait sheets at the real card size (85 × 55 mm or 3.5 × 2 in), each
 * card with its bleed, cutting marks in the margins, and — when the back is printed — a back sheet after every front
 * sheet with the columns mirrored, so a long-edge double-sided print puts each back behind its front.
 * Brand only: Signika, brand colours, the SO! logo on white (primary) or on black (reverse), the triangle pattern as a
 * side panel and never behind the logo or text. The QR code is drawn as vector squares with a 4-module quiet zone.
 */

export type PrintCard = {
  seq: number;
  code: string;
  qr_token: string;
  customer_name?: string | null;
  phone_masked?: string | null;
  city_name?: string | null;
  agent_name?: string | null;
};
export type PrintContent = { campaign_name: string; offer: string; start_date: string; expiry_date: string; qr_base_url: string | null };
export type Artwork = { bytes: Uint8Array; mime: "image/png" | "image/jpeg" };

/** The address put in preview QR codes while no web address is set (the preview says so). */
export const PREVIEW_QR_BASE = "https://qr-address-not-set.invalid";

const K = 72 / 25.4; // points per millimetre
const hex = (h: string) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
const C = {
  ink: hex(palette.gray900),
  muted: hex(palette.gray700),
  line: hex(palette.gray300),
  box: hex(palette.gray100),
  white: hex(palette.white),
  black: hex(palette.black),
  light: hex(palette.gray300),
};

type Assets = { regular: Buffer; semibold: Buffer; logo: Buffer; logoOnBlack: Buffer; pattern: Buffer };
let assets: Promise<Assets> | null = null;
function loadAssets(): Promise<Assets> {
  const root = process.cwd();
  assets ??= Promise.all([
    readFile(path.join(root, "brand/fonts/web/signika-400.woff")),
    readFile(path.join(root, "brand/fonts/web/signika-600.woff")),
    readFile(path.join(root, "brand/logo/png/primary/so-logo-primary-512.png")),
    readFile(path.join(root, "brand/logo/png/reverse/so-logo-reverse-on-black-512.png")),
    readFile(path.join(root, "brand/pattern/so-triangle-pattern-full.jpg")),
  ]).then(([regular, semibold, logo, logoOnBlack, pattern]) => ({ regular, semibold, logo, logoOnBlack, pattern }));
  return assets;
}

type Fonts = { regular: PDFFont; semibold: PDFFont };
type Images = { logo: PDFImage; logoOnBlack: PDFImage; panel: PDFImage };

/** Drawing on one card in millimetres from the card's top-left trim corner. */
class Pen {
  constructor(private page: PDFPage, private ox: number, private oy: number, readonly f: Fonts) {}
  private X = (x: number) => (this.ox + x) * K;
  private Y = (y: number) => (A4.h - this.oy - y) * K;

  rect(x: number, y: number, w: number, h: number, color: RGB) {
    this.page.drawRectangle({ x: this.X(x), y: this.Y(y + h), width: w * K, height: h * K, color });
  }
  circle(cx: number, cy: number, r: number, color: RGB) {
    this.page.drawCircle({ x: this.X(cx), y: this.Y(cy), size: r * K, color });
  }
  line(x1: number, y1: number, x2: number, y2: number, color: RGB, thickness = 0.5, dash?: number[], opacity = 1) {
    this.page.drawLine({ start: { x: this.X(x1), y: this.Y(y1) }, end: { x: this.X(x2), y: this.Y(y2) }, color, thickness, dashArray: dash, opacity });
  }
  /** An SVG path in card millimetres (filled). */
  path(d: string, color: RGB) {
    this.page.drawSvgPath(d, { x: this.X(0), y: this.Y(0), color, borderWidth: 0, scale: K });
  }
  /** Polygon from points in card millimetres. */
  poly(points: [number, number][], color: RGB) {
    this.path(points.map(([x, y], i) => `${i ? "L" : "M"} ${x} ${y}`).join(" ") + " Z", color);
  }
  image(img: PDFImage, x: number, y: number, w: number, h: number) {
    this.page.drawImage(img, { x: this.X(x), y: this.Y(y + h), width: w * K, height: h * K });
  }
  /** The image fills the box, cut to it (cover), keeping its proportions. */
  cover(img: PDFImage, x: number, y: number, w: number, h: number) {
    const s = Math.max(w / img.width, h / img.height);
    const iw = img.width * s;
    const ih = img.height * s;
    this.page.pushOperators(pushGraphicsState(), rectangle(this.X(x), this.Y(y + h), w * K, h * K), clip(), endPath());
    this.image(img, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
    this.page.pushOperators(popGraphicsState());
  }
  width(text: string, size: number, font = this.f.regular, spacing = 0) {
    return (font.widthOfTextAtSize(text, size) + spacing * Math.max(0, text.length - 1)) / K;
  }
  /** Text with its baseline at y. align: where x is (left edge, right edge or centre). */
  text(text: string, x: number, y: number, size: number, o: { font?: PDFFont; color?: RGB; align?: "left" | "right" | "center"; spacing?: number; rotate?: number } = {}) {
    const font = o.font ?? this.f.regular;
    const w = this.width(text, size, font, o.spacing ?? 0);
    const left = o.align === "right" ? x - w : o.align === "center" ? x - w / 2 : x;
    if (o.spacing) this.page.pushOperators(setCharacterSpacing(o.spacing));
    this.page.drawText(text, { x: this.X(left), y: this.Y(y), size, font, color: o.color ?? C.ink, rotate: o.rotate ? degrees(o.rotate) : undefined });
    if (o.spacing) this.page.pushOperators(setCharacterSpacing(0));
  }
  fit(text: string, size: number, maxW: number, font = this.f.regular) {
    if (this.width(text, size, font) <= maxW) return text;
    let s = text;
    while (s.length > 1 && this.width(`${s}…`, size, font) > maxW) s = s.slice(0, -1);
    return `${s.trimEnd()}…`;
  }
  wrap(text: string, size: number, maxW: number, maxLines: number, font = this.f.regular): string[] {
    const lines: string[] = [];
    let line = "";
    const words = text.split(/\s+/).filter(Boolean);
    for (let i = 0; i < words.length; i++) {
      const next = line ? `${line} ${words[i]}` : words[i];
      if (this.width(next, size, font) > maxW && line) {
        lines.push(line);
        line = words[i];
        if (lines.length === maxLines) {
          lines[maxLines - 1] = this.fit(`${lines[maxLines - 1]} ${words.slice(i).join(" ")}`, size, maxW, font);
          return lines;
        }
      } else line = next;
    }
    if (line) lines.push(this.fit(line, size, maxW, font));
    return lines.slice(0, maxLines);
  }
}

const CAP = 0.7; // cap height ÷ font size (Signika), for placing text by its top
const ptmm = (pt: number) => pt / K;
const LOGO_H = 10; // mm — the brand's minimum printed logo height
const CLEAR = 2.4; // mm — the logo's isolation area at 10 mm (1.5 × the dot height)

type CardCtx = { pen: Pen; W: number; H: number; b: number; s: number; color: RGB; design: CardDesign; card: PrintCard; content: PrintContent; img: Images };

/** The headline as big as fits in two lines (from `max` down to `min` points). */
function headline(c: CardCtx, x: number, top: number, maxW: number, max: number, min: number): number {
  const { pen } = c;
  let size = max;
  let lines = pen.wrap(c.design.headline, size, maxW, 2, pen.f.semibold);
  while (size > min && (lines.length > 2 || lines.some((l) => l.endsWith("…")))) {
    size -= 0.5;
    lines = pen.wrap(c.design.headline, size, maxW, 2, pen.f.semibold);
  }
  let y = top + ptmm(size) * CAP;
  for (const l of lines) {
    pen.text(l, x, y, size, { font: pen.f.semibold, color: c.color });
    y += ptmm(size) * 1.12;
  }
  return y - ptmm(size) * 1.12 + ptmm(size) * 0.3;
}

function description(c: CardCtx, x: number, top: number, maxW: number, bottom: number, size = 6.2) {
  if (!c.design.description) return;
  const lh = ptmm(size) * 1.25;
  const room = Math.floor((bottom - top) / lh);
  if (room < 1) return;
  let y = top + ptmm(size) * CAP + 0.6;
  for (const l of c.pen.wrap(c.design.description, size, maxW, Math.min(2, room))) {
    c.pen.text(l, x, y, size, { color: C.muted });
    y += lh;
  }
}

function fieldValue(c: CardCtx, f: CardField): string {
  const v = { name: c.card.customer_name, phone: c.card.phone_masked, city: c.card.city_name, agent: c.card.agent_name }[f];
  return v ?? "";
}

/** Write-in lines (blank cards) or the printed details (personalised), two to a row. Returns the top of the block. */
function lineFields(c: CardCtx, x0: number, x1: number, bottom: number): number {
  const fields = c.design.fields;
  if (!fields.length) return bottom;
  const rowH = 6.1;
  const rows = Math.ceil(fields.length / 2);
  const top = bottom - rows * rowH;
  const colW = (x1 - x0 - 3) / 2;
  fields.forEach((f, i) => {
    const x = x0 + (i % 2) * (colW + 3);
    const y = top + Math.floor(i / 2) * rowH;
    c.pen.text(t(`vouchers.print.card.fields.${f}`).toUpperCase(), x, y + 1.9, 4.6, { font: c.pen.f.semibold, color: C.muted, spacing: 0.3 });
    c.pen.line(x, y + 5.5, x + colW, y + 5.5, C.line, 0.5);
    const v = fieldValue(c, f);
    if (v) c.pen.text(c.pen.fit(v, 7, colW), x, y + 4.9, 7, { color: C.ink });
  });
  return top;
}

/** The white side of the ticket and artwork designs: logo, card number, campaign, headline, description, details. */
function whiteSide(c: CardCtx, x0: number, x1: number) {
  const { pen, s, H } = c;
  const logoW = (c.img.logo.width / c.img.logo.height) * LOGO_H;
  pen.image(c.img.logo, x0, s, logoW, LOGO_H);
  const rx = logoW + CLEAR;
  pen.text(cardNumber(c.card.seq), x1, s + 2.6, 7, { font: pen.f.semibold, align: "right" });
  pen.text(pen.fit(c.content.campaign_name, 5.8, x1 - x0 - rx), x1, s + 5.6, 5.8, { color: C.muted, align: "right" });
  const fieldsTop = c.design.fields.length ? lineFields(c, x0, x1, H - s) : H - s;
  const afterHead = headline(c, x0, s + LOGO_H + CLEAR, x1 - x0, 13, 8);
  description(c, x0, afterHead, x1 - x0, fieldsTop - 1.2);
  if (!c.design.fields.length) {
    pen.text(t("vouchers.print.card.validUntil", { date: cardDate(c.content.expiry_date) }), x0, H - s, 6.2, { font: pen.f.semibold, color: c.color });
  }
}

function ticketFront(c: CardCtx) {
  const { pen, W, H, b } = c;
  const band = Math.round(W * 0.21 * 10) / 10;
  pen.rect(-b, -b, band + b, H + 2 * b, c.color);
  // "VOUCHER" up the band, centred
  const word = t("vouchers.print.card.voucher").toUpperCase();
  const size = 15;
  const spacing = 1.6;
  const tw = pen.width(word, size, pen.f.semibold, spacing);
  pen.text(word, band / 2 + (ptmm(size) * CAP) / 2, H / 2 + tw / 2, size, { font: pen.f.semibold, color: C.white, spacing, rotate: 90 });
  // ticket stub: notches top and bottom, a dashed tear line
  pen.circle(band, 0, 2.4, C.white);
  pen.circle(band, H, 2.4, C.white);
  pen.line(band - 0.9, 3.6, band - 0.9, H - 3.6, C.white, 0.7, [1.1 * K, 0.9 * K], 0.85);
  whiteSide(c, band + c.s, W - c.s);
}

function artworkFront(c: CardCtx) {
  const { pen, W, H, b } = c;
  const panel = Math.round(W * 0.4 * 10) / 10;
  pen.cover(c.img.panel, -b, -b, panel + b, H + 2 * b);
  pen.rect(panel, -b, 0.8, H + 2 * b, c.color);
  whiteSide(c, panel + 0.8 + c.s, W - c.s);
}

function formFront(c: CardCtx) {
  const { pen, W, H, b, s } = c;
  const panel = Math.round(W * 0.36 * 10) / 10;
  pen.rect(-b, -b, panel + b, H + 2 * b, C.black);
  const logoW = (c.img.logoOnBlack.width / c.img.logoOnBlack.height) * LOGO_H;
  pen.image(c.img.logoOnBlack, s, s, logoW, LOGO_H);
  const word = t("vouchers.print.card.voucher").toUpperCase();
  const wy = s + LOGO_H + CLEAR + ptmm(14) * CAP;
  pen.text(word, s, wy, 14, { font: pen.f.semibold, color: C.white, spacing: 0.9 });
  pen.rect(s, wy + 1.4, 9, 0.9, c.color);
  let y = wy + 4.6;
  for (const l of pen.wrap(c.content.campaign_name, 6, panel - 2 * s, 3)) {
    if (y > H - 15) break;
    pen.text(l, s, y, 6, { color: C.light });
    y += ptmm(6) * 1.25;
  }
  // a diagonal accent across the bottom corner, clear of the logo and text
  pen.poly([[-b, H - 12.5], [-b, H - 9.6], [9.6 + b, H + b], [12.5 + b, H + b]], c.color);

  const x0 = panel + s;
  const x1 = W - s;
  pen.text(cardNumber(c.card.seq), x1, s + 2.6, 7, { font: pen.f.semibold, align: "right" });
  pen.text(t("vouchers.print.card.validUntil", { date: cardDate(c.content.expiry_date) }), x1, H - s, 5.6, { color: C.muted, align: "right" });
  const fields = c.design.fields;
  const rowH = 5.1;
  const rowsTop = H - s - 2.8 - fields.length * rowH;
  fields.forEach((f, i) => {
    const ry = rowsTop + i * rowH;
    pen.rect(x0, ry, 12.5, 4.1, c.color);
    pen.text(t(`vouchers.print.card.fields.${f}`).toUpperCase(), x0 + 6.25, ry + 2.75, 4.6, { font: pen.f.semibold, color: C.white, align: "center", spacing: 0.25 });
    pen.rect(x0 + 13.3, ry, x1 - x0 - 13.3, 4.1, C.box);
    const v = fieldValue(c, f);
    if (v) pen.text(pen.fit(v, 6.8, x1 - x0 - 15.3), x0 + 14.3, ry + 2.95, 6.8);
  });
  const afterHead = headline(c, x0, s + 4.4, x1 - x0, 12, 8);
  description(c, x0, afterHead, x1 - x0, (fields.length ? rowsTop : H - s - 3) - 1.2, 6);
}

function back(c: CardCtx, base: string) {
  const { pen, W, H, b, s } = c;
  const stripe = 2.5;
  pen.rect(-b, H - stripe, W + 2 * b, stripe + b, c.color);
  // QR code with its quiet zone (4 modules) inside the square
  const qr = qrcode(0, "M");
  qr.addData(qrUrl(base, c.card.qr_token), "Byte");
  qr.make();
  const n = qr.getModuleCount();
  const box = Math.min(23, H - stripe - 2 * s);
  const m = box / (n + 8);
  const qx = s;
  const qy = (H - stripe - box) / 2;
  // one vector path per code (runs of dark modules), so even 2,000 cards stay light
  let d = "";
  for (let r = 0; r < n; r++) {
    let run = -1;
    for (let col = 0; col <= n; col++) {
      const dark = col < n && qr.isDark(r, col);
      if (dark && run < 0) run = col;
      if (!dark && run >= 0) {
        d += `M${qx + (4 + run) * m} ${qy + (4 + r) * m}h${(col - run) * m}v${m}h${-(col - run) * m}Z`;
        run = -1;
      }
    }
  }
  pen.path(d, C.black);
  const x0 = qx + box + 1.5;
  const x1 = W - s;
  const w = x1 - x0;
  let y = qy + 4 * m + 1.8;
  pen.text(t("vouchers.print.card.code").toUpperCase(), x0, y, 5, { font: pen.f.semibold, color: C.muted, spacing: 0.5 });
  let codeSize = 12.5;
  while (codeSize > 8 && pen.width(c.card.code, codeSize, pen.f.semibold, 0.4) > w) codeSize -= 0.5;
  y += ptmm(codeSize) * CAP + 2;
  pen.text(c.card.code, x0, y, codeSize, { font: pen.f.semibold, spacing: 0.4 });
  y += 4.4;
  pen.text(pen.fit(c.content.campaign_name, 6.4, w, pen.f.semibold), x0, y, 6.4, { font: pen.f.semibold, color: c.color });
  y += 3.2;
  pen.text(t("vouchers.print.card.validRange", { from: cardDate(c.content.start_date), to: cardDate(c.content.expiry_date) }), x0, y, 6.2);
  y += 3.6;
  for (const l of pen.wrap(t("vouchers.print.card.redeem"), 5.8, w, 3)) {
    pen.text(l, x0, y, 5.8, { color: C.muted });
    y += ptmm(5.8) * 1.3;
  }
  pen.text(cardNumber(c.card.seq), x1, H - stripe - 1.4, 5.6, { color: C.muted, align: "right" });
}

export type BuildInput = {
  cards: PrintCard[];
  design: CardDesign;
  layout: PrintLayout;
  content: PrintContent;
  artwork?: Artwork | null;
  batchNo?: number | null;
  preview?: boolean;
};

/** The whole batch (or the preview sheet) as one PDF. */
export async function buildVoucherPdf(input: BuildInput): Promise<Uint8Array> {
  const { cards, design, layout, content } = input;
  const a = await loadAssets();
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(`${content.campaign_name} — ${t("vouchers.print.title")}`);
  doc.setCreator("SO! Outdoor");
  const f: Fonts = { regular: await doc.embedFont(a.regular, { subset: true }), semibold: await doc.embedFont(a.semibold, { subset: true }) };
  const panel = input.artwork
    ? input.artwork.mime === "image/png" ? await doc.embedPng(input.artwork.bytes) : await doc.embedJpg(input.artwork.bytes)
    : await doc.embedJpg(a.pattern);
  const img: Images = { logo: await doc.embedPng(a.logo), logoOnBlack: await doc.embedPng(a.logoOnBlack), panel };
  const color = hex(palette[design.color]);
  const size = CARD_SIZES[layout.size];
  const g = sheetGrid(layout);
  const base = content.qr_base_url ?? PREVIEW_QR_BASE;
  const sheets = Math.max(1, sheetsFor(cards.length, g.perSheet));

  for (let sheet = 0; sheet < sheets; sheet++) {
    const onSheet = cards.slice(sheet * g.perSheet, (sheet + 1) * g.perSheet);
    for (const side of design.back ? (["front", "back"] as const) : (["front"] as const)) {
      const page = doc.addPage([A4.w * K, A4.h * K]);
      onSheet.forEach((card, i) => {
        const o = cellOrigin(g, i, side === "back");
        const pen = new Pen(page, o.x + layout.bleed_mm, o.y + layout.bleed_mm, f);
        const c: CardCtx = { pen, W: size.w, H: size.h, b: layout.bleed_mm, s: layout.safe_mm, color, design, card, content, img };
        if (side === "back") back(c, base);
        else if (design.template === "form") formFront(c);
        else if (design.template === "artwork") artworkFront(c);
        else ticketFront(c);
      });
      if (layout.crop_marks) cropMarks(page, g, size, layout.bleed_mm);
      sheetLabel(page, f, g, t("vouchers.print.sheetLabel", {
        campaign: content.campaign_name, batch: input.batchNo ? `#${input.batchNo}` : t("vouchers.print.previewWord"),
        n: sheet + 1, total: sheets, side: t(`vouchers.print.side.${side}`),
      }));
      if (input.preview) watermark(page, f);
    }
  }
  return doc.save();
}

/** Cutting marks in the sheet margins, in line with every card edge (the trim, not the bleed). */
function cropMarks(page: PDFPage, g: ReturnType<typeof sheetGrid>, size: { w: number; h: number }, b: number) {
  const line = (x1: number, y1: number, x2: number, y2: number) =>
    page.drawLine({ start: { x: x1 * K, y: (A4.h - y1) * K }, end: { x: x2 * K, y: (A4.h - y2) * K }, thickness: 0.3, color: C.black });
  const top = g.originY;
  const bottom = g.originY + g.rows * g.cellH + (g.rows - 1) * g.gap;
  const left = g.originX;
  const right = g.originX + g.cols * g.cellW + (g.cols - 1) * g.gap;
  for (let col = 0; col < g.cols; col++) {
    const x = g.originX + col * (g.cellW + g.gap) + b;
    for (const xx of [x, x + size.w]) {
      line(xx, top - 6, xx, top - 2);
      line(xx, bottom + 2, xx, bottom + 6);
    }
  }
  for (let row = 0; row < g.rows; row++) {
    const y = g.originY + row * (g.cellH + g.gap) + b;
    for (const yy of [y, y + size.h]) {
      line(left - 6, yy, left - 2, yy);
      line(right + 2, yy, right + 6, yy);
    }
  }
}

function sheetLabel(page: PDFPage, f: Fonts, g: ReturnType<typeof sheetGrid>, text: string) {
  const room = A4.h - (g.originY + g.rows * g.cellH + (g.rows - 1) * g.gap);
  if (room < 4) return;
  const w = f.regular.widthOfTextAtSize(text, 6);
  page.drawText(text, { x: (A4.w * K - w) / 2, y: Math.min(room / 2, 3.5) * K - 2, size: 6, font: f.regular, color: C.muted });
}

function watermark(page: PDFPage, f: Fonts) {
  const word = t("vouchers.print.previewWord").toUpperCase();
  const size = 96;
  const w = f.semibold.widthOfTextAtSize(word, size);
  const cx = (A4.w * K) / 2;
  const cy = (A4.h * K) / 2;
  const r = Math.SQRT1_2;
  page.drawText(word, { x: cx - (w / 2) * r + (size * 0.35) * r, y: cy - (w / 2) * r - (size * 0.35) * r, size, font: f.semibold, color: C.light, opacity: 0.45, rotate: degrees(45) });
}
