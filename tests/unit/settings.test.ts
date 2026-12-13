import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { t } from "@/lib/i18n";
import { formatPrefixes, parsePrefixes, parseSettingInput, SETTINGS, settingHint, settingLabel } from "@/lib/settings";

const form = (entries: [string, string][]) => {
  const data = new FormData();
  for (const [k, v] of entries) data.append(k, v);
  return data;
};

describe("settings form", () => {
  it("covers every setting seeded by the database, with a label and hint", () => {
    // Seeded in Phase 5; leave settings were added with D-48 and D-49, lead settings with D-59. Only the
    // "insert into public.app_settings … on conflict" blocks are read (the lead migration also inserts permissions).
    const migration = ["20261022090000_master_data.sql", "20261211090000_sick_leave.sql", "20261212090000_leave_options.sql", "20261225090000_leads.sql"]
      .map((f) => readFileSync(path.resolve(import.meta.dirname, "../../supabase/migrations", f), "utf8"))
      .flatMap((sql) => [...sql.matchAll(/insert into public\.app_settings[\s\S]*?on conflict \(key\) do nothing/g)].map((m) => m[0]))
      .join("\n");
    const seeded = [...migration.matchAll(/^\s*\('([a-z_]+)',\s+'/gm)].map((m) => m[1]);
    expect(seeded.sort()).toEqual(SETTINGS.map((s) => s.key).sort());
    for (const s of SETTINGS) {
      expect(t(settingLabel(s.key))).not.toBe(settingLabel(s.key));
      expect(t(settingHint(s.key))).not.toBe(settingHint(s.key));
    }
  });

  it("reads mobile prefixes typed in any common form", () => {
    expect(parsePrefixes("063, 065")).toEqual(["63", "65"]);
    expect(parsePrefixes("63 65 63")).toEqual(["63", "65"]);
    expect(parsePrefixes("+25263")).toEqual(["63"]);
    expect(parsePrefixes("")).toEqual([]);
    expect(parsePrefixes("0634")).toBeUndefined();
    expect(parsePrefixes("6a")).toBeUndefined();
    expect(formatPrefixes(["63", "65"])).toBe("063, 065");
  });

  it("turns form input into the stored value", () => {
    expect(parseSettingInput("payroll_cutoff_day", form([["value", "4"]]))).toBe(4);
    expect(parseSettingInput("payroll_cutoff_day", form([["value", "4.5"]]))).toBeUndefined();
    expect(parseSettingInput("temp_base_salary", form([["value", "120.50"]]))).toBe(120.5);
    expect(parseSettingInput("temp_base_salary", form([["value", "12.345"]]))).toBeUndefined();
    expect(parseSettingInput("week_start_day", form([["value", "saturday"]]))).toBe("saturday");
    expect(parseSettingInput("week_start_day", form([["value", "funday"]]))).toBeUndefined();
    expect(parseSettingInput("weekend_days", form([["value", "saturday"], ["value", "friday"]]))).toEqual(["saturday", "friday"]);
    expect(parseSettingInput("weekend_days", form([]))).toEqual([]);
    expect(parseSettingInput("otp_enabled", form([["value", "true"]]))).toBe(true);
    expect(parseSettingInput("otp_enabled", form([]))).toBe(false);
  });
});
