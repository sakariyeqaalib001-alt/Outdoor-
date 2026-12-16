import { afterEach, describe, expect, it, vi } from "vitest";

/** T-69: the built-in timers start on a long-running server only, never on Vercel (Vercel Cron does it there). */
const kobo = vi.fn();
const whatsapp = vi.fn();
vi.mock("@/server/kobo/scheduler", () => ({ startKoboScheduler: kobo }));
vi.mock("@/server/whatsapp/scheduler", () => ({ startWhatsAppScheduler: whatsapp }));
vi.mock("../../src/server/kobo/scheduler", () => ({ startKoboScheduler: kobo }));
vi.mock("../../src/server/whatsapp/scheduler", () => ({ startWhatsAppScheduler: whatsapp }));
const { register } = await import("../../src/instrumentation");

afterEach(() => {
  vi.unstubAllEnvs();
  kobo.mockClear();
  whatsapp.mockClear();
});

describe("built-in timers", () => {
  it("start on a long-running Node.js server", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NEXT_PHASE", "");
    vi.stubEnv("VERCEL", "");
    await register();
    expect(kobo).toHaveBeenCalledTimes(1);
    expect(whatsapp).toHaveBeenCalledTimes(1);
  });

  it("never start on Vercel or during the build", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("VERCEL", "1");
    await register();
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    await register();
    expect(kobo).not.toHaveBeenCalled();
    expect(whatsapp).not.toHaveBeenCalled();
  });
});
