import { describe, expect, it } from "vitest";
import { agentRows, Figures, type FigureRow } from "@/lib/dashboard";
import { t } from "@/lib/i18n";
import { incentiveFor, normalizeZaad, partMonthSalary, PAYROLL_ERRORS, sheetTotals } from "@/lib/payroll";
import type { Line } from "@/server/payroll/queries";
import { explainIncentive, payrollXlsx, sheetColumns, sheetDataset } from "@/server/payroll/sheet";

/** Phase 16 — the four pay rules (D-46) and the November sheet layout. */
describe("incentive per pay rule (same boundaries as the database)", () => {
  it("Permanent: only units above 15", () => {
    expect([14, 15, 16, 20, 25].map((u) => incentiveFor("above", 15, 5, u))).toEqual([0, 0, 5, 25, 50]);
  });
  it("Standard Hargeisa: nothing below 15, every unit from 15", () => {
    expect([5, 14, 15, 16, 17, 20, 25].map((u) => incentiveFor("all_at_threshold", 15, 5, u))).toEqual([0, 0, 75, 80, 85, 100, 125]);
  });
  it("Regional: every unit from the first", () => {
    expect([1, 3, 5, 8, 11, 12, 15, 20].map((u) => incentiveFor("all", 0, 5, u))).toEqual([5, 15, 25, 40, 55, 60, 75, 100]);
  });
  it("FTTB team: nothing below 8, every unit from 8", () => {
    expect([1, 7, 8, 12].map((u) => incentiveFor("all_at_threshold", 8, 5, u))).toEqual([0, 0, 40, 60]);
  });
  it("part month: salary ÷ 26 × working days, never above the full salary", () => {
    expect(partMonthSalary(100, 20)).toBe(76.92);
    expect(partMonthSalary(200, 15)).toBe(115.38);
    expect(partMonthSalary(100, 27)).toBe(100);
  });
  it("ZAAD numbers: 063 + 7 digits, completed from 7 or 9 digits", () => {
    expect(normalizeZaad("3033802")).toBe("0633033802");
    expect(normalizeZaad("636529220")).toBe("0636529220");
    expect(normalizeZaad("063 303 3802")).toBe("0633033802");
    expect(normalizeZaad("")).toBeNull();
    expect(() => normalizeZaad("12345")).toThrow("ZAAD_INVALID");
  });
  it("every error code has a message", () => {
    for (const key of Object.values(PAYROLL_ERRORS)) expect(t(key)).not.toBe(key);
  });
});

const line = (o: Partial<Line>): Line => ({
  id: "l", user_id: "u", line_no: 1, full_name: "Amina", group_name: "OutdoorSalesBerbera", pay_rule: "regional", incentive_mode: "all", threshold: 0,
  rate: 5, pays_salary: true, base_full: 100, days_worked: null, base_salary: 100, ftta: 6, fttb: 0, ftth: 0, lte: 0, grand_total: 6, new_units: 5,
  retention_units: 1, revenue: 150, incentive: 30, adjustments: 0, gross: 130, zaad_number: "0634991215", on_hold: false, mismatch: false,
  missing_profile: false, zaad_invalid: false, ...o,
});

describe("the sheet (November layout)", () => {
  it("columns in the sheet's order; Adjustments only when a month has them", () => {
    expect(sheetColumns(false).map((c) => t(c.label))).toEqual(
      ["No.", "Name", "Region", "FTTA", "FTTB", "FTTH", "LTE", "Grand Total", "New", "Retention", "Revenue", "Incentive", "Salary", "Gross Pay", "ZAAD NUMBER"]);
    expect(sheetColumns(true).map((c) => c.key)).toContain("adjustments");
  });

  it("totals row adds every numeric column; ZAAD numbers are never added", () => {
    const lines = [line({}), line({ id: "k", user_id: "k", full_name: "Khalid", pay_rule: "permanent", base_salary: null, incentive: 35, gross: 35, grand_total: 22, ftta: 20, ftth: 2, revenue: 655 })];
    expect(sheetTotals(lines)).toMatchObject({ grand_total: 28, incentive: 65, base_salary: 100, gross: 165, revenue: 805 });
    const data = sheetDataset(lines);
    expect(data.rows.at(-1)).toMatchObject({ full_name: "Total", zaad_number: null, gross: 165 });
  });

  it("explains each incentive in words", () => {
    expect(explainIncentive({ incentive_mode: "above", threshold: 15, rate: 5, grand_total: 22 })).toBe("22 units − 15 = 7 × $5.00");
    expect(explainIncentive({ incentive_mode: "all_at_threshold", threshold: 15, rate: 5, grand_total: 14 })).toBe("14 units — 15 not reached");
    expect(explainIncentive({ incentive_mode: "all", threshold: 0, rate: 5, grand_total: 6 })).toBe("6 units × $5.00");
  });

  it("Excel export is a real workbook", async () => {
    const xlsx = await payrollXlsx([line({})], "2026-11-01", new Date("2026-12-06T08:00:00Z"));
    expect(xlsx.subarray(0, 2).toString()).toBe("PK");
  });
});

describe("dashboard bands per person (D-46)", () => {
  it("a regional agent with 11 units is Baseline (12 / 10), a Hargeisa agent with 11 is Underperforming (20 / 15)", () => {
    const rows: FigureRow[] = [
      { bucket: "month", dim: "agent", key: "r", label: "Regional", parent: null, units: 11, revenue: "275", new_units: 11, retention_units: 0, on_hold_units: 0 },
      { bucket: "month", dim: "agent", key: "h", label: "Hargeisa", parent: null, units: 11, revenue: "275", new_units: 11, retention_units: 0, on_hold_units: 0 },
    ];
    const people = [
      { user_id: "r", full_name: "Regional", city_id: "b", team_name: null, is_team_leader: false },
      { user_id: "h", full_name: "Hargeisa", city_id: "h", team_name: null, is_team_leader: false },
    ];
    const bands = new Map([["r", { target: 12, baseline: 10 }], ["h", { target: 20, baseline: 15 }]]);
    const out = agentRows(new Figures(rows), "month", people, { targetUnits: 20, baselineUnits: 15, bands });
    expect(out.find((a) => a.id === "r")).toMatchObject({ band: "baseline", target: 12, pct: 92 });
    expect(out.find((a) => a.id === "h")).toMatchObject({ band: "under", target: 20 });
  });
});
