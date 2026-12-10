import { describe, expect, it } from "vitest";
import { t } from "@/lib/i18n";
import { buildModel } from "@/lib/kobo-model";
import type { Verification } from "@/lib/kobo-verify";
import type { SubmissionRow } from "@/server/kobo/dashboard";
import { parseReportFilters, reportPayload } from "@/lib/reports";
import { exportTable } from "@/server/kobo/export";
import { SURVEY_ROW_COLUMNS, SURVEY_SUMMARY_COLUMNS, surveyRow } from "@/server/reports/surveys";

/**
 * Survey downloads with the Follow-up Team's verification columns (Phase 18c, owner request 10 Dec 2026, T-49).
 * Made-up form shaped like the city surveys; no real data.
 */
const providers = { list_name: "pr", choices: [["sogasho", "SOGASHO "], ["telesom", "Telesom"]] };
const content = (withEnumerator: boolean) => ({
  survey: [
    { type: "text", name: "Full_Name", label: ["Full Name"], $xpath: "g/Full_Name" },
    { type: "select_one", select_from_list_name: "pr", name: "if_Yes_Which_Provider", label: ["Provider"], $xpath: "g/if_Yes_Which_Provider" },
    ...(withEnumerator ? [{ type: "text", name: "submitted_by", label: ["Submitted By"], $xpath: "submitted_by" }] : []),
  ],
  choices: providers.choices.map(([name, label]) => ({ list_name: providers.list_name, name, label: [label] })),
});
const model = buildModel([{ version_uid: "v1", content: content(true) }]);
const noEnumerator = buildModel([{ version_uid: "v1", content: content(false) }]);

const row = (id: string, provider: string): SubmissionRow => ({
  id, kobo_id: 1, submitted_at: null, form_version: "v1", edits: 0, deleted_in_kobo: false, is_test: false, test_marked_at: null,
  data: { "g/Full_Name": `Test ${id}`, "g/if_Yes_Which_Provider": provider, submitted_by: "Enumerator A" },
});

const verified: Verification = {
  submission_id: "a", crm_status: "verified_active", crm_status_by: "Staff", crm_status_at: "2026-12-10T08:00:00Z",
  former_history: "former", former_by: "Staff", former_at: "2026-12-10T08:00:00Z",
  index_number: "12345678", index_by: "Staff", index_at: "2026-12-10T08:00:00Z",
  branch_id: "f1000000-0000-4000-8000-000000000001", branch_name: "Test Branch", branch_by: "Staff", branch_at: "2026-12-10T08:00:00Z",
};

const HEADS = ["CRM Verification Status", "Former SOGASHO Customer History", "Follow-up Team Index", "Assigned Branch"];

describe("survey downloads with verification columns", () => {
  const rows = [row("a", "telesom"), row("b", "sogasho"), row("c", "telesom")];
  const table = exportTable(model, rows, false, new Map([["a", verified]]));
  const at = table.head.indexOf(HEADS[0]);
  const cells = (i: number) => table.body[i].slice(at, at + 4);

  it("puts the four columns just before the Enumerator question, as on the Submissions page", () => {
    expect(table.head.slice(at, at + 4)).toEqual(HEADS);
    expect(table.head[at - 1]).toBe("Provider");
    expect(table.head[at + 4]).toBe("Submitted By");
    expect(table.body.every((r) => r.length === table.head.length)).toBe(true);
  });

  it("shows the saved values as their labels", () => {
    expect(cells(0)).toEqual(["Verified – Active", "Former SOGASHO Customer", "12345678", "Test Branch"]);
  });

  it("shows the page's defaults when nothing is saved, and — when Former History does not apply", () => {
    expect(cells(1)).toEqual(["Pending Verification", "—", null, "Unassigned"]);
    expect(cells(2)).toEqual(["Pending Verification", "Pending Verification", null, "Unassigned"]);
  });

  it("puts them after the last question when the survey has no Enumerator question", () => {
    const t = exportTable(noEnumerator, [row("a", "telesom")], false, new Map([["a", verified]]));
    const i = t.head.indexOf(HEADS[0]);
    expect(t.head[i - 1]).toBe("Provider");
    expect(t.head.slice(i, i + 4)).toEqual(HEADS);
    expect(t.head[i + 4]).toBe("Form version");
  });

  it("leaves them out of downloads without verifications (Leads), answers unchanged", () => {
    const leads = exportTable(model, rows, true);
    expect(HEADS.some((h) => leads.head.includes(h))).toBe(false);
    expect(leads.body[0]).toContain("Telesom");
    expect(leads.body[0]).toContain("Enumerator A");
  });
});

/** KoboToolbox Surveys report in Reports (T-50): its Survey filter and one submission as a report row. */
describe("KoboToolbox Surveys report", () => {
  it("keeps the Survey filter only when it names one of the five surveys", () => {
    expect(parseReportFilters("surveys", { period: "month", survey: "burco" })).toEqual({ period: "month", survey: "burco" });
    expect(parseReportFilters("surveys", { survey: "nowhere" })).toEqual({ period: "month" });
    expect(parseReportFilters("sales", { survey: "burco" }).survey).toBeUndefined();
    expect(reportPayload({ period: "year", at: "2026-12", survey: "hargeisa" })).toEqual({ period: "year", at: "2026-12-01", survey: "hargeisa" });
  });

  it("a submission row shows the answers as labels and the four verification values", () => {
    const r = surveyRow("Hargeisa Survey", model, row("a", "telesom"), verified);
    expect(r).toMatchObject({
      survey: "Hargeisa Survey", kobo_id: "1", respondent: "Test a", provider: "Telesom", enumerator: "Enumerator A",
      crm_status: "Verified – Active", former_history: "Former SOGASHO Customer", follow_up_index: "12345678", assigned_branch: "Test Branch",
    });
    const empty = surveyRow("Hargeisa Survey", model, row("b", "sogasho"), undefined);
    expect(empty).toMatchObject({ provider: "SOGASHO", crm_status: "Pending Verification", former_history: "—", follow_up_index: null, assigned_branch: "Unassigned" });
  });

  it("its columns all have wording", () => {
    for (const c of [...SURVEY_SUMMARY_COLUMNS, ...SURVEY_ROW_COLUMNS]) expect(t(c.label), c.label).not.toBe(c.label);
  });
});
