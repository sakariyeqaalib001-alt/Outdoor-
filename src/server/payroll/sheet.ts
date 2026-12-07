import "server-only";
import writeExcelFile from "write-excel-file/node";
import { formatBusinessDateTime, formatMonthLabel } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { formatUSD } from "@/lib/money";
import { sheetTotals } from "@/lib/payroll";
import type { Column, DataRow } from "@/lib/reports";
import type { Dataset } from "@/server/reports/data";
import { pdfBytes } from "@/server/reports/pdf";
import type { Adjustment, Line } from "./queries";

/**
 * The payroll sheet in the owner's November layout (D-46): No., Name, Region, FTTA, FTTB, FTTH, LTE, Grand Total, New,
 * Retention, Revenue, Incentive, Salary, Gross Pay, ZAAD NUMBER, then a totals row. An Adjustments column appears only in
 * months that have corrections from earlier months.
 */
const col = (key: string, kind: Column["kind"], label: string): Column => ({ key, kind, label: `payroll.col.${label}` as MessageKey });

export function sheetColumns(withAdjustments: boolean): Column[] {
  return [
    col("line_no", "int", "no"), col("full_name", "text", "name"), col("group_name", "text", "region"), col("ftta", "int", "ftta"),
    col("fttb", "int", "fttb"), col("ftth", "int", "ftth"), col("lte", "int", "lte"), col("grand_total", "int", "grandTotal"),
    col("new_units", "int", "new"), col("retention_units", "int", "retention"), col("revenue", "money", "revenue"),
    col("incentive", "money", "incentive"), col("base_salary", "money", "salary"),
    ...(withAdjustments ? [col("adjustments", "money", "adjustments")] : []),
    col("gross", "money", "gross"), col("zaad_number", "text", "zaad"),
  ];
}

export function sheetDataset(lines: Line[]): Dataset {
  const withAdj = lines.some((l) => l.adjustments !== 0);
  const total = sheetTotals(lines);
  const rows: DataRow[] = lines.map((l) => ({ ...l, group_name: l.group_name ?? "—" }));
  rows.push({ line_no: null, full_name: t("payroll.total"), group_name: null, ...total, zaad_number: null });
  return { columns: sheetColumns(withAdj), rows };
}

/** Excel workbook like the November sheet: title, month, generated-at, the columns, every person, totals; ZAAD as text. */
export async function payrollXlsx(lines: Line[], month: string, generatedAt: Date): Promise<Buffer> {
  const data = sheetDataset(lines);
  const last = data.rows.length - 1;
  const sheet = [
    [{ value: t("payroll.sheetTitle", { month: formatMonthLabel(month.slice(0, 7)) }), fontWeight: "bold" as const, fontSize: 14 }],
    [{ value: `${t("reports.generatedAt")}: ${formatBusinessDateTime(generatedAt)}` }],
    [],
    data.columns.map((c) => ({ value: t(c.label), fontWeight: "bold" as const, backgroundColor: "#E2E8ED", align: c.kind === "text" ? ("left" as const) : ("right" as const) })),
    ...data.rows.map((r, i) =>
      data.columns.map((c) => {
        const v = r[c.key];
        const bold = i === last ? ("bold" as const) : undefined;
        if (v === null || v === undefined || v === "") return null;
        if (c.kind === "money") return { value: Number(v), type: Number, format: '"$"#,##0.00', fontWeight: bold };
        if (c.kind === "int") return { value: Number(v), type: Number, format: "0", fontWeight: bold };
        return { value: String(v), type: String, format: "@", fontWeight: bold }; // text: ZAAD keeps its leading 0
      })
    ),
  ];
  return writeExcelFile(sheet, {
    sheet: "Payroll",
    stickyRowsCount: 4,
    columns: data.columns.map((c) => ({ width: c.key === "full_name" ? 32 : c.key === "group_name" ? 24 : c.key === "zaad_number" ? 14 : c.kind === "money" ? 12 : 7 })),
  }).toBuffer();
}

/** PDF of the whole sheet (summary). */
export async function payrollPdf(lines: Line[], month: string, generatedAt: Date): Promise<Uint8Array> {
  const title = t("payroll.sheetTitle", { month: formatMonthLabel(month.slice(0, 7)) });
  const { bytes } = await pdfBytes({ main: sheetDataset(lines) }, { title, generatedAt, filters: t("payroll.pdfFilters", { month: formatMonthLabel(month.slice(0, 7)) }) }, { boldLastMain: true });
  return bytes;
}

/** One person's payslip: the figures and how each was worked out. */
export async function payslipPdf(line: Line, adjustments: Adjustment[], month: string, generatedAt: Date): Promise<Uint8Array> {
  const monthName = formatMonthLabel(month.slice(0, 7));
  const rule = line.pay_rule ? t(`payroll.rules.${line.pay_rule}` as MessageKey) : t("payroll.noProfile");
  const rows: DataRow[] = [
    { item: t("payroll.col.name"), value: line.full_name },
    { item: t("payroll.col.region"), value: line.group_name ?? "—" },
    { item: t("payroll.col.zaad"), value: line.zaad_number ?? "—" },
    { item: t("payroll.rule"), value: rule },
    { item: t("payroll.unitsLine"), value: `FTTA ${line.ftta} · FTTB ${line.fttb} · FTTH ${line.ftth} · LTE ${line.lte} = ${line.grand_total}` },
    { item: t("payroll.customersLine"), value: `${t("payroll.col.new")} ${line.new_units} · ${t("payroll.col.retention")} ${line.retention_units}` },
    { item: t("payroll.col.revenue"), value: formatUSD(line.revenue) },
    { item: t("payroll.col.incentive"), value: `${formatUSD(line.incentive)} — ${explainIncentive(line)}` },
    { item: t("payroll.col.salary"), value: line.base_salary === null ? t("payroll.salaryElsewhere") : `${formatUSD(line.base_salary)}${line.days_worked !== null ? ` — ${t("payroll.partMonth", { full: formatUSD(line.base_full ?? 0), days: line.days_worked })}` : ""}` },
    ...adjustments.map((a) => ({ item: t("payroll.col.adjustments"), value: `${formatUSD(a.amount)} — ${a.reason}` })),
    { item: t("payroll.col.gross"), value: formatUSD(line.gross) },
  ];
  const data: Dataset = { columns: [{ key: "item", kind: "text", label: "payroll.col.item" }, { key: "value", kind: "text", label: "payroll.col.value" }], rows };
  const { bytes } = await pdfBytes({ main: data }, { title: t("payroll.payslipTitle", { month: monthName }), generatedAt, filters: `${line.full_name} · ${monthName}` }, { boldLastMain: true });
  return bytes;
}

/** "17 units ≥ 15 → 17 × $5", "22 − 15 = 7 × $5", "6 × $5", or the threshold not reached. */
export function explainIncentive(l: Pick<Line, "incentive_mode" | "threshold" | "rate" | "grand_total">): string {
  const rate = formatUSD(l.rate ?? 0);
  const n = l.grand_total;
  const thr = l.threshold ?? 0;
  switch (l.incentive_mode) {
    case "above":
      return n > thr ? t("payroll.explain.above", { n, thr, over: n - thr, rate }) : t("payroll.explain.belowAbove", { n, thr });
    case "all_at_threshold":
      return n >= thr ? t("payroll.explain.allAt", { n, thr, rate }) : t("payroll.explain.notReached", { n, thr });
    case "all":
      return t("payroll.explain.all", { n, rate });
    default:
      return t("payroll.noProfile");
  }
}
