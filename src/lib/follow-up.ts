import type { StatusKey } from "@/lib/brand";
import type { MessageKey } from "@/lib/i18n";

/** Customer follow-up (Phase 13, BRD §6.7, D-17). The database enforces every rule; this only drives the screens. */
export const FOLLOW_UP_OUTCOMES = ["active", "expire", "not_reached"] as const;
export type FollowUpOutcome = (typeof FOLLOW_UP_OUTCOMES)[number];

/** due: month still running, no outcome · not_reviewed: month ended, no outcome (FR-FUP-06) · done: outcome recorded. */
export const FOLLOW_UP_STATES = ["due", "not_reviewed", "done"] as const;
export type FollowUpState = (typeof FOLLOW_UP_STATES)[number];

export const OUTCOME_BADGE: Record<FollowUpOutcome, StatusKey> = { active: "active", expire: "expire", not_reached: "onHold" };

export function isOutcome(value: string): value is FollowUpOutcome {
  return (FOLLOW_UP_OUTCOMES as readonly string[]).includes(value);
}

/** Database error codes → messages. */
export const FOLLOW_UP_ERRORS: Record<string, MessageKey> = {
  "not allowed": "users.errors.notAllowed",
  OUTCOME_REQUIRED: "followUp.errors.outcome",
  NOTE_TOO_LONG: "followUp.errors.note",
  NOT_FOUND: "followUp.errors.notFound",
  NOT_DUE: "followUp.errors.notDue",
};

export type FollowUpCounts = { due: number; active: number; expire: number; not_reached: number; open: number; not_reviewed: number };

/** Totals of the given rows (e.g. the dashboard's rows per due month and customer type). */
export function sumCounts(rows: Partial<FollowUpCounts>[]): FollowUpCounts {
  const total: FollowUpCounts = { due: 0, active: 0, expire: 0, not_reached: 0, open: 0, not_reviewed: 0 };
  for (const r of rows) for (const k of Object.keys(total) as (keyof FollowUpCounts)[]) total[k] += Number(r[k] ?? 0);
  return total;
}

/** Completion rate (Active + Expire + Not Reached ÷ due, BRD §3 KPI), whole percent; null when nothing is due. */
export function completionRate(c: FollowUpCounts): number | null {
  if (c.due === 0) return null;
  return Math.round(((c.active + c.expire + c.not_reached) * 100) / c.due);
}
