import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { NOTIFICATION_KINDS, notificationLink, notificationText } from "@/lib/notifications";

/** The kind list of the newest migration that sets notifications_kind_check (migrations run in file-name order). */
function latestKindCheck(): RegExpMatchArray | null {
  const dir = path.resolve(import.meta.dirname, "../../supabase/migrations");
  const pattern = /notifications_kind_check check \(kind in \(([^)]+)\)\)/;
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort().reverse()) {
    const match = readFileSync(path.join(dir, file), "utf8").match(pattern);
    if (match) return match;
  }
  return null;
}

describe("notifications (SDD §18)", () => {
  it("cover exactly the kinds the database allows (newest constraint)", () => {
    const check = latestKindCheck();
    const kinds = [...(check?.[1] ?? "").matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort();
    expect(kinds).toEqual([...NOTIFICATION_KINDS].sort());
  });

  it("have a readable text and a link for every kind", () => {
    for (const kind of NOTIFICATION_KINDS) {
      const text = notificationText(kind, { agent: "Ayaan", customer: "Hodan", reason: "Wrong name", rule_name: "Duplicate phone number", case_no: "7" });
      expect(text, kind).not.toMatch(/^notifications\./);
      expect(text.length).toBeGreaterThan(10);
      expect(notificationLink(kind, "abc")).toMatch(/^\//);
    }
    expect(notificationText("sale_rejected", { customer: "Hodan", reason: "Wrong name" })).toContain("Wrong name");
  });
});
