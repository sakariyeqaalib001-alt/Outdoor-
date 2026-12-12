import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createTestDatabase, createUser, errorOf } from "./harness";

/** Voucher Management V3 — Design & Print and print batches (D-58, T-56). Made-up data only. */
let db: PGlite;

const SA = "f6000000-0000-4000-8000-000000000001"; // Super Admin
const TL = "f6000000-0000-4000-8000-000000000002"; // Team Leader: no printing
const A = "f6000000-0000-4000-8000-000000000003"; // agent

type Row = Record<string, unknown>;
const call = <T extends Row = Row>(user: string | null, sql: string, params: unknown[] = []) =>
  as(db, user ? "authenticated" : "anon", user, () => db.query<T>(sql, params));
const ids: Record<string, string> = {};

const DESIGN = { template: "ticket", color: "green900", fields: ["name", "phone"], headline: "Pay 2 months, get 1 free", description: "Any SO! branch", back: true };
const LAYOUT = { size: "iso", bleed_mm: 3, safe_mm: 3, gap_mm: 4, crop_marks: true };

async function campaign(name: string, quantity: number, dates = ["2026-12-01", "2027-06-30"]) {
  return (await call<{ id: string }>(SA, "select public.voucher_campaign_create($1::jsonb) as id", [JSON.stringify({
    name, quantity, customer_type: "all", voucher_type_id: ids.offer, start_date: dates[0], expiry_date: dates[1],
  })])).rows[0].id;
}
const makeBatch = (user: string, c: string, extra: Row = {}) =>
  call<{ id: string }>(user, "select public.voucher_print_batch_create($1::jsonb) as id", [JSON.stringify({
    campaign_id: c, personalised: false, design: DESIGN, layout: LAYOUT, ...extra,
  })]);
const setAddress = (url: string | null) =>
  call(SA, "select public.voucher_print_settings_save($1::jsonb)", [JSON.stringify({ qr_base_url: url, bleed_mm: 3, safe_mm: 3, gap_mm: 4, crop_marks: true })]);
const cards = async (batch: string) =>
  (await call<{ seq: number; code: string; phone_masked: string | null; customer_name: string | null; times_reprinted: number }>(
    SA, "select * from public.voucher_print_batch_cards($1)", [batch])).rows;
const batchRow = async (batch: string) => (await call<Row>(SA, "select * from public.voucher_print_batch_get($1)", [batch])).rows[0];

beforeAll(async () => {
  db = await createTestDatabase();
  const id = async (sql: string, p: unknown[] = []) => (await db.query<{ id: string }>(sql, p)).rows[0].id;
  ids.hargeisa = await id("select id from public.cities where name = 'Hargeisa'");
  ids.offer = await id("select id from public.voucher_types where code = 'pay2_get1'");
  for (const [user, role] of [[SA, "super_admin"], [TL, "team_leader"], [A, "agent"]] as const) {
    await createUser(db, { id: user, type: role === "agent" ? "temporary" : "permanent", otpVerified: true, fullName: `Printer ${user.slice(-2)}` });
    await db.query("insert into public.user_roles (user_id, role_key) values ($1, $2)", [user, role]);
    await db.query("update public.user_profiles set city_id = $2 where id = $1", [user, ids.hargeisa]);
  }
  const team = await id("insert into public.teams (name, city_id, team_leader_id) values ('Print Team', $1, $2) returning id", [ids.hargeisa, TL]);
  await db.query("insert into public.team_members (user_id, team_id) values ($1, $2)", [A, team]);
}, 60_000);

describe("print settings", () => {
  it("only an https web address is accepted, and only someone who can print may change it", async () => {
    expect(await errorOf(setAddress("http://outdoor.example.com"))).toMatch(/VOUCHER_PRINT_SETTINGS/);
    expect(await errorOf(setAddress("https://not a site"))).toMatch(/VOUCHER_PRINT_SETTINGS/);
    expect(await errorOf(call(TL, "select public.voucher_print_settings_save('{}'::jsonb)"))).toMatch(/not allowed/);
    expect(await errorOf(call(A, "select * from public.voucher_print_campaigns()"))).toMatch(/not allowed/);
    expect((await call(TL, "select * from public.voucher_print_settings")).rows).toHaveLength(0);
    expect(await errorOf(as(db, "anon", null, () => db.query("select * from public.voucher_print_campaigns()")))).toMatch(/permission denied/);
  });
});

describe("making a print batch", () => {
  let c = "";
  beforeAll(async () => { c = await campaign("Print test", 12); });

  it("cannot make the final batch until the QR web address is set (the preview works)", async () => {
    await setAddress(null);
    expect(await errorOf(makeBatch(SA, c))).toMatch(/VOUCHER_QR_ADDRESS/);
    const pick = await call<{ total: number; seq: number }>(SA, "select * from public.voucher_print_select($1, false, null, null, 8)", [c]);
    expect(pick.rows).toHaveLength(8);
    expect(pick.rows[0].total).toBe(12);
    await setAddress("https://Outdoor.Example.com/");
    expect((await call<{ qr_base_url: string }>(SA, "select qr_base_url from public.voucher_print_settings")).rows[0].qr_base_url)
      .toBe("https://outdoor.example.com");
  });

  it("takes the chosen range once, freezes the wording, and checks the design and layout", async () => {
    const b = (await makeBatch(SA, c, { from_seq: 1, to_seq: 8 })).rows[0].id;
    const row = await batchRow(b);
    expect(row).toMatchObject({ kind: "original", card_count: 8, status: "generated", personalised: false });
    expect((row.content as Row).qr_base_url).toBe("https://outdoor.example.com");
    expect((row.content as Row).campaign_name).toBe("Print test");
    expect((await cards(b)).map((x) => x.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    // the same cards cannot go in a second batch; the rest can
    expect(await errorOf(makeBatch(SA, c, { from_seq: 1, to_seq: 8 }))).toMatch(/VOUCHER_PRINT_EMPTY/);
    const rest = (await makeBatch(SA, c)).rows[0].id;
    expect((await cards(rest)).map((x) => x.seq)).toEqual([9, 10, 11, 12]);
    expect(await errorOf(makeBatch(SA, c, { design: { ...DESIGN, color: "#ff0000" } }))).toMatch(/VOUCHER_PRINT_DESIGN/);
    expect(await errorOf(makeBatch(SA, c, { design: { ...DESIGN, fields: ["email"] } }))).toMatch(/VOUCHER_PRINT_DESIGN/);
    expect(await errorOf(makeBatch(SA, c, { layout: { ...LAYOUT, bleed_mm: 9 } }))).toMatch(/VOUCHER_PRINT_LAYOUT/);
    expect(await errorOf(makeBatch(SA, c, { from_seq: 5, to_seq: 2 }))).toMatch(/VOUCHER_PRINT_RANGE/);
    expect(await errorOf(makeBatch(TL, c))).toMatch(/not allowed/);
    // printing never changes a voucher's status, and batch cards cannot be edited
    expect((await db.query<{ n: number }>("select count(*)::int as n from public.vouchers where campaign_id = $1 and status <> 'unallocated'", [c])).rows[0].n).toBe(0);
    expect(await errorOf(db.query("delete from public.voucher_print_items where batch_id = $1", [b]))).toBeTruthy();
    expect(await errorOf(db.query("delete from public.voucher_print_batches where id = $1", [b]))).toBeTruthy();
  });

  it("an ended campaign cannot be printed", async () => {
    const old = await campaign("Old print test", 2, ["2026-01-01", "2026-02-28"]);
    expect(await errorOf(makeBatch(SA, old))).toMatch(/VOUCHER_CAMPAIGN_ENDED/);
  });
});

describe("personalised cards", () => {
  it("prints only cards handed to a customer, with the phone masked", async () => {
    const c = await campaign("Personal print test", 4);
    await call(SA, "select * from public.voucher_allocate($1, $2, 2)", [c, A]);
    const code = (await db.query<{ code: string }>("select code from public.vouchers where campaign_id = $1 and seq = 2", [c])).rows[0].code;
    await call(A, "select public.voucher_distribute($1, 'Amina Test', '063 412 3456', $2)", [code, ids.hargeisa]);
    const b = (await makeBatch(SA, c, { personalised: true })).rows[0].id;
    const list = await cards(b);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ seq: 2, customer_name: "Amina Test", phone_masked: "063 ••• 3456" });
    expect(JSON.stringify(list)).not.toContain("4123456");
    // a second personalised batch has nothing left; blank cards for the others are still possible
    expect(await errorOf(makeBatch(SA, c, { personalised: true }))).toMatch(/VOUCHER_PRINT_EMPTY/);
    const blank = (await makeBatch(SA, c)).rows[0].id;
    expect((await cards(blank)).map((x) => [x.seq, x.customer_name])).toEqual([[1, null], [3, null], [4, null]]);
  });
});

describe("batch status and reprints", () => {
  let c = "";
  let b = "";
  beforeAll(async () => {
    c = await campaign("Status print test", 6);
    b = (await makeBatch(SA, c)).rows[0].id;
  });

  it("goes generated → sent → printed with the quantity really printed", async () => {
    const mark = (action: string, q: number | null = null, reason: string | null = null) =>
      call(SA, "select public.voucher_print_batch_mark($1, $2, $3, $4)", [b, action, q, reason]);
    expect(await errorOf(mark("printed", 7))).toMatch(/VOUCHER_PRINT_QUANTITY/);
    await mark("sent");
    expect(await errorOf(mark("sent"))).toMatch(/VOUCHER_PRINT_STATUS/);
    await mark("printed", 6);
    expect(await batchRow(b)).toMatchObject({ status: "printed", printed_quantity: 6, sent_by_name: "Printer 01", printed_by_name: "Printer 01" });
    expect(await errorOf(mark("cancel", null, "Too late to cancel"))).toMatch(/VOUCHER_PRINT_STATUS/);
    expect(await errorOf(call(TL, "select public.voucher_print_batch_mark($1, 'sent')", [b]))).toMatch(/not allowed/);
  });

  it("reprints chosen cards with the same codes and look, with a reason", async () => {
    const before = await cards(b);
    expect(await errorOf(call(SA, "select public.voucher_print_reprint($1, $2, 'bad')", [b, [2]]))).toMatch(/VOUCHER_REASON/);
    expect(await errorOf(call(SA, "select public.voucher_print_reprint($1, $2, 'Damaged in the cutting')", [b, [2, 40]]))).toMatch(/VOUCHER_PRINT_NOT_IN_BATCH/);
    const tooMany = Array.from({ length: 2001 }, (_, i) => i + 1);
    expect(await errorOf(call(SA, "select public.voucher_print_reprint($1, $2, 'Damaged in the cutting')", [b, tooMany]))).toMatch(/VOUCHER_PRINT_TOO_MANY/);
    const r = (await call<{ id: string }>(SA, "select public.voucher_print_reprint($1, $2, 'Damaged in the cutting') as id", [b, [5, 2]])).rows[0].id;
    const again = await cards(r);
    expect(again.map((x) => x.seq)).toEqual([2, 5]);
    expect(again.map((x) => x.code)).toEqual([before[1].code, before[4].code]);
    expect(again.every((x) => x.times_reprinted === 1)).toBe(true);
    const row = await batchRow(r);
    expect(row).toMatchObject({ kind: "reprint", reprint_of: b, card_count: 2, reprint_reason: "Damaged in the cutting" });
    expect(row.design).toEqual((await batchRow(b)).design);
    const list = (await call<{ batch_id: string; reprints: number }>(SA, "select * from public.voucher_print_batches_list($1)", [c])).rows;
    expect(list.find((x) => x.batch_id === b)?.reprints).toBe(1);
    // no new voucher was made
    expect((await db.query<{ n: number }>("select count(*)::int as n from public.vouchers where campaign_id = $1", [c])).rows[0].n).toBe(6);
  });

  it("a cancelled batch frees its cards and cannot be downloaded or reprinted", async () => {
    const c2 = await campaign("Cancel print test", 3);
    const b2 = (await makeBatch(SA, c2)).rows[0].id;
    await call(SA, "select public.voucher_print_log_download($1)", [b2]);
    expect(await errorOf(call(SA, "select public.voucher_print_batch_mark($1, 'cancel', null, 'no')", [b2]))).toMatch(/VOUCHER_REASON/);
    await call(SA, "select public.voucher_print_batch_mark($1, 'cancel', null, 'Wrong colour chosen')", [b2]);
    expect(await errorOf(call(SA, "select public.voucher_print_log_download($1)", [b2]))).toMatch(/VOUCHER_PRINT_STATUS/);
    expect(await errorOf(call(SA, "select public.voucher_print_reprint($1, $2, 'Damaged in the cutting')", [b2, [1]]))).toMatch(/VOUCHER_PRINT_STATUS/);
    const b3 = (await makeBatch(SA, c2)).rows[0].id;
    expect((await cards(b3)).map((x) => x.seq)).toEqual([1, 2, 3]);
    const counts = (await call<{ campaign_id: string; printed: number; blank_ready: number }>(SA, "select * from public.voucher_print_campaigns()")).rows
      .find((x) => x.campaign_id === c2);
    expect(counts).toMatchObject({ printed: 3, blank_ready: 0 });
  });
});

describe("campaign artwork", () => {
  it("records only a file in the campaign's own folder, PNG or JPG, at most 5 MB", async () => {
    const c = await campaign("Artwork test", 1);
    const path = `campaign/${c}/0b6c5f1e-4f0a-4d55-9a65-3f1c2d3e4f50.png`;
    expect(await errorOf(call(SA, "select public.voucher_campaign_artwork_set($1, $2, 'image/png', 100)", [c, `campaign/${ids.offer}/0b6c5f1e-4f0a-4d55-9a65-3f1c2d3e4f50.png`]))).toMatch(/FILE_INVALID/);
    expect(await errorOf(call(SA, "select public.voucher_campaign_artwork_set($1, $2, 'image/jpeg', 100)", [c, path]))).toMatch(/FILE_TYPE/);
    expect(await errorOf(call(SA, "select public.voucher_campaign_artwork_set($1, $2, 'image/png', 6000000)", [c, path]))).toMatch(/FILE_SIZE/);
    expect(await errorOf(call(TL, "select public.voucher_campaign_artwork_set($1, $2, 'image/png', 100)", [c, path]))).toMatch(/not allowed/);
    expect(await errorOf(call(SA, "select public.voucher_campaign_artwork_set($1, $2, 'image/png', 100)", [c, path]))).toMatch(/FILE_MISSING/);
    // the private bucket: only someone who can print uploads or reads, and only into a campaign folder
    const upload = (user: string, name: string) => call(user, "insert into storage.objects (bucket_id, name) values ('voucher-artwork', $1)", [name]);
    expect(await errorOf(upload(TL, path))).toBeTruthy();
    expect(await errorOf(upload(SA, "elsewhere/picture.png"))).toBeTruthy();
    await upload(SA, path);
    expect((await call(TL, "select * from storage.objects where bucket_id = 'voucher-artwork'")).rows).toHaveLength(0);
    await call(SA, "select public.voucher_campaign_artwork_set($1, $2, 'image/png', 100)", [c, path]);
    const art = (await call<{ campaign_id: string; artwork_path: string }>(SA, "select * from public.voucher_print_campaigns()")).rows.find((x) => x.campaign_id === c);
    expect(art?.artwork_path).toBe(path);
    const b = (await makeBatch(SA, c, { design: { ...DESIGN, template: "artwork" } })).rows[0].id;
    expect(((await batchRow(b)).content as Row).artwork_path).toBe(path);
    await call(SA, "select public.voucher_campaign_artwork_clear($1)", [c]);
    // the batch keeps the artwork it was made with
    expect(((await batchRow(b)).content as Row).artwork_path).toBe(path);
  });
});
