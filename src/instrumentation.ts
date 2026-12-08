/**
 * Runs once when the server starts. Starts the automatic KoboToolbox survey sync (Phase 18a, D-51, T-35) on the
 * Node.js server only — never during `next build`.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  const { startKoboScheduler } = await import("./server/kobo/scheduler");
  startKoboScheduler();
}
