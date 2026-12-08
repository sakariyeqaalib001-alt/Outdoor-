import { describe, expect, it } from "vitest";
import {
  answerLabel, answerOf, buildModel, formatPhone, googleMapsLink, leadLists, listFilter, offerTag, pointOf, roleOf, validPhone,
} from "@/lib/kobo-model";

/** Phase 18b — question roles, answer labels, phone numbers and leads (made-up forms shaped like the real ones). */
const city = (offerChoices: string[], v = "vNew") => ({
  version_uid: v,
  content: {
    survey: [
      { type: "begin_group", name: "g", label: ["Contact Info"], $xpath: "g" },
      { type: "geopoint", label: ["GPS LOCATION"], $xpath: "g/GPS_LOCATION", $autoname: "GPS_LOCATION" },
      { type: "select_one", select_from_list_name: "d", name: "District", label: ["District "], $xpath: "g/District" },
      { type: "text", name: "Full_Name", label: ["Full Name"], $xpath: "g/Full_Name" },
      { type: "integer", name: "Contact_Number", label: ["Contact Number "], $xpath: "g/Contact_Number" },
      { type: "select_one", select_from_list_name: "ct", name: "Customer_Type", label: ["Customer  Type"], $xpath: "g/Customer_Type" },
      { type: "end_group" },
      { type: "select_one", select_from_list_name: "yn", name: "You_have_an_Internet_Connectio", label: ["You have an Internet Connection?"], $xpath: "You_have_an_Internet_Connectio" },
      { type: "select_one", select_from_list_name: "pr", name: "if_Yes_Which_Provider", label: ["if Yes, Which Provider"], $xpath: "isp/if_Yes_Which_Provider" },
      { type: "select_one", select_from_list_name: "of", name: "Would_like_to_get_a_SOGASHO_BUNDLE_OFFER", label: ["Would like the offer"], $xpath: "nu/Would_like_to_get_a_SOGASHO_BUNDLE_OFFER" },
      { type: "select_one", select_from_list_name: "sb", name: "Submitted_By", label: ["Submitted By "], $xpath: "Submitted_By" },
    ],
    choices: [
      { list_name: "d", name: "koodbuur", label: ["Koodbuur"] },
      { list_name: "ct", name: "residential", label: ["Residential"] },
      { list_name: "yn", name: "yes", label: ["Yes"] }, { list_name: "yn", name: "no", label: ["No"] },
      { list_name: "pr", name: "sogasho", label: ["SOGASHO "] }, { list_name: "pr", name: "telesom", label: ["Telesom"] },
      ...offerChoices.map((c, i) => ({ list_name: "of", name: `o${i}`, label: [c] })),
      { list_name: "sb", name: "farhan", label: ["Farhan Aden Abdi"] },
    ],
  },
});

const sme = {
  version_uid: "vSme",
  content: {
    survey: [
      { type: "text", name: "Customer_Name", label: ["Customer Name"], $xpath: "Customer_Name" },
      { type: "integer", name: "Phone_Number", label: ["Phone Number"], $xpath: "Phone_Number" },
      { type: "select_one", select_from_list_name: "yn", name: "Do_you_have_an_Internet", label: ["Do you have an Internet "], $xpath: "Do_you_have_an_Internet" },
      { type: "select_one", select_from_list_name: "pr", name: "If_Yes_Which_Provider", label: ["If Yes, Which Provider"], $xpath: "If_Yes_Which_Provider" },
      { type: "select_one", select_from_list_name: "sat", name: "Satisfaction_Level", label: ["Satisfaction Level "], $xpath: "Satisfaction_Level" },
      { type: "select_one", select_from_list_name: "z", name: "Zone_Address", label: ["Zone Address "], $xpath: "Zone_Address" },
      { type: "select_one", select_from_list_name: "p", name: "Price", label: ["Price"], $xpath: "Price" },
    ],
    choices: [
      { list_name: "yn", name: "yes", label: ["Yes"] }, { list_name: "yn", name: "no", label: ["No"] },
      { list_name: "pr", name: "sogasho", label: ["SOGASHO"] }, { list_name: "pr", name: "telesom", label: ["TELESOM"] },
      { list_name: "sat", name: "hight", label: ["Hight"] }, { list_name: "sat", name: "low", label: ["Low - Solve it"] },
      { list_name: "z", name: "a", label: ["Zone A"] }, { list_name: "p", name: "_40", label: ["$40"] },
    ],
  },
};

describe("question roles", () => {
  it("recognise the real field names of the five surveys", () => {
    const m = buildModel([city(["Yes", "No", "I Will Think about it"])]);
    expect(Object.keys(m.roles).sort()).toEqual(["customerType", "district", "enumerator", "gps", "internet", "name", "offer", "phone", "provider"].sort());
    expect(m.roles.district?.paths).toEqual(["g/District"]);
    const s = buildModel([sme]);
    expect(Object.keys(s.roles).sort()).toEqual(["internet", "name", "phone", "provider", "satisfaction", "spend", "zone"].sort());
    expect(roleOf({ path: "group_kk9ke65/If_No_What_do_you_use", type: "select_one" } as never)).toBe("alternative");
    expect(roleOf({ path: "group_kk9ke65/Which_SIM_Card", type: "select_one" } as never)).toBe("sim");
    expect(roleOf({ path: "STATUS", type: "select_one" } as never)).toBe("status");
  });

  it("keep every version's path and choices (a question moved in a later version still counts)", () => {
    const older = city(["Yes", "No"], "vOld");
    (older.content.survey[2] as { $xpath: string }).$xpath = "District";
    const m = buildModel([city(["Yes", "No"]), older]);
    expect(m.roles.district?.paths).toEqual(["g/District", "District"]);
    expect(answerOf(m, { District: "koodbuur" }, "district")).toBe("koodbuur");
  });

  it("show answers with their labels", () => {
    const m = buildModel([city(["Yes", "No"])]);
    expect(answerLabel(m.roles.provider, "sogasho")).toBe("SOGASHO");
    expect(answerLabel(m.roles.provider, "unknown")).toBe("unknown");
    expect(answerLabel(m.roles.name, "Hodan")).toBe("Hodan");
    expect(answerLabel(m.roles.name, null)).toBe("");
  });
});

describe("leads (D-52)", () => {
  it("offer: Yes and Thinking, each tagged", () => {
    const m = buildModel([city(["Yes", "No", "I Will Think about it"])]);
    const lists = leadLists(m);
    expect(lists.map((l) => l.key)).toEqual(["offer"]);
    expect(listFilter(lists[0])).toEqual({ filters: [{ path: "nu/Would_like_to_get_a_SOGASHO_BUNDLE_OFFER", values: ["o0", "o2"], not: false }], either: [] });
    expect(offerTag(m, { "nu/Would_like_to_get_a_SOGASHO_BUNDLE_OFFER": "o0" })).toBe("yes");
    expect(offerTag(m, { "nu/Would_like_to_get_a_SOGASHO_BUNDLE_OFFER": "o2" })).toBe("thinking");
    expect(offerTag(m, { "nu/Would_like_to_get_a_SOGASHO_BUNDLE_OFFER": "o1" })).toBeNull();
  });

  it("SME (no offer question): businesses not with SOGASHO, and unhappy SOGASHO businesses", () => {
    const lists = leadLists(buildModel([sme]));
    expect(lists.map((l) => l.key)).toEqual(["prospects", "unhappy"]);
    expect(listFilter(lists[0])).toEqual({
      filters: [],
      either: [{ path: "If_Yes_Which_Provider", values: ["sogasho"], not: true }, { path: "Do_you_have_an_Internet", values: ["no"], not: false }],
    });
    expect(listFilter(lists[1]).filters).toEqual([
      { path: "If_Yes_Which_Provider", values: ["sogasho"], not: false }, { path: "Satisfaction_Level", values: ["low"], not: false },
    ]);
  });
});

describe("phones and places", () => {
  it("add the lost leading 0 and spot wrong numbers", () => {
    expect(formatPhone(634123456)).toBe("0634123456");
    expect(formatPhone("0634123456")).toBe("0634123456");
    expect(formatPhone("+252 63 412 3456")).toBe("0634123456");
    expect(formatPhone(12345)).toBe("12345");
    expect(validPhone(634123456)).toBe(true);
    expect(validPhone(12345)).toBe(false);
  });

  it("read GPS and make a Google Maps link", () => {
    expect(pointOf({ _geolocation: [9.56, 44.06] })).toEqual({ lat: 9.56, lng: 44.06 });
    expect(pointOf({ _geolocation: [null, null] })).toBeNull();
    expect(pointOf({})).toBeNull();
    expect(googleMapsLink(9.56, 44.06)).toBe("https://www.google.com/maps/search/?api=1&query=9.56,44.06");
  });
});
