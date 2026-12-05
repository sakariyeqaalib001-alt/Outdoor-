import { describe, expect, it } from "vitest";
import { agentRows, bandOf, cityRows, Figures, type FigureRow } from "@/lib/dashboard";
import { t } from "@/lib/i18n";
import { DB_BAND, monthsIn, progressOf, TARGET_ERRORS, unitTargetFor } from "@/lib/targets";

/** Phase 14 — targets and bands (FR-CONF-06, FR-CONF-07, BR-19; SDD §14.5; UAT-38). */
describe("performance band (one pure function, same thresholds as the database)", () => {
  it("14 → Underperforming, 15 → Baseline, 19 → Baseline, 20 → Target met (Settings 20 / 15)", () => {
    expect([14, 15, 19, 20].map((u) => bandOf(u, 20, 15))).toEqual(["under", "baseline", "baseline", "met"]);
    expect(bandOf(0, 20, 15)).toBe("under");
  });

  it("follows the Settings values when they change", () => {
    expect(bandOf(19, 19, 14)).toBe("met");
    expect(bandOf(14, 19, 14)).toBe("baseline");
  });

  it("maps the database band names", () => {
    expect(DB_BAND).toEqual({ target_met: "met", baseline: "baseline", underperforming: "under" });
  });
});

describe("progress (target, achieved, remaining, %)", () => {
  it("computes remaining and % attained, never below zero remaining", () => {
    expect(progressOf(20, 15)).toEqual({ target: 20, achieved: 15, remaining: 5, pct: 75 });
    expect(progressOf(20, 26)).toEqual({ target: 20, achieved: 26, remaining: 0, pct: 130 });
  });

  it("a zero target is 'no target set'", () => {
    expect(progressOf(0, 7)).toEqual({ target: 0, achieved: 7, remaining: 0, pct: null });
  });

  it("counts whole months in a period", () => {
    expect(monthsIn("2026-12-01", "2026-12-31")).toBe(1);
    expect(monthsIn("2026-11-01", "2027-01-31")).toBe(3);
  });

  it("every database error code has a message", () => {
    for (const key of Object.values(TARGET_ERRORS)) expect(t(key)).not.toBe(key);
  });
});

describe("dashboard targets with personal targets (D-42)", () => {
  const people = [
    { user_id: "a", full_name: "Amina", city_id: "c1", team_name: "Team A", is_team_leader: false },
    { user_id: "b", full_name: "Bashir", city_id: "c1", team_name: "Team A", is_team_leader: false },
    { user_id: "z", full_name: "Zahra", city_id: "c1", team_name: "Team A", is_team_leader: false },
  ];
  const rows: FigureRow[] = [
    { bucket: "month", dim: "agent", key: "a", label: "Amina", parent: null, units: 15, revenue: "375", new_units: 15, retention_units: 0, on_hold_units: 0 },
    { bucket: "month", dim: "city", key: "c1", label: "Hargeisa", parent: null, units: 15, revenue: "375", new_units: 15, retention_units: 0, on_hold_units: 0 },
  ];
  const figures = new Figures(rows);
  const personal = new Map([["a", 30], ["z", 0]]);

  it("uses a person's own monthly target where set, else Settings; 0 = no target", () => {
    expect(unitTargetFor("a", personal, 20)).toBe(30);
    expect(unitTargetFor("b", personal, 20)).toBe(20);
    const agents = agentRows(figures, "month", people, { targetUnits: 20, baselineUnits: 15, personal });
    expect(agents.find((r) => r.id === "a")).toMatchObject({ target: 30, pct: 50, band: "baseline" });
    expect(agents.find((r) => r.id === "b")).toMatchObject({ target: 20, pct: 0, band: "under" });
    expect(agents.find((r) => r.id === "z")).toMatchObject({ target: null, pct: null });
  });

  it("a city's target is its people's targets added up", () => {
    const [city] = cityRows(figures, people, [{ id: "c1", name: "Hargeisa" }], {
      nationwide: true, targetApplies: true, targetUnits: 20, baselineUnits: 15, personal,
    });
    expect(city).toMatchObject({ people: 3, target: 30 + 20 + 0, pct: 30 });
  });
});
