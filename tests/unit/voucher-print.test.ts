import { writeFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import {
  cardDate, cardNumber, cardRanges, cellOrigin, imageSize, parseCardList, qrUrl, sheetGrid, sheetsFor, type CardDesign, type PrintLayout,
} from "@/lib/voucher-print";
import { buildVoucherPdf, type PrintCard } from "@/server/vouchers/card-pdf";

/** Voucher Design & Print (V3, T-56): the sheet arithmetic and the PDF. Made-up data only. */
const ISO: PrintLayout = { size: "iso", bleed_mm: 3, safe_mm: 3, gap_mm: 4, crop_marks: true };
const MM = 72 / 25.4;

describe("sheet layout", () => {
  it("fits 8 standard cards with bleed and cutting marks on A4, 10 without bleed", () => {
    const g = sheetGrid(ISO);
    expect([g.cols, g.rows, g.perSheet]).toEqual([2, 4, 8]);
    expect(g.cellW).toBe(91);
    expect(g.originX).toBeCloseTo((210 - (2 * 91 + 4)) / 2);
    expect(sheetGrid({ ...ISO, bleed_mm: 0, gap_mm: 0, crop_marks: false }).perSheet).toBe(10);
    expect(sheetGrid({ ...ISO, size: "us" }).perSheet).toBe(8);
    // the cards and their marks stay on the sheet
    expect(g.originX).toBeGreaterThanOrEqual(g.margin);
    expect(g.originY).toBeGreaterThanOrEqual(g.margin);
  });

  it("mirrors the columns on the back so each back lands behind its front", () => {
    const g = sheetGrid(ISO);
    const front = cellOrigin(g, 0);
    const back = cellOrigin(g, 0, true);
    expect(back.y).toBe(front.y);
    // a long-edge flip turns x into (210 − x − width)
    expect(back.x).toBeCloseTo(210 - front.x - g.cellW);
    expect(cellOrigin(g, 3)).toEqual({ x: g.originX + g.cellW + 4, y: g.originY + g.cellH + 4 });
    expect(sheetsFor(17, 8)).toBe(3);
  });

  it("reads card lists, writes ranges, dates and numbers", () => {
    expect(parseCardList("5, 12-15 #20")).toEqual([5, 12, 13, 14, 15, 20]);
    expect(parseCardList("3–1")).toBeNull();
    expect(parseCardList("five")).toBeNull();
    expect(parseCardList("")).toBeNull();
    expect(cardRanges([3, 1, 2, 7, 9, 10])).toBe("#1–3, #7, #9–10");
    expect(cardDate("2027-01-31")).toBe("31 Jan 2027");
    expect(cardNumber(42)).toBe("No 00042");
    expect(qrUrl("https://outdoor.example.com/", "ab12")).toBe("https://outdoor.example.com/vouchers/verify/ab12");
  });

  it("reads a picture's size from its first bytes", () => {
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    new DataView(png.buffer).setUint32(16, 640);
    new DataView(png.buffer).setUint32(20, 480);
    expect(imageSize(png)).toEqual({ kind: "png", width: 640, height: 480 });
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0, 0, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xe0, 0x02, 0x80]);
    expect(imageSize(jpg)).toEqual({ kind: "jpg", width: 640, height: 480 });
    expect(imageSize(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});

const cards: PrintCard[] = Array.from({ length: 9 }, (_, i) => ({
  seq: i + 1,
  code: `SG-ABCDE-${"FGHJK".slice(0, 4)}${(i % 8) + 2}`,
  qr_token: `${i}`.padStart(32, "a"),
  customer_name: i % 2 ? "Amina Test Customer" : null,
  phone_masked: i % 2 ? "063 ••• 3456" : null,
  city_name: i % 2 ? "Hargeisa" : null,
  agent_name: i % 2 ? "Test Agent" : null,
}));
const content = { campaign_name: "Ramadan Promotion 2027", offer: "Pay 2 Months, Get 1 Month Free", start_date: "2027-02-01", expiry_date: "2027-03-31", qr_base_url: "https://outdoor.example.com" };
const design = (template: CardDesign["template"], fields: CardDesign["fields"] = ["name", "phone", "city", "agent"]): CardDesign => ({
  template, color: "green900", fields, headline: "Pay 2 months, get 1 month free", description: "Bring this card to any SO! branch with your phone.", back: true,
});

describe("voucher PDF", () => {
  it("makes A4 pages at the real size: a front and a back for each sheet", async () => {
    for (const template of ["ticket", "form", "artwork"] as const) {
      const bytes = await buildVoucherPdf({ cards, design: design(template), layout: ISO, content, batchNo: 7 });
      const doc = await PDFDocument.load(bytes);
      expect(doc.getPageCount()).toBe(4); // 9 cards → 2 sheets × (front + back)
      const { width, height } = doc.getPage(0).getSize();
      expect(width / MM).toBeCloseTo(210, 1);
      expect(height / MM).toBeCloseTo(297, 1);
      if (process.env.VOUCHER_PDF_OUT) await writeFile(path.join(process.env.VOUCHER_PDF_OUT, `cards-${template}.pdf`), bytes);
    }
  });

  it("front only, US size, no fields, preview", async () => {
    const bytes = await buildVoucherPdf({
      cards: cards.slice(0, 3), design: { ...design("ticket", []), back: false }, layout: { ...ISO, size: "us", crop_marks: false }, content, preview: true,
    });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
    if (process.env.VOUCHER_PDF_OUT) await writeFile(path.join(process.env.VOUCHER_PDF_OUT, "cards-preview-us.pdf"), bytes);
  });
});
