import { describe, expect, it } from "vitest";
import { completionRate, FOLLOW_UP_ERRORS, FOLLOW_UP_OUTCOMES, isOutcome, OUTCOME_BADGE, sumCounts } from "@/lib/follow-up";
import { statusColors } from "@/lib/brand";
import { t, type MessageKey } from "@/lib/i18n";

/** Phase 13 — follow-up helpers (BRD §6.7, §3 KPI follow-up completion rate). */
describe("follow-up outcomes", () => {
  it("are exactly Active, Expire and Not Reached (FR-FUP-03), each with a label, a hint and a brand status colour", () => {
    expect([...FOLLOW_UP_OUTCOMES]).toEqual(["active", "expire", "not_reached"]);
    for (const o of FOLLOW_UP_OUTCOMES) {
      expect(t(`followUp.outcomes.${o}` as MessageKey)).not.toContain("followUp.");
      expect(t(`followUp.outcomeHints.${o}` as MessageKey)).not.toContain("followUp.");
      expect(statusColors[OUTCOME_BADGE[o]]).toBeDefined();
    }
    expect(isOutcome("active")).toBe(true);
    expect(isOutcome("not_reviewed")).toBe(false);
  });

  it("every database error code has a message", () => {
    for (const key of Object.values(FOLLOW_UP_ERRORS)) expect(t(key)).not.toBe(key);
  });
});

describe("counts and completion rate", () => {
  it("adds up rows (e.g. New and Retention) and rates completion as recorded ÷ due", () => {
    const total = sumCounts([
      { due: 10, active: 4, expire: 2, not_reached: 1, open: 3, not_reviewed: 0 },
      { due: 5, active: 1, expire: 0, not_reached: 1, open: 0, not_reviewed: 3 },
    ]);
    expect(total).toEqual({ due: 15, active: 5, expire: 2, not_reached: 2, open: 3, not_reviewed: 3 });
    expect(completionRate(total)).toBe(60);
  });

  it("has no rate when nothing is due", () => {
    expect(completionRate(sumCounts([]))).toBeNull();
  });
});
