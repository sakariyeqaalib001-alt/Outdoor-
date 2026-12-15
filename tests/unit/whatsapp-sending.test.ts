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

  it("reads statuses, customer messages (for the Inbox) and STOP replies", () => {
    const body = {
      object: "whatsapp_business_account",
      entry: [{ changes: [{ field: "messages", value: {
        statuses: [
          { id: "wamid.A", status: "delivered", timestamp: "1765700000" },
          { id: "wamid.B", status: "failed", timestamp: "1765700001", errors: [{ code: 131026 }] },
          { id: "wamid.C", status: "deleted" },
        ],
        contacts: [{ wa_id: "252634000002", profile: { name: "Hodan" } }],
        messages: [
          { id: "wamid.M1", from: "252634000001", timestamp: "1765700002", type: "text", text: { body: "STOP" } },
          { id: "wamid.M2", from: "252634000002", timestamp: "1765700003", type: "text", text: { body: "Is the offer still on?" } },
          { id: "wamid.M3", from: "252634000003", timestamp: "1765700004", type: "image", image: { id: "777", mime_type: "image/jpeg", caption: "My router" } },
          { id: "wamid.M4", from: "252634000004", timestamp: "1765700005", type: "interactive", interactive: { button_reply: { title: "Yes please" } } },
        ],
      } }] }],
    };
    const r = readWebhook(body);
    expect(r.statuses).toEqual([
      { id: "wamid.A", status: "delivered", at: new Date(1765700000 * 1000).toISOString(), code: null },
      { id: "wamid.B", status: "failed", at: new Date(1765700001 * 1000).toISOString(), code: "131026" },
    ]);
    expect(r.stops).toEqual(["252634000001"]);
    expect(r.inbound).toHaveLength(4);
    expect(r.inbound[1]).toEqual({
      phone: "252634000002", meta_id: "wamid.M2", kind: "text", body: "Is the offer still on?", media_id: null, mime: null, filename: null,
      at: new Date(1765700003 * 1000).toISOString(), name: "Hodan",
    });
    expect(r.inbound[2]).toMatchObject({ kind: "image", body: "My router", media_id: "777", mime: "image/jpeg", name: null });
    expect(r.inbound[3]).toMatchObject({ kind: "interactive", body: "Yes please" });
    expect(readWebhook({ object: "page", entry: [] })).toEqual({ statuses: [], stops: [], inbound: [] });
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
    expect(rpc).toHaveBeenCalledWith("whatsapp_inbound_message", { p: expect.objectContaining({ phone: "252634000001", body: "jooji", kind: "text" }) });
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
