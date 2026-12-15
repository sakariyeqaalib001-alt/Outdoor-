import { describe, expect, it, vi } from "vitest";
import { hoursLeft } from "@/lib/whatsapp-inbox";

/** WhatsApp W6: the 24-hour reply window and the media route's access check. */
const rpc = vi.fn(async () => ({ data: null, error: null }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: vi.fn(async () => ({ rpc })) }));
vi.mock("@/server/whatsapp/meta", () => ({ fetchMedia: vi.fn(async () => ({ ok: true, body: new ArrayBuffer(3), mime: "text/html" })) }));
const { GET: media } = await import("@/app/api/whatsapp/media/[id]/route");

describe("the 24-hour window", () => {
  it("whole hours left, at least 1 while open, 0 when closed", () => {
    const now = Date.parse("2026-12-15T10:00:00Z");
    expect(hoursLeft("2026-12-15T15:30:00Z", now)).toBe(6);
    expect(hoursLeft("2026-12-15T10:10:00Z", now)).toBe(1);
    expect(hoursLeft("2026-12-15T09:59:00Z", now)).toBe(0);
    expect(hoursLeft(null, now)).toBe(0);
  });
});

describe("customer media", () => {
  const id = "0f0e0d0c-0b0a-4908-8706-050403020100";
  const get = (x: string) => media(new Request(`http://localhost/api/whatsapp/media/${x}`), { params: Promise.resolve({ id: x }) });
  it("only for people who may see the conversation; never shown inline unless it is a photo, sound, video or PDF", async () => {
    expect((await get("not-an-id")).status).toBe(404);
    expect((await get(id)).status).toBe(404);
    expect(rpc).toHaveBeenCalledWith("whatsapp_inbox_media", { p_message: id });
    rpc.mockResolvedValueOnce({ data: { media_id: "777", mime: "text/html", name: "page<script>.html" }, error: null } as never);
    const r = await get(id);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-disposition")).toBe('attachment; filename="page_script_.html"');
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
  });
});
