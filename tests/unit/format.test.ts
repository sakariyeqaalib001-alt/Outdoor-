import { describe, expect, it } from "vitest";
import {
  BUSINESS_TIME_ZONE,
  businessMonth,
  businessToday,
  formatBusinessDate,
  formatDateOnly,
  formatBusinessDateTime,
  formatMonthLabel,
  formatPickLabel,
  isWholeYear,
  MONTH_NAMES,
  monthsOfPick,
  pickedMonth,
  pickerYears,
} from "@/lib/dates";
import { formatUSD } from "@/lib/money";
import { t } from "@/lib/i18n";

describe("business dates (EAT, UTC+3)", () => {
  it("uses the EAT time zone", () => {
    expect(BUSINESS_TIME_ZONE).toBe("Africa/Mogadishu");
  });

  it("puts 31 Oct 23:50 EAT in October", () => {
    expect(businessMonth(new Date("2026-10-31T20:50:00Z"))).toBe("2026-10");
  });

  it("puts 1 Nov 00:10 EAT in November (D-30 after-midnight rule)", () => {
    expect(businessMonth(new Date("2026-10-31T21:10:00Z"))).toBe("2026-11");
  });

  it("formats DD/MM/YYYY in business time", () => {
    expect(formatBusinessDate(new Date("2026-10-31T21:10:00Z"))).toBe("01/11/2026");
    expect(formatBusinessDateTime(new Date("2026-10-31T21:10:00Z"))).toBe("01/11/2026 00:10");
  });

  it("formats calendar dates and gives today's date in EAT", () => {
    expect(formatDateOnly("2026-05-18")).toBe("18/05/2026");
    expect(businessToday(new Date("2026-10-31T21:10:00Z"))).toBe("2026-11-01");
    expect(businessToday(new Date("2026-10-31T20:50:00Z"))).toBe("2026-10-31");
  });

  it("labels months", () => {
    expect(formatMonthLabel("2026-10")).toBe("October 2026");
  });
});

describe("currency", () => {
  it("formats USD with 2 decimals", () => {
    expect(formatUSD(100)).toBe("$100.00");
    expect(formatUSD(1250.5)).toBe("$1,250.50");
  });
});

describe("translations", () => {
  it("returns messages and fills values", () => {
    expect(t("nav.dashboardOverview")).toBe("Sales Overview");
    expect(t("nav.comingInPhase", { phase: 7 })).toBe("Coming in Phase 7");
  });
});

describe("month and year pickers (owner request, 10 Dec 2026)", () => {
  it("offers January to December and the years 2026 to 2036", () => {
    expect(MONTH_NAMES.map((m) => m.value)).toEqual(["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"]);
    expect(MONTH_NAMES[0].name).toBe("January");
    expect(MONTH_NAMES[11].name).toBe("December");
    expect(pickerYears("2026-12")).toEqual(["2026", "2027", "2028", "2029", "2030", "2031", "2032", "2033", "2034", "2035", "2036"]);
    expect(pickerYears("2038-03").at(-1)).toBe("2038");
  });

  it("accepts a picked month inside those years and falls back to the current month otherwise", () => {
    expect(pickedMonth("2030-05", "2026-12")).toBe("2030-05");
    expect(pickedMonth("2026-01", "2026-12")).toBe("2026-01");
    expect(pickedMonth("2037-01", "2026-12")).toBe("2026-12");
    expect(pickedMonth("2025-12", "2026-12")).toBe("2026-12");
    expect(pickedMonth("2026-13", "2026-12")).toBe("2026-12");
    expect(pickedMonth("all", "2026-12")).toBe("2026-12");
    expect(pickedMonth(["2026-05"], "2026-12")).toBe("2026-12");
    expect(pickedMonth(undefined, "2026-12")).toBe("2026-12");
    expect(pickedMonth("bad", "2026-12", { fallback: "2026-11" })).toBe("2026-11");
  });

  it("accepts All months of a year only where the page allows it", () => {
    expect(pickedMonth("2026", "2026-12")).toBe("2026-12");
    expect(pickedMonth("2026", "2026-12", { wholeYear: true })).toBe("2026");
    expect(pickedMonth("2040", "2026-12", { wholeYear: true })).toBe("2026-12");
    expect(isWholeYear("2026")).toBe(true);
    expect(isWholeYear("2026-05")).toBe(false);
    expect(formatPickLabel("2026")).toBe("2026");
    expect(formatPickLabel("2026-05")).toBe("May 2026");
  });

  it("lists a whole year's months newest first, never past the current month", () => {
    expect(monthsOfPick("2026-05", "2026-12")).toEqual(["2026-05"]);
    expect(monthsOfPick("2026", "2026-03")).toEqual(["2026-03", "2026-02", "2026-01"]);
    expect(monthsOfPick("2026", "2027-02")).toHaveLength(12);
    expect(monthsOfPick("2030", "2026-12")).toEqual([]);
  });
});
