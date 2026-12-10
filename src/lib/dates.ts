/**
 * Business date helpers. All business periods use East Africa Time (UTC+3) — D-24.
 * Timestamps are stored in UTC; these helpers only format or bucket them.
 * The sale month always comes from the server time (D-30), never from the device clock.
 */
export const BUSINESS_TIME_ZONE = "Africa/Mogadishu";

// Built once: creating a formatter per call made large report exports slow (Phase 15).
const BUSINESS_FORMAT = new Intl.DateTimeFormat("en-GB", {
  timeZone: BUSINESS_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function parts(date: Date): Record<string, string> {
  const formatted = BUSINESS_FORMAT.formatToParts(date);
  return Object.fromEntries(formatted.map((p) => [p.type, p.value]));
}

/** Business month key, e.g. "2026-10", for a UTC instant. */
export function businessMonth(date: Date): string {
  const p = parts(date);
  return `${p.year}-${p.month}`;
}

/** DD/MM/YYYY in business time. */
export function formatBusinessDate(date: Date): string {
  const p = parts(date);
  return `${p.day}/${p.month}/${p.year}`;
}

/** DD/MM/YYYY HH:mm in business time. */
export function formatBusinessDateTime(date: Date): string {
  const p = parts(date);
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}

const MONTH_FORMAT = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/** Month label for selectors, e.g. "October 2026". */
export function formatMonthLabel(monthKey: string): string {
  const [year, month] = monthKey.split("-").map(Number);
  return MONTH_FORMAT.format(new Date(Date.UTC(year, month - 1, 1)));
}

const MONTH_NAME = new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC" });

/** The twelve months for a Month picker: value "01"…"12" and name "January"…"December". */
export const MONTH_NAMES = Array.from({ length: 12 }, (_, i) => ({
  value: String(i + 1).padStart(2, "0"),
  name: MONTH_NAME.format(new Date(Date.UTC(2026, i, 1))),
}));

/** Year pickers run from the system's first year to 2036 (owner request), always including the current year. */
export const PICKER_FIRST_YEAR = 2026;
export const PICKER_LAST_YEAR = 2036;

/** The years a Year picker offers, oldest first, for the current month key "YYYY-MM". */
export function pickerYears(current: string): string[] {
  const year = Number(current.slice(0, 4));
  const from = Math.min(PICKER_FIRST_YEAR, year);
  const to = Math.max(PICKER_LAST_YEAR, year);
  return Array.from({ length: to - from + 1 }, (_, i) => String(from + i));
}

/**
 * A month filter's address value inside the picker's years: "YYYY-MM", or "YYYY" (All months of that year) where
 * `wholeYear` is allowed. Anything else gives `fallback` (default: the current month).
 */
export function pickedMonth(value: unknown, current: string, opts: { wholeYear?: boolean; fallback?: string } = {}): string {
  const fallback = opts.fallback ?? current;
  if (typeof value !== "string" || !/^[0-9]{4}(-(0[1-9]|1[0-2]))?$/.test(value)) return fallback;
  if (value.length === 4 && !opts.wholeYear) return fallback;
  return pickerYears(current).includes(value.slice(0, 4)) ? value : fallback;
}

/** True when a picked value is a whole year ("YYYY") rather than one month. */
export const isWholeYear = (value: string) => /^[0-9]{4}$/.test(value);

/** The month keys of a picked value, newest first, up to `current`: one month, or a year's months. */
export function monthsOfPick(value: string, current: string): string[] {
  if (!isWholeYear(value)) return [value];
  return MONTH_NAMES.map((m) => `${value}-${m.value}`).filter((k) => k <= current).reverse();
}

/** Label for a picked value: "December 2026", or "2026" for a whole year. */
export const formatPickLabel = (value: string) => (isWholeYear(value) ? value : formatMonthLabel(value));

/** "2026-10-22" (a calendar date, no time) → "22/10/2026". */
export function formatDateOnly(isoDate: string): string {
  const [year, month, day] = isoDate.split("-");
  return `${day}/${month}/${year}`;
}

/** Today's calendar date in business time, "YYYY-MM-DD". */
export function businessToday(now: Date = new Date()): string {
  const p = parts(now);
  return `${p.year}-${p.month}-${p.day}`;
}
