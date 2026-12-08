import "server-only";
import writeExcelFile from "write-excel-file/node";
import { formatBusinessDateTime } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { formatPhone, offerTag, roleOf, type SurveyModel } from "@/lib/kobo-model";
import { csvLine } from "@/lib/reports";
import type { SubmissionRow } from "./dashboard";

/**
 * Survey exports (Phase 18b): one row per submission, one column per question of the latest form version (answers as
 * labels, phone numbers with their 0), plus submission time, Kobo id and flags. Text cells that look like formulas are
 * neutralised in CSV (csvLine) and written as text in Excel.
 */
type Cell = string | number | null;

function answer(model: SurveyModel, path: string, value: unknown): Cell {
  if (value === null || value === undefined || value === "") return null;
  const field = model.fields.find((f) => f.path === path);
  if (field && roleOf(field) === "phone") return formatPhone(value);
  if (field?.type === "geopoint") return String(value).split(" ").slice(0, 2).join(", ");
  if (field && field.choices.length) {
    const labels = new Map(field.choices.map((c) => [c.name, c.label]));
    return String(value).split(" ").map((v) => labels.get(v) ?? v).join(", ");
  }
  return typeof value === "number" ? value : String(value);
}

export function exportTable(model: SurveyModel, rows: SubmissionRow[], leads: boolean): { head: string[]; body: Cell[][] } {
  const fields = model.fields.filter((f) => !["start", "end"].includes(f.type));
  const withTag = leads && Boolean(model.roles.offer);
  const head = [
    t("surveys.list.submitted"), t("surveys.export.koboId"), ...(withTag ? [t("surveys.list.lead")] : []), ...fields.map((f) => f.label),
    t("surveys.export.version"), t("surveys.list.test"), t("surveys.list.deleted"),
  ];
  const body = rows.map((s) => {
    const tag = withTag ? offerTag(model, s.data) : null;
    return [
      s.submitted_at ? formatBusinessDateTime(new Date(s.submitted_at)) : null,
      s.kobo_id,
      ...(withTag ? [tag ? t(`surveys.leads.tag.${tag}`) : null] : []),
      ...fields.map((f) => answer(model, f.path, s.data[f.path])),
      s.form_version,
      s.is_test ? t("surveys.yes") : null,
      s.deleted_in_kobo ? t("surveys.yes") : null,
    ];
  });
  return { head, body };
}

export function surveyCsv(title: string, filters: string, table: { head: string[]; body: Cell[][] }, at: Date): string {
  let out = "\uFEFF";
  out += csvLine([title]);
  out += csvLine([t("reports.generatedAt"), formatBusinessDateTime(at)]);
  out += csvLine([t("reports.filtersApplied"), filters]);
  out += csvLine([]);
  out += csvLine(table.head);
  for (const row of table.body) out += csvLine(row);
  return out;
}

export async function surveyXlsx(title: string, filters: string, table: { head: string[]; body: Cell[][] }, at: Date): Promise<Buffer> {
  const sheet = [
    [{ value: title, fontWeight: "bold" as const }],
    [{ value: t("reports.generatedAt") }, { value: formatBusinessDateTime(at) }],
    [{ value: t("reports.filtersApplied") }, { value: filters }],
    [],
    table.head.map((h) => ({ value: h, fontWeight: "bold" as const })),
    ...table.body.map((row) => row.map((v) => (v === null ? null : typeof v === "number" ? { value: v, type: Number } : { value: v, type: String }))),
  ];
  return writeExcelFile(sheet, { columns: table.head.map(() => ({ width: 20 })), sheet: "Survey" }).toBuffer();
}
