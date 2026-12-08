/** Date range of the survey dashboards and lists (Phase 18b). Business dates (East Africa Time), inclusive. */
export const SURVEY_PERIODS = ["all", "today", "7d", "30d", "90d", "month", "lastMonth"] as const;
export type SurveyPeriod = (typeof SURVEY_PERIODS)[number];
export type Grain = "day" | "week" | "month";

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export function surveyPeriod(value: unknown): SurveyPeriod {
  return (SURVEY_PERIODS as readonly string[]).includes(String(value)) ? (value as SurveyPeriod) : "all";
}

export function periodRange(period: SurveyPeriod, today: string): { from: string | null; to: string | null } {
  switch (period) {
    case "today": return { from: today, to: today };
    case "7d": return { from: addDays(today, -6), to: today };
    case "30d": return { from: addDays(today, -29), to: today };
    case "90d": return { from: addDays(today, -89), to: today };
    case "month": return { from: `${today.slice(0, 7)}-01`, to: today };
    case "lastMonth": {
      const first = `${today.slice(0, 7)}-01`;
      const end = addDays(first, -1);
      return { from: `${end.slice(0, 7)}-01`, to: end };
    }
    default: return { from: null, to: null };
  }
}

export function surveyGrain(value: unknown, from: string | null, firstDay: string | null, today: string): Grain {
  if (value === "day" || value === "week" || value === "month") return value;
  const start = from ?? firstDay ?? today;
  const days = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000;
  return days <= 62 ? "day" : days <= 370 ? "week" : "month";
}

/** Every bucket from start to end (so days without submissions show as 0). */
export function buckets(start: string, end: string, grain: Grain): string[] {
  const out: string[] = [];
  let d = start;
  if (grain === "week") {
    const dow = (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
    d = addDays(d, -dow);
  }
  if (grain === "month") d = `${d.slice(0, 7)}-01`;
  for (let i = 0; d <= end && i < 800; i++) {
    out.push(d);
    if (grain === "day") d = addDays(d, 1);
    else if (grain === "week") d = addDays(d, 7);
    else {
      const [y, m] = d.split("-").map(Number);
      d = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
    }
  }
  return out;
}
