import type { MessageKey } from "@/lib/i18n";

/**
 * Payroll (Phase 16, D-46). The database calculates every line; these helpers mirror its rules so the screen can
 * explain each figure, and unit tests pin the same boundaries.
 */
export const PAY_RULES = ["permanent", "hargeisa", "regional", "fttb"] as const;
export type PayRule = (typeof PAY_RULES)[number];
export type IncentiveMode = "above" | "all_at_threshold" | "all";

export const RUN_STATUSES = ["draft", "under_review", "finalized"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

/** Incentive for a month: above = units over the threshold; all_at_threshold = every unit once reached; all = every unit. */
export function incentiveFor(mode: IncentiveMode, threshold: number, rate: number, units: number): number {
  const n = Math.max(0, units);
  const value = mode === "above" ? Math.max(0, n - threshold) * rate : mode === "all_at_threshold" ? (n >= threshold ? n * rate : 0) : n * rate;
  return Math.round(value * 100) / 100;
}

/** Part-month salary: full ÷ 26 × working days, never more than full (D-46). */
export function partMonthSalary(full: number, days: number): number {
  return Math.min(full, Math.round((full / 26) * days * 100) / 100);
}

/** ZAAD number as stored: 063 + 7 digits (7 digits and 63 + 7 digits are completed); null when empty; throws when wrong. */
export function normalizeZaad(value: string): string | null {
  const v = value.replace(/\D/g, "");
  if (!v) return null;
  if (/^063\d{7}$/.test(v)) return v;
  if (/^63\d{7}$/.test(v)) return `0${v}`;
  if (/^\d{7}$/.test(v)) return `063${v}`;
  throw new Error("ZAAD_INVALID");
}

export type SheetLine = {
  ftta: number; fttb: number; ftth: number; lte: number; grand_total: number; new_units: number; retention_units: number;
  revenue: number; incentive: number; base_salary: number | null; adjustments: number; gross: number;
};

/** The totals row of the sheet (ZAAD numbers are never added up). */
export function sheetTotals(lines: SheetLine[]) {
  const sum = (k: keyof SheetLine) => Math.round(lines.reduce((s, l) => s + Number(l[k] ?? 0), 0) * 100) / 100;
  return {
    ftta: sum("ftta"), fttb: sum("fttb"), ftth: sum("ftth"), lte: sum("lte"), grand_total: sum("grand_total"),
    new_units: sum("new_units"), retention_units: sum("retention_units"), revenue: sum("revenue"), incentive: sum("incentive"),
    base_salary: sum("base_salary"), adjustments: sum("adjustments"), gross: sum("gross"),
  };
}

/** Database error codes → messages. */
export const PAYROLL_ERRORS: Record<string, MessageKey> = {
  "not allowed": "users.errors.notAllowed",
  PAYROLL_MONTH_OPEN: "payroll.errors.monthOpen",
  PAYROLL_MONTH: "payroll.errors.month",
  PAYROLL_FINALIZED: "payroll.errors.finalized",
  PAYROLL_NOT_REVIEWED: "payroll.errors.notReviewed",
  PAYROLL_CHANGED: "payroll.errors.changed",
  PAYROLL_BLOCKED: "payroll.errors.blocked",
  ZAAD_INVALID: "payroll.errors.zaad",
  PROFILE_INVALID: "payroll.errors.profile",
  RULE_INVALID: "payroll.errors.rule",
  GROUP_INVALID: "payroll.errors.group",
  GROUP_EXISTS: "payroll.errors.groupExists",
  NOT_FOUND: "payroll.errors.notFound",
};
