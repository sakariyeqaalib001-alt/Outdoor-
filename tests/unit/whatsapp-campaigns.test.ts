import { describe, expect, it } from "vitest";
import { whatsappErrorKey } from "@/lib/whatsapp";
import { daysToSend, eatInputToIso, insideSendingHours, isoToEatInput } from "@/lib/whatsapp-campaigns";

/** WhatsApp W4: the form's time helpers (East Africa Time) and the error messages for campaign codes. */
describe("sending time", () => {
  it("reads and writes the form's time in East Africa Time", () => {
    expect(eatInputToIso("2026-12-20T09:30")).toBe("2026-12-20T09:30:00+03:00");
    expect(eatInputToIso("")).toBeNull();
    expect(eatInputToIso("20/12/2026 09:30")).toBeNull();
    expect(isoToEatInput("2026-12-20T06:30:00Z")).toBe("2026-12-20T09:30");
    expect(isoToEatInput(null)).toBe("");
  });

  it("08:00 up to (not including) 20:00", () => {
    expect(insideSendingHours("2026-12-20T08:00")).toBe(true);
    expect(insideSendingHours("2026-12-20T19:59")).toBe(true);
    expect(insideSendingHours("2026-12-20T20:00")).toBe(false);
    expect(insideSendingHours("2026-12-20T07:59")).toBe(false);
  });

  it("days at 250 a day", () => {
    expect(daysToSend(0)).toBe(0);
    expect(daysToSend(1)).toBe(1);
    expect(daysToSend(250)).toBe(1);
    expect(daysToSend(251)).toBe(2);
  });
});

describe("campaign errors", () => {
  it("the longer code wins over its shorter start", () => {
    expect(whatsappErrorKey("WA_CAMPAIGN_TEMPLATE_STATUS")).toBe("whatsapp.campaigns.errors.templateStatus");
    expect(whatsappErrorKey("WA_CAMPAIGN_TEMPLATE")).toBe("whatsapp.campaigns.errors.template");
    expect(whatsappErrorKey("WA_CAMPAIGN_TIME_PASSED")).toBe("whatsapp.campaigns.errors.timePassed");
    expect(whatsappErrorKey("WA_CAMPAIGN_TIME")).toBe("whatsapp.campaigns.errors.time");
    expect(whatsappErrorKey("WA_CAMPAIGN_SELF")).toBe("whatsapp.campaigns.errors.self");
  });
});
