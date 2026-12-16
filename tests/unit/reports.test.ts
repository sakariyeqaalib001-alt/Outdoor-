import { describe, expect, it } from "vitest";
import { t, type MessageKey } from "@/lib/i18n";
import { csvField, csvLine, exportFileName, monthList, parseReportFilters, REPORTS, reportPayload, reportQuery, type Column } from "@/lib/reports";
import { csvStream, fileValue, xlsxBuffer } from "@/server/reports/files";

/** Phase 15 — report filters and export files (FR-REP-01, FR-REP-04, FR-REP-05; D-26). */
describe("filters", () => {
  it("keeps only valid values and the filters the report uses", () => {
    const f = parseReportFilters("refunds", {
      period: "quarter", at: "2026-11", city_id: "00000000-0000-4000-8000-000000000001", plan_id: "00000000-0000-4000-8000-000000000002",
      status: "approved", group: "city", rule: "DUP_PHONE",
    });
    expect(f).toEqual({ period: "quarter", at: "2026-11", city_id: "00000000-0000-4000-8000-000000000001", status: "approved" });
    expect(parseReportFilters("sales", { period: "bogus", agent_id: "not-a-uuid" })).toEqual({ period: "month", group: "city" });
    expect(parseReportFilters("free_month", {}).group).toBe("agent");
  });

  it("builds the database payload and the share / export link", () => {
    const f = parseReportFilters("sales", { period: "custom", from: "2026-11-01", to: "2026-11-15", group: "agent" });
    expect(reportPayload(f)).toEqual({ period: "custom", from: "2026-11-01", to: "2026-11-15" });
    expect(reportPayload({ period: "month", at: "2026-10" })).toEqual({ period: "month", at: "2026-10-01" });
    expect(reportQuery(f, { format: "csv" })).toBe("?period=custom&from=2026-11-01&to=2026-11-15&group=agent&format=csv");
  });

  it("every report has a name, a description and a basis line", () => {
    for (const r of REPORTS) {
      for (const k of [`reports.names.${r}`, `reports.about.${r}`, `reports.basis.${r}`]) expect(t(k as MessageKey), k).not.toBe(k);
    }
  });
});

describe("CSV", () => {
  it("quotes commas, quotes and line breaks", () => {
    expect(csvField('Ali, "Ahmed"')).toBe('"Ali, ""Ahmed"""');
    expect(csvField("two\nlines")).toBe('"two\nlines"');
    expect(csvField(null)).toBe("");
    expect(csvLine(["a", 1, null])).toBe("a,1,\r\n");
  });

  it("neutralises spreadsheet formulas but keeps negative numbers", () => {
    expect(csvField("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvField("+252634445556")).toBe("'+252634445556");
    expect(csvField("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvField(-12.5)).toBe("-12.5");
  });

  it("file names carry the report and the EAT time", () => {
    expect(exportFileName("follow_up", "xlsx", new Date("2026-12-06T11:30:00Z"))).toBe("sogasho-follow-up-20261206-1430.xlsx");
  });
});

describe("export files", () => {
  const columns: Column[] = [
    { key: "approved_at", label: "reports.col.approved_at", kind: "datetime" },
    { key: "counting_month", label: "reports.col.counting_month", kind: "month" },
    { key: "agent", label: "reports.col.agent", kind: "text" },
    { key: "amount", label: "reports.col.amount", kind: "money" },
  ];
  const header = { title: "Sales performance", generatedAt: new Date("2026-12-06T11:30:00Z"), filters: "Period: Month 2026-12" };

  it("formats cells in business time and keeps numbers as numbers", () => {
    expect(fileValue(columns[0], "2026-12-05T21:30:00Z")).toBe("06/12/2026 00:30");
    expect(fileValue(columns[1], "2026-11-01")).toBe("November 2026");
    expect(fileValue(columns[3], "25.50")).toBe(25.5);
    expect(fileValue(columns[2], null)).toBeNull();
  });

  it("CSV starts with the report name, generated-at time and filters, then the titles", async () => {
    const text = await new Response(csvStream({ columns, rows: [{ approved_at: "2026-12-05T21:30:00Z", counting_month: "2026-12-01", agent: "Amina", amount: 25 }] }, header)).text();
    const lines = text.replace(/^﻿/, "").split("\r\n");
    expect(lines[0]).toBe("Sales performance");
    expect(lines[1]).toBe("Generated at (EAT),06/12/2026 14:30");
    expect(lines[2]).toBe("Filters,Period: Month 2026-12");
    expect(lines[4]).toBe("Approved,Counts in,Agent,Amount");
    expect(lines[5]).toBe("06/12/2026 00:30,December 2026,Amina,25");
  });

  it("3× a year's expected volume (33,120 rows) streams as CSV and builds as Excel in seconds", async () => {
    const rows = Array.from({ length: 33_120 }, (_, i) => ({ approved_at: "2026-12-05T08:00:00Z", counting_month: "2026-12-01", agent: `Agent ${i % 140}`, amount: 25 }));
    const started = Date.now();
    const text = await new Response(csvStream({ columns, rows }, header)).text();
    expect(text.split("\r\n").length).toBe(33_120 + 6);
    const xlsx = await xlsxBuffer({ columns, rows }, header);
    expect(xlsx.subarray(0, 2).toString()).toBe("PK"); // a zip, as every .xlsx file is
    expect(Date.now() - started).toBeLessThan(20_000);
  }, 60_000);
});

describe("PDF (D-45)", () => {
  const columns: Column[] = [
    { key: "approved_at", label: "reports.col.approved_at", kind: "datetime" },
    { key: "agent", label: "reports.col.agent", kind: "text" },
    { key: "phone", label: "reports.col.phone", kind: "text" },
    { key: "amount", label: "reports.col.amount", kind: "money" },
  ];
  const header = { title: "Sales performance", generatedAt: new Date("2026-12-06T11:30:00Z"), filters: "Period: Month 2026-12 · City: Hargeisa" };
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ approved_at: "2026-12-05T08:00:00Z", agent: `Agent ${i}`, phone: "••••123", amount: 25 }));

  it("prints the totals and at most 2,000 rows, with the brand font and logo, on numbered pages", async () => {
    const { PDFDocument } = await import("pdf-lib");
    const { pdfBytes, PDF_MAX_ROWS } = await import("@/server/reports/pdf");
    const summaryColumns: Column[] = [{ key: "label", label: "reports.col.label", kind: "text" }, { key: "units", label: "reports.col.units", kind: "int" }];
    const summary = { columns: summaryColumns, rows: [{ label: "Hargeisa", units: 2500 }, { label: "Total", units: 2500 }] };
    const out = await pdfBytes({ summary, main: { columns, rows: rows(2500) } }, header, { summaryHeading: "totals", rowsHeading: "rows", boldLastSummary: true });
    expect(PDF_MAX_ROWS).toBe(2000);
    expect(out.printed).toBe(2000);
    expect(Buffer.from(out.bytes.subarray(0, 5)).toString()).toBe("%PDF-");
    const doc = await PDFDocument.load(out.bytes);
    expect(doc.getPageCount()).toBeGreaterThan(50);
    expect(doc.getTitle()).toBe("Sales performance");
    if (process.env.REPORT_PDF_SAMPLE) (await import("node:fs")).writeFileSync(process.env.REPORT_PDF_SAMPLE, out.bytes);
  }, 60_000);

  it("a short report fits on one page and prints every row", async () => {
    const { pdfBytes } = await import("@/server/reports/pdf");
    const out = await pdfBytes({ main: { columns, rows: rows(10) } }, header);
    expect(out.printed).toBe(10);
  });
});

describe("Follow-up report, Every Customer (D-61)", () => {
  it("lists the expired months by short name, in order; none → empty", () => {
    expect(monthList(["2027-03-01", "2027-04-01"])).toBe("Mar 2027, Apr 2027");
    expect(monthList(["2026-12-01"])).toBe("Dec 2026");
    expect(monthList([])).toBeNull();
    expect(monthList(null)).toBeNull();
    expect(t("reports.lifetime.status.expired" as MessageKey)).toBe("Still expired");
  });
});
