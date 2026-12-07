import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import { formatMonthLabel, formatBusinessDateTime } from "@/lib/dates";
import { palette } from "@/lib/brand";
import { t } from "@/lib/i18n";
import { formatUSD } from "@/lib/money";
import type { Cell, Column } from "@/lib/reports";
import type { Dataset } from "./data";
import type { FileHeader } from "./files";

/**
 * Report PDF (D-45): landscape A4, SO! logo on white, Signika, report name (lowercase, brand rule), generated-at time
 * (EAT) and filters, the totals table, then at most PDF_MAX_ROWS rows; page numbers on every page.
 * Brand assets are read from brand/ (kept in the server bundle by outputFileTracingIncludes in next.config.ts).
 */
export const PDF_MAX_ROWS = 2000;

const PAGE_W = 841.89;
const PAGE_H = 595.28;
const MARGIN = 32;
const ROW_H = 14;
const SIZE = 7.5;

const hex = (h: string) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
const TEXT = hex(palette.gray900);
const MUTED = hex(palette.gray700);
const LINE = hex(palette.gray200);
const HEAD_FILL = hex(palette.gray100);
const TITLE = hex(palette.green900);

let assets: Promise<{ regular: Buffer; semibold: Buffer; logo: Buffer }> | null = null;
function loadAssets() {
  const root = process.cwd();
  assets ??= Promise.all([
    readFile(path.join(root, "brand/fonts/web/signika-400.woff")),
    readFile(path.join(root, "brand/fonts/web/signika-600.woff")),
    readFile(path.join(root, "brand/logo/png/primary/so-logo-primary-256.png")),
  ]).then(([regular, semibold, logo]) => ({ regular, semibold, logo }));
  return assets;
}

function display(c: Column, v: Cell): string {
  if (v === null || v === undefined || v === "") return "—";
  switch (c.kind) {
    case "datetime":
      return formatBusinessDateTime(new Date(String(v)));
    case "month":
      return formatMonthLabel(String(v).slice(0, 7));
    case "money":
      return formatUSD(Number(v));
    case "pct":
      return `${v}%`;
    case "int":
      return Number(v).toLocaleString("en-US");
    default:
      return String(v).replace(/\s+/g, " ");
  }
}

const numeric = (c: Column) => c.kind === "int" || c.kind === "money" || c.kind === "pct";

/** Cut text to fit a width, ending with an ellipsis. */
function fit(text: string, font: PDFFont, size: number, width: number): string {
  if (font.widthOfTextAtSize(text, size) <= width) return text;
  let s = text;
  while (s.length > 1 && font.widthOfTextAtSize(`${s}…`, size) > width) s = s.slice(0, -1);
  return `${s}…`;
}

/** Wrap text into lines no wider than width. */
function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) > width && line) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

type Ctx = { doc: PDFDocument; page: PDFPage; y: number; regular: PDFFont; semibold: PDFFont; logo: PDFImage; title: string };

function newPage(ctx: Ctx) {
  ctx.page = ctx.doc.addPage([PAGE_W, PAGE_H]);
  ctx.y = PAGE_H - MARGIN;
}

/** Column widths from the titles and the values (first 300 rows), scaled to the page width. */
function widths(data: Dataset, regular: PDFFont, semibold: PDFFont): number[] {
  const avail = PAGE_W - 2 * MARGIN;
  const sample = data.rows.slice(0, 300);
  const want = data.columns.map((c) => {
    const head = semibold.widthOfTextAtSize(t(c.label), SIZE);
    const body = Math.max(0, ...sample.map((r) => regular.widthOfTextAtSize(display(c, r[c.key]), SIZE)));
    return Math.min(Math.max(head, body, 28) + 8, numeric(c) ? 80 : 170);
  });
  const total = want.reduce((a, b) => a + b, 0);
  return want.map((w) => (w * avail) / total);
}

function drawRow(ctx: Ctx, cols: Column[], w: number[], cells: string[], opts: { head?: boolean; bold?: boolean }) {
  const font = opts.head || opts.bold ? ctx.semibold : ctx.regular;
  if (opts.head) ctx.page.drawRectangle({ x: MARGIN, y: ctx.y - ROW_H, width: PAGE_W - 2 * MARGIN, height: ROW_H, color: HEAD_FILL });
  let x = MARGIN;
  cols.forEach((c, i) => {
    const text = fit(cells[i], font, SIZE, w[i] - 6);
    const tw = font.widthOfTextAtSize(text, SIZE);
    const tx = numeric(c) ? x + w[i] - 3 - tw : x + 3;
    ctx.page.drawText(text, { x: tx, y: ctx.y - ROW_H + 4, size: SIZE, font, color: opts.head ? MUTED : TEXT });
    x += w[i];
  });
  ctx.page.drawLine({ start: { x: MARGIN, y: ctx.y - ROW_H }, end: { x: PAGE_W - MARGIN, y: ctx.y - ROW_H }, thickness: 0.5, color: LINE });
  ctx.y -= ROW_H;
}

function drawTable(ctx: Ctx, data: Dataset, rows: Dataset["rows"], opts: { heading?: string; boldLast?: boolean }) {
  const w = widths(data, ctx.regular, ctx.semibold);
  const head = data.columns.map((c) => t(c.label));
  const ensure = (needed: number, repeatHead: boolean) => {
    if (ctx.y - needed < MARGIN + 16) {
      newPage(ctx);
      if (repeatHead) drawRow(ctx, data.columns, w, head, { head: true });
    }
  };
  if (opts.heading) {
    ensure(ROW_H * 3, false);
    ctx.page.drawText(opts.heading, { x: MARGIN, y: ctx.y - 11, size: 10, font: ctx.semibold, color: TEXT });
    ctx.y -= 18;
  }
  ensure(ROW_H * 2, false);
  drawRow(ctx, data.columns, w, head, { head: true });
  if (rows.length === 0) {
    ctx.page.drawText(t("reports.empty"), { x: MARGIN + 3, y: ctx.y - ROW_H + 4, size: SIZE, font: ctx.regular, color: MUTED });
    ctx.y -= ROW_H;
  }
  rows.forEach((r, i) => {
    ensure(ROW_H, true);
    drawRow(ctx, data.columns, w, data.columns.map((c) => display(c, r[c.key])), { bold: opts.boldLast && i === rows.length - 1 });
  });
  ctx.y -= 12;
}

/** The report as PDF bytes. `rows` in the log = the rows actually printed (at most PDF_MAX_ROWS). */
export async function pdfBytes(
  data: { main: Dataset; summary?: Dataset },
  h: FileHeader,
  opts: { summaryHeading?: string; rowsHeading?: string; boldLastSummary?: boolean; boldLastMain?: boolean } = {}
): Promise<{ bytes: Uint8Array; printed: number }> {
  const a = await loadAssets();
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(h.title);
  doc.setCreator("SO! Outdoor");
  const ctx: Ctx = {
    doc,
    page: doc.addPage([PAGE_W, PAGE_H]),
    y: PAGE_H - MARGIN,
    regular: await doc.embedFont(a.regular, { subset: true }),
    semibold: await doc.embedFont(a.semibold, { subset: true }),
    logo: await doc.embedPng(a.logo),
    title: h.title,
  };

  // Header: logo on white (≥ 10 mm high, with clear space), title, generated-at and filters.
  const logoH = 34;
  const logoW = (ctx.logo.width / ctx.logo.height) * logoH;
  ctx.page.drawImage(ctx.logo, { x: MARGIN, y: ctx.y - logoH, width: logoW, height: logoH });
  const tx = MARGIN + logoW + 24;
  ctx.page.drawText(h.title.toLowerCase(), { x: tx, y: ctx.y - 16, size: 16, font: ctx.semibold, color: TITLE });
  ctx.page.drawText(`${t("reports.generatedAt")}: ${formatBusinessDateTime(h.generatedAt)}`, { x: tx, y: ctx.y - 30, size: 8, font: ctx.regular, color: MUTED });
  ctx.y -= logoH + 10;
  for (const line of wrap(`${t("reports.filtersApplied")}: ${h.filters}`, ctx.regular, 8, PAGE_W - 2 * MARGIN)) {
    ctx.page.drawText(line, { x: MARGIN, y: ctx.y - 8, size: 8, font: ctx.regular, color: MUTED });
    ctx.y -= 11;
  }
  ctx.y -= 10;

  if (data.summary) drawTable(ctx, data.summary, data.summary.rows, { heading: opts.summaryHeading, boldLast: opts.boldLastSummary });
  const printed = Math.min(data.main.rows.length, PDF_MAX_ROWS);
  drawTable(ctx, data.main, data.main.rows.slice(0, printed), { heading: data.summary ? opts.rowsHeading : undefined, boldLast: opts.boldLastMain && printed === data.main.rows.length });
  if (data.main.rows.length > printed) {
    if (ctx.y < MARGIN + 30) newPage(ctx);
    ctx.page.drawText(t("reports.pdfCapped", { n: PDF_MAX_ROWS.toLocaleString("en-US"), total: data.main.rows.length.toLocaleString("en-US") }), {
      x: MARGIN, y: ctx.y - 8, size: 8, font: ctx.semibold, color: TEXT,
    });
  }

  // Footer on every page: report name and page x of y.
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    const label = t("reports.pageOf", { n: i + 1, total: pages.length });
    p.drawText(fit(h.title, ctx.regular, 7, 400), { x: MARGIN, y: 16, size: 7, font: ctx.regular, color: MUTED });
    p.drawText(label, { x: PAGE_W - MARGIN - ctx.regular.widthOfTextAtSize(label, 7), y: 16, size: 7, font: ctx.regular, color: MUTED });
  });
  return { bytes: await doc.save(), printed };
}
