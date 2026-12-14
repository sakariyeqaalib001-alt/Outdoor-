import { metaReady } from "./meta";
import { runSender } from "./sender";

/**
 * The WhatsApp sender every minute while the app runs (W5, T-67). Started once from src/instrumentation.ts, only where
 * the Meta keys are set (never on the training site). Hosting can instead call /api/cron/whatsapp-send.
 * Set WHATSAPP_AUTO_SEND=off to switch the timer off.
 */
const KEY = Symbol.for("sogasho.whatsappScheduler");

export function startWhatsAppScheduler(): void {
  const g = globalThis as unknown as Record<symbol, NodeJS.Timeout | undefined>;
  if (g[KEY] || process.env.WHATSAPP_AUTO_SEND === "off" || !metaReady()) return;
  const tick = () => {
    runSender().catch(() => console.error("[whatsapp] sender round failed"));
  };
  g[KEY] = setInterval(tick, 60_000);
  g[KEY].unref?.();
  console.log("[whatsapp] campaign sender is on (every minute)");
}
