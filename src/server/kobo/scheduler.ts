import { runDueSurveySyncs, koboConfigured } from "./run";

/**
 * Automatic survey sync while the app runs (D-51: every 5 minutes; T-35). Started once from src/instrumentation.ts.
 * Every minute it asks the database which projects are due (5 minutes since the last try, longer after failures);
 * hosting can instead call /api/cron/kobo-sync. Set KOBO_AUTO_SYNC=off to switch the timer off.
 */
const KEY = Symbol.for("sogasho.koboScheduler");

export function startKoboScheduler(): void {
  const g = globalThis as unknown as Record<symbol, NodeJS.Timeout | undefined>;
  if (g[KEY] || process.env.KOBO_AUTO_SYNC === "off" || !koboConfigured()) return;
  const tick = () => {
    runDueSurveySyncs().catch(() => console.error("[kobo] automatic sync round failed"));
  };
  g[KEY] = setInterval(tick, 60_000);
  g[KEY].unref?.();
  setTimeout(tick, 15_000).unref?.();
  console.log("[kobo] automatic survey sync is on (every 5 minutes)");
}
