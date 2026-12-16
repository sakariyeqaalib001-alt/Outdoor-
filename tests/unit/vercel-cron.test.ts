import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/** Vercel Cron (vercel.json): each scheduled address exists and checks CRON_SECRET. */
const config = JSON.parse(readFileSync(path.join(process.cwd(), "vercel.json"), "utf8")) as { crons: { path: string; schedule: string }[] };

describe("vercel.json timers", () => {
  it("the Kobo survey sync runs every 5 minutes", () => {
    expect(config.crons).toContainEqual({ path: "/api/cron/kobo-sync", schedule: "*/5 * * * *" });
  });

  it("every timer calls an existing /api/cron route that requires the secret", () => {
    for (const cron of config.crons) {
      expect(cron.path).toMatch(/^\/api\/cron\/[a-z-]+$/);
      const file = path.join(process.cwd(), "src/app", cron.path, "route.ts");
      expect(existsSync(file)).toBe(true);
      expect(readFileSync(file, "utf8")).toContain("CRON_SECRET");
    }
  });
});
