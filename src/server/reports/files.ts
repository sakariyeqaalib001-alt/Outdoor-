import "server-only";
import writeExcelFile from "write-excel-file/node";
import { formatBusinessDateTime, formatMonthLabel } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { csvLine, type Cell, type Column } from "@/lib/reports";
import type { Dataset } from "./data";

/**
 * CSV and XLSX files (FR-REP-04, D-26): a header with the report name, generated-at time (EAT) and the filters,
 * then the column titles and the rows. Built on the server only.
 */
export type FileHeader = { title: string; generatedAt: Date; filters: string };

/** Value for a file cell: dates in business time, months as names, numbers as numbers. */
export function fileValue(column: Column, value: Cell): string | number | null {
  if (value === null || value === undefined || value === "") return null;
  switch (column.kind) {
    case "datetime":
      return formatBusinessDateTime(new Date(String(value)));
    case "month":
      return formatMonthLabel(String(value).slice(0, 7));
    case "int":
    case "money":
    case "pct":
      return Number(value);
    default:
      return String(value);
  }
}

function headerLines(h: FileHeader): string[][] {
  return [
    [h.title],
    [t("reports.generatedAt"), formatBusinessDateTime(h.generatedAt)],
    [t("reports.filtersApplied"), h.filters],
    [],
  ];
}

/** CSV as a stream, a chunk every 500 rows (UTF-8 with BOM so Excel opens it correctly). */
export function csvStream(data: Dataset, h: FileHeader): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let i = 0;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      let head = "﻿";
      for (const line of headerLines(h)) head += csvLine(line);
      head += csvLine(data.columns.map((c) => t(c.label)));
      controller.enqueue(encoder.encode(head));
    },
    pull(controller) {
      if (i >= data.rows.length) {
        controller.close();
        return;
      }
      let chunk = "";
      for (const end = Math.min(i + 500, data.rows.length); i < end; i++) {
        const row = data.rows[i];
        chunk += csvLine(data.columns.map((c) => fileValue(c, row[c.key])));
      }
      controller.enqueue(encoder.encode(chunk));
    },
  });
}

/** One sheet: header rows, bold column titles, typed cells (numbers stay numbers). */
function sheetData(data: Dataset, h: FileHeader) {
  return [
    ...headerLines(h).map((line, n) => line.map((v) => ({ value: v, fontWeight: n === 0 ? ("bold" as const) : undefined }))),
    data.columns.map((c) => ({ value: t(c.label), fontWeight: "bold" as const })),
    ...data.rows.map((row) =>
      data.columns.map((c) => {
        const v = fileValue(c, row[c.key]);
        if (v === null) return null;
        if (typeof v === "number") return { value: v, type: Number, format: c.kind === "money" ? "#,##0.00" : "0" };
        return { value: v, type: String };
      })
    ),
  ];
}
const widths = (data: Dataset) => data.columns.map((c) => ({ width: c.kind === "text" ? 22 : 14 }));

/** XLSX workbook as bytes, one sheet. */
export async function xlsxBuffer(data: Dataset, h: FileHeader): Promise<Buffer> {
  return writeExcelFile(sheetData(data, h), { columns: widths(data), sheet: "Report" }).toBuffer();
}

/** XLSX workbook with several named sheets (Leads: Totals, Leads, Follow-ups — L4), each with the same header. */
export async function xlsxWorkbook(sheets: { name: string; data: Dataset }[], h: FileHeader): Promise<Buffer> {
  return writeExcelFile(sheets.map((s) => ({ data: sheetData(s.data, h), sheet: s.name, columns: widths(s.data) }))).toBuffer();
}
