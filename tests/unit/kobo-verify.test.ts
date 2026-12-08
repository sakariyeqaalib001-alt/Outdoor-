import { describe, expect, it } from "vitest";
import { buildModel } from "@/lib/kobo-model";
import { usesCompetitor, validVerifyValue } from "@/lib/kobo-verify";

/** Phase 18c — CRM verification rules (D-54). Made-up form shaped like the city surveys. */
const model = buildModel([{
  version_uid: "v1",
  content: {
    survey: [{ type: "select_one", select_from_list_name: "pr", name: "if_Yes_Which_Provider", label: ["Provider"], $xpath: "g/if_Yes_Which_Provider" }],
    choices: [["sogasho", "SOGASHO "], ["telesom", "Telesom"], ["bluekom", "Bluekom"], ["soltelco", "Soltelco"]].map(([name, label]) => ({ list_name: "pr", name, label: [label] })),
  },
}]);

describe("CRM verification", () => {
  it("Former SOGASHO Customer History applies only to customers using a competitor", () => {
    expect(["telesom", "bluekom", "soltelco"].map((p) => usesCompetitor(model, { "g/if_Yes_Which_Provider": p }))).toEqual([true, true, true]);
    expect(usesCompetitor(model, { "g/if_Yes_Which_Provider": "sogasho" })).toBe(false);
    expect(usesCompetitor(model, {})).toBe(false);
  });

  it("accepts only the agreed values", () => {
    expect(validVerifyValue("crm_status", "verified_active")).toBe(true);
    expect(validVerifyValue("crm_status", "")).toBe(true);
    expect(validVerifyValue("crm_status", "active")).toBe(false);
    expect(validVerifyValue("former_history", "never")).toBe(true);
    expect(validVerifyValue("index_number", "12345678")).toBe(true);
    expect(validVerifyValue("index_number", "1234567")).toBe(false);
    expect(validVerifyValue("branch", "f1000000-0000-4000-8000-000000000001")).toBe(true);
    expect(validVerifyValue("branch", "Hargeisa")).toBe(false);
  });
});
