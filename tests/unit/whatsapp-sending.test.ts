import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isStopWord, readWebhook, templateMessage, validSignature } from "@/lib/whatsapp-send";

/** WhatsApp W5: the message Meta gets, Meta's signature, STOP words, the webhook and the scheduled sender. */
const rpc = vi.fn(async () => ({ data: null, error: null }));
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: vi.fn(() => ({ rpc })) }));
vi.mock("@/server/whatsapp/sender", () => ({ runSender: vi.fn(async () => ({ configured: true, state: "ok", sent: 3, failed: 0 })) }));

const { GET: verify, POST: receive } = await import("@/app/api/whatsapp/webhook/route");
const { GET: cron } = await import("@/app/api/cron/whatsapp-send/route");
const { runSender } = await import("@/server/whatsapp/sender");

const SECRET = "app-secret-for-tests-0123456789";
const TOKEN = "verify-token-for-tests-0123";
const sign = (raw: string, secret = SECRET) => `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;

afterEach(() => {
  vi.unstubAllEnvs();
  rpc.mockClear();
  vi.mocked(runSender).mockClear();
});

describe("the message for one person", () => {
  it("names the approved template and fills each named variable once", () => {
    const body = templateMessage("+252634000001", { meta_name: "offer_v1_abc", language: "en", header: null, body: "Hi {{customer_name}}, {{city}} — {{customer_name}}!" },
      { customer_name: "Asha", city: "Hargeisa", other: "x" });
    expect(body).toEqual({
      messaging_product: "whatsapp", recipient_type: "individual", to: "252634000001", type: "template",
      template: {
        name: "offer_v1_abc", language: { code: "en" },
        components: [{ type: "body", parameters: [
          { type: "text", parameter_name: "customer_name", text: "Asha" },
          { type: "text", parameter_name: "city", text: "Hargeisa" },
        ] }],
      },
    });
    expect(templateMessage("+252634000001", { meta_name: "plain", language: "ar", header: null, body: "No variables." }, {}).template).toEqual({ name: "plain", language: { code: "ar" } });
  });
});

describe("Meta's webhook", () => {
  it("checks Meta's signature", () => {
    const raw = '{"a":1}';
    expect(validSignature(raw, sign(raw), SECRET)).toBe(true);
    expect(validSignature(raw, sign(raw, "another-secret-0123456789"), SECRET)).toBe(false);
    expect(validSignature(`${raw} `, sign(raw), SECRET)).toBe(false);
    expect(validSignature(raw, null, SECRET)).toBe(false);
    expect(validSignature(raw, sign(raw), undefined)).toBe(false);
    expect(validSignature(raw, "sha256=zz", SECRET)).toBe(false);
  });

  it("STOP and JOOJI only when that is the whole reply", () => {
    for (const s of ["STOP", "stop", " Stop. ", "JOOJI", "jooji!"]) expect(isStopWord(s)).toBe(true);
    for (const s of ["please stop calling", "stopped", "", null, "joojiya"]) expect(isStopWord(s)).toBe(false);
  });

  it("reads statuses, STOP replies and counts other replies", () => {
    const body = {
      object: "whatsapp_business_account",
      entry: [{ changes: [{ field: "messages", value: {
        statuses: [
          { id: "wamid.A", status: "delivered", timestamp: "1765700000" },
          { id: "wamid.B", status: "failed", timestamp: "1765700001", errors: [{ code: 131026 }] },
          { id: "wamid.C", status: "deleted" },
        ],
        messages: [
          { from: "252634000001", type: "text", text: { body: "STOP" } },
          { from: "252634000002", type: "text", text: { body: "Is the offer still on?" } },
          { from: "252634000003", type: "image" },
        ],
      } }] }],
    };
    const r = readWebhook(body);
    expect(r.statuses).toEqual([
      { id: "wamid.A", status: "delivered", at: new Date(1765700000 * 1000).toISOString(), code: null },
      { id: "wamid.B", status: "failed", at: new Date(1765700001 * 1000).toISOString(), code: "131026" },
    ]);
    expect(r.stops).toEqual(["252634000001"]);
    expect(r.messages).toBe(2);
    expect(readWebhook({ object: "page", entry: [] })).toEqual({ statuses: [], stops: [], messages: 0 });
  });

  it("answers Meta's one-time check only with the right verify token", async () => {
    vi.stubEnv("WHATSAPP_VERIFY_TOKEN", TOKEN);
    const url = (token: string, challenge = "12345") => `http://localhost/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=${challenge}`;
    const ok = await verify(new Request(url(TOKEN)));
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("12345");
    expect((await verify(new Request(url("wrong-token-0123456789")))).status).toBe(403);
    expect((await verify(new Request(url(TOKEN, "<script>")))).status).toBe(403);
    vi.stubEnv("NEXT_PUBLIC_APP_ENVIRONMENT", "training");
    expect((await verify(new Request(url(TOKEN)))).status).toBe(403);
  });

  it("saves updates only when Meta signed them", async () => {
    vi.stubEnv("WHATSAPP_APP_SECRET", SECRET);
    const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: {
      statuses: [{ id: "wamid.A", status: "read", timestamp: "1765700000" }], messages: [{ from: "252634000001", type: "text", text: { body: "jooji" } }],
    } }] }] });
    const post = (signature: string | null) => receive(new Request("http://localhost/api/whatsapp/webhook", {
      method: "POST", body: raw, headers: signature ? { "x-hub-signature-256": signature } : {},
    }));
    expect((await post(null)).status).toBe(403);
    expect((await post(sign(raw, "another-secret-0123456789"))).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
    expect((await post(sign(raw))).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("whatsapp_status_update", expect.objectContaining({ p_message_id: "wamid.A", p_status: "read" }));
    expect(rpc).toHaveBeenCalledWith("whatsapp_stop_received", { p_phone: "252634000001" });
  });
});

describe("scheduled sender", () => {
  it("runs only with the right secret", async () => {
    vi.stubEnv("CRON_SECRET", "c".repeat(40));
    const request = (auth?: string) => new Request("http://localhost/api/cron/whatsapp-send", { headers: auth ? { authorization: auth } : {} });
    for (const auth of [undefined, "Bearer wrong", `Bearer ${"c".repeat(41)}`]) expect((await cron(request(auth))).status).toBe(401);
    expect(runSender).not.toHaveBeenCalled();
    const ok = await cron(request(`Bearer ${"c".repeat(40)}`));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ configured: true, state: "ok", sent: 3, failed: 0 });
  });
});
