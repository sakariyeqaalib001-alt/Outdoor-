import { describe, expect, it } from "vitest";
import { isSurveyProject, surveyFields, syncErrorCode } from "@/lib/kobo";
import { createKoboClient, KoboError } from "@/server/kobo/client";

/** Phase 18a — field list from a Kobo form design and the Kobo API adapter (made-up form; no real survey data). */
const content = {
  survey: [
    { type: "start", name: "start", $xpath: "start" },
    { type: "begin_group", name: "group_a", label: ["Contact Info"], $xpath: "group_a" },
    { type: "geopoint", label: ["GPS LOCATION"], $xpath: "group_a/GPS_LOCATION", $autoname: "GPS_LOCATION" },
    { type: "select_one", select_from_list_name: "districts", name: "District", label: ["District "], $xpath: "group_a/District", required: true },
    { type: "text", name: "Full_Name", label: ["Full Name"], $xpath: "group_a/Full_Name" },
    { type: "text", name: "Contact_Number", label: ["Contact Number "], $xpath: "group_a/Contact_Number" },
    { type: "end_group" },
    { type: "note", name: "intro", label: ["Thank you"] },
    { type: "select_multiple providers", name: "Provider", label: ["Which provider"], $xpath: "Provider" },
    { type: "integer", name: "Spend", label: ["How much do you spend monthly"], $xpath: "Spend", required: "true" },
    { type: "text", name: "Submitted_By", label: ["Submitted By "], $xpath: "Submitted_By" },
    { type: "text", name: "Business_Name", label: ["Business Name"], $xpath: "Business_Name" },
  ],
  choices: [
    { list_name: "districts", name: "one", label: ["District One"] },
    { list_name: "districts", name: "two", label: ["District Two"] },
    { list_name: "providers", name: "x", label: ["Provider X"] },
  ],
};

describe("surveyFields (field list)", () => {
  const fields = surveyFields(content);
  const by = (path: string) => fields.find((f) => f.path === path)!;

  it("lists answerable questions in order, without groups and notes", () => {
    expect(fields.map((f) => f.path)).toEqual([
      "start", "group_a/GPS_LOCATION", "group_a/District", "group_a/Full_Name", "group_a/Contact_Number", "Provider", "Spend", "Submitted_By", "Business_Name",
    ]);
    expect(by("group_a/District")).toMatchObject({ label: "District", type: "select_one", required: true, group: "Contact Info" });
    expect(by("Provider").group).toBeNull();
  });

  it("reads answer choices (also when the list is written in the type)", () => {
    expect(by("group_a/District").choices).toEqual([{ name: "one", label: "District One" }, { name: "two", label: "District Two" }]);
    expect(by("Provider")).toMatchObject({ type: "select_multiple", choices: [{ name: "x", label: "Provider X" }] });
  });

  it("tags location, enumerator, personal details, numbers, dates and choices", () => {
    expect(by("group_a/GPS_LOCATION").tags).toEqual(["location"]);
    expect(by("Submitted_By").tags).toContain("enumerator");
    expect(by("group_a/Full_Name").tags).toContain("personal");
    expect(by("group_a/Contact_Number").tags).toContain("personal");
    expect(by("Business_Name").tags).not.toContain("personal");
    expect(by("Spend")).toMatchObject({ required: true, tags: ["number"] });
    expect(by("start").tags).toEqual(["date"]);
    expect(by("group_a/District").tags).toEqual(["choice"]);
  });

  it("gives an empty list for anything that is not a form design", () => {
    expect(surveyFields(null)).toEqual([]);
    expect(surveyFields({ survey: "x" })).toEqual([]);
  });

  it("knows the five projects and the error codes", () => {
    expect(isSurveyProject("hargeisa_sme")).toBe(true);
    expect(isSurveyProject("mogadishu")).toBe(false);
    expect(syncErrorCode("KOBO_AUTH")).toBe("KOBO_AUTH");
    expect(syncErrorCode("anything else")).toBe("UNKNOWN");
  });
});

describe("Kobo API adapter", () => {
  const make = (responses: (Response | Error)[], waits: number[] = []) => {
    const seen: { url: string; auth: string | null }[] = [];
    const client = createKoboClient({
      baseUrl: "https://kobo.test/",
      token: "secret-test-token",
      backoff: [10, 20, 30],
      sleep: async (ms) => { waits.push(ms); },
      fetch: async (input, init) => {
        seen.push({ url: String(input), auth: new Headers(init?.headers).get("authorization") });
        const next = responses.shift()!;
        if (next instanceof Error) throw next;
        return next;
      },
    });
    return { client, seen };
  };

  it("sends the token only in the Authorization header and asks for JSON", async () => {
    const { client, seen } = make([Response.json({ count: 0, next: null, results: [] })]);
    await client.data("aABCDEFGHIJK", { limit: "10" });
    expect(seen[0].auth).toBe("Token secret-test-token");
    expect(seen[0].url).toBe("https://kobo.test/api/v2/assets/aABCDEFGHIJK/data/?format=json&limit=10");
    expect(seen[0].url).not.toContain("secret");
  });

  it("waits as Kobo asks (Retry-After) and retries a server error", async () => {
    const waits: number[] = [];
    const { client } = make([
      new Response("{}", { status: 429, headers: { "retry-after": "3" } }),
      new Response("{}", { status: 503 }),
      Response.json({ count: 1, next: null, results: [{ _id: 1 }] }),
    ], waits);
    expect((await client.data("aABCDEFGHIJK", {})).results).toEqual([{ _id: 1 }]);
    expect(waits).toEqual([3000, 20]);
  });

  it("gives up after three retries with the last problem; errors never carry the token", async () => {
    const { client } = make([new TypeError("fetch failed"), new TypeError("fetch failed"), new TypeError("fetch failed"), new TypeError("fetch failed")]);
    const e = await client.data("aABCDEFGHIJK", {}).catch((x) => x);
    expect(e).toBeInstanceOf(KoboError);
    expect(e).toMatchObject({ code: "KOBO_NETWORK" });
    expect(String(e.message)).not.toContain("secret");
  });

  it("does not retry a refused key, and a missing old version is simply skipped", async () => {
    const { client, seen } = make([new Response("{}", { status: 403 }), new Response("{}", { status: 404 })]);
    await expect(client.asset("aABCDEFGHIJK")).rejects.toMatchObject({ code: "KOBO_AUTH", http: 403 });
    expect(await client.version("aABCDEFGHIJK", "vOld")).toBeNull();
    expect(seen.length).toBe(2);
  });

  it("refuses to start without a token", () => {
    expect(() => createKoboClient({ baseUrl: "https://kobo.test", token: "" })).toThrow(KoboError);
  });
});
