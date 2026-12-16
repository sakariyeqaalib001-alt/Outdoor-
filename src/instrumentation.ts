/**
 * Runs once when the server starts. Starts the automatic KoboToolbox survey sync (Phase 18a, D-51, T-35) and the
 * WhatsApp campaign sender (W5, T-67) on a long-running Node.js server only — never during `next build`, and never
 * on Vercel (T-69): there the app runs in short-lived functions that are paused after each request, so a timer would
 * leave half-done syncs "Syncing…" for 15 minutes. On Vercel, Vercel Cron (vercel.json) calls /api/cron/* instead.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.VERCEL) return;
  const { startKoboScheduler } = await import("./server/kobo/scheduler");
  startKoboScheduler();
  const { startWhatsAppScheduler } = await import("./server/whatsapp/scheduler");
  startWhatsAppScheduler();
}
