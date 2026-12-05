import type { Band } from "@/lib/dashboard";
import type { MessageKey } from "@/lib/i18n";

/** Targets and performance bands (Phase 14, BRD FR-CONF-02/04/06/07). The database enforces every rule. */
export const TARGET_KPIS = ["units", "revenue", "retention_units"] as const;
export type TargetKpi = (typeof TARGET_KPIS)[number];

export const TARGET_SCOPES = ["agent", "team"] as const;
export type TargetScope = (typeof TARGET_SCOPES)[number];

/** Band names stored by the database (and in monthly_rankings from Phase 16) → the dashboard's Band. */
export const DB_BAND: Record<string, Band> = { target_met: "met", baseline: "baseline", underperforming: "under" };

export type Progress = { target: number; achieved: number; remaining: number; pct: number | null };

/** Target, achieved, remaining and % attained (SDD §14.5). A zero target is "no target set" (pct null). */
export function progressOf(target: number, achieved: number): Progress {
  if (!(target > 0)) return { target: 0, achieved, remaining: 0, pct: null };
  return { target, achieved, remaining: Math.max(0, target - achieved), pct: Math.round((achieved / target) * 100) };
}

/** A person's monthly units target on the dashboard (D-42): their own one-month target where set, else Settings. */
export function unitTargetFor(userId: string, personal: ReadonlyMap<string, number>, settingsTarget: number): number {
  return personal.has(userId) ? personal.get(userId)! : settingsTarget;
}

/** "2026-12-01" … "2026-12-31" → number of whole months (1 for a single month). */
export function monthsIn(periodStart: string, periodEnd: string): number {
  const [y1, m1] = periodStart.split("-").map(Number);
  const [y2, m2] = periodEnd.split("-").map(Number);
  return (y2 - y1) * 12 + (m2 - m1) + 1;
}

/** Database error codes → messages. */
export const TARGET_ERRORS: Record<string, MessageKey> = {
  "not allowed": "users.errors.notAllowed",
  TARGET_OVERLAP: "targets.errors.overlap",
  TARGET_PERIOD: "targets.errors.period",
  TARGET_VALUE: "targets.errors.value",
  TARGET_KPI: "targets.errors.kpi",
  TARGET_OWNER: "targets.errors.owner",
  TARGET_INVALID: "targets.errors.invalid",
  NOT_FOUND: "targets.errors.notFound",
};
