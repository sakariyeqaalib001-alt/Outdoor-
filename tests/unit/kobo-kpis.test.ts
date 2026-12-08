import { describe, expect, it } from "vitest";
import { combineKpis, pairsFrom, surveyKpis } from "@/lib/kobo-kpis";
import { buildModel } from "@/lib/kobo-model";

/** Dashboard KPIs (D-53) — made-up forms shaped like the real ones, including the city forms' mislabelled codes. */
type Q = [path: string, list: string];
const form = (questions: Q[], choices: [list: string, name: string, label: string][]) =>
  buildModel([{
    version_uid: "v1",
    content: {
      survey: questions.map(([path, list]) => ({ type: "select_one", select_from_list_name: list, name: path.split("/").pop(), label: [path], $xpath: path })),
      choices: choices.map(([list_name, name, label]) => ({ list_name, name, label: [label] })),
    },
  }]);

const PROVIDERS: [string, string, string][] = [["pr", "sogasho", "SOGASHO "], ["pr", "telesom", "Telesom"], ["pr", "bluekom", "Bluekom"], ["pr", "soltelco", "Soltelco"]];

// Hargeisa-like: Status, FTTH; code "fttb" is labelled FTTA and "4g___5g_router" FTTB in Kobo.
const hargeisa = form(
  [["You_have_an_Internet_Connectio", "yn"], ["Status", "st"], ["g/if_Yes_Which_Provider", "pr"], ["g/Which_service_product_do_you_use", "sv"], ["k/If_No_What_do_you_use", "alt"]],
  [["yn", "yes", "Yes"], ["yn", "no", "No"], ["st", "active", "Active"], ["st", "expire", "Expire"], ...PROVIDERS,
    ["sv", "fttb", "FTTA"], ["sv", "4g___5g_router", "FTTB"], ["sv", "ftth", "FTTH"], ["sv", "home_router", "Home Router "], ["alt", "nothing", "Mobile Data "]],
);
// Burco-like: no Status, no FTTH.
const burco = form(
  [["g/if_Yes_Which_Provider", "pr"], ["g/Which_service_product_do_you_use", "sv"], ["k/If_No_What_do_you_use", "alt"]],
  [...PROVIDERS, ["sv", "fttb", "FTTA"], ["sv", "4g___5g_router", "FTTB"], ["sv", "home_router", "Home Router "], ["alt", "nothing", "Mobile Data "]],
);
// SME-like: its own service names and three mobile data answers.
const sme = form(
  [["Status", "st"], ["If_Yes_Which_Provider", "pr"], ["Which_Service", "sv"], ["If_No_what_do_you_use", "alt"]],
  [["st", "active", "Active"], ["st", "expire", "Expire "], ["pr", "sogasho", "SOGASHO"], ["pr", "telesom", "TELESOM"], ["pr", "bluekom", "BLUEKOM"], ["pr", "soltelco", "SOLTELCO"],
    ["sv", "ftta__wireless", "FTTA (Wireless)"], ["sv", "fttb__fiber_optic", "FTTB (Fiber Optic)"], ["sv", "home_router___5g", "Home Router / 5G"],
    ["alt", "mobile_data___telsom", "Mobile Data - Telsom"], ["alt", "mobile_data___somtel", "Mobile Data - Somtel "]],
);

const p = (rows: [string, string, number][]) => pairsFrom(rows.map(([a, b, n]) => ({ a, b, n })));

describe("survey KPIs", () => {
  const h = surveyKpis(hargeisa, 20, {
    // provider × "if no – what do you use": 4 SOGASHO, 3 Telesom, 1 Soltelco, 2 mobile data, 1 unknown provider, 9 blank.
    alternative: p([["sogasho", "", 4], ["telesom", "", 3], ["soltelco", "", 1], ["", "nothing", 2], ["zain", "", 1], ["", "", 9]]),
    status: p([["sogasho", "active", 3], ["sogasho", "expire", 1], ["telesom", "expire", 3]]),
    service: p([["sogasho", "fttb", 2], ["sogasho", "ftth", 1], ["sogasho", "", 1], ["telesom", "fttb", 3]]),
  });

  it("market share: valid provider + mobile data answers only, adding up to 100 %", () => {
    expect(h.isp.sogasho).toEqual({ n: 4, of: 10, surveys: 1 });
    expect(h.isp.telesom).toEqual({ n: 3, of: 10, surveys: 1 });
    expect(h.isp.bluekom).toEqual({ n: 0, of: 10, surveys: 1 });
    expect(h.isp.mobile).toEqual({ n: 2, of: 10, surveys: 1 });
    expect(Object.values(h.isp).reduce((s, c) => s + (c?.n ?? 0), 0)).toBe(10);
    expect(h.submissions).toBe(20);
  });

  it("status counts SOGASHO customers only (never Telesom's expired)", () => {
    expect(h.status.active).toEqual({ n: 3, of: 4, surveys: 1 });
    expect(h.status.expired).toEqual({ n: 1, of: 4, surveys: 1 });
  });

  it("service uses the labels people see and SOGASHO customers only", () => {
    expect(h.service.ftta).toEqual({ n: 2, of: 3, surveys: 1 });
    expect(h.service.fttb).toEqual({ n: 0, of: 3, surveys: 1 });
    expect(h.service.ftth).toEqual({ n: 1, of: 3, surveys: 1 });
  });

  it("a question the survey does not ask is N/A (null), not 0", () => {
    const b = surveyKpis(burco, 5, { alternative: p([["sogasho", "", 2]]), status: new Map(), service: p([["sogasho", "home_router", 2]]) });
    expect(b.status.active).toBeNull();
    expect(b.status.expired).toBeNull();
    expect(b.service.ftth).toBeNull();
    expect(b.service.router).toEqual({ n: 2, of: 2, surveys: 1 });
  });

  it("SME service names and mobile data answers map onto the same cards", () => {
    const s = surveyKpis(sme, 6, {
      alternative: p([["sogasho", "", 3], ["", "mobile_data___telsom", 1], ["", "mobile_data___somtel", 1]]),
      status: p([["sogasho", "active", 2], ["sogasho", "expire", 1]]),
      service: p([["sogasho", "ftta__wireless", 1], ["sogasho", "fttb__fiber_optic", 1], ["sogasho", "home_router___5g", 1]]),
    });
    expect(s.isp.mobile).toEqual({ n: 2, of: 5, surveys: 1 });
    expect([s.service.ftta?.n, s.service.fttb?.n, s.service.router?.n]).toEqual([1, 1, 1]);
    expect(s.service.ftth).toBeNull();
  });

  it("all surveys together: only surveys that ask a card count in it", () => {
    const b = surveyKpis(burco, 5, { alternative: p([["sogasho", "", 2], ["", "nothing", 1]]), status: new Map(), service: p([["sogasho", "home_router", 2]]) });
    const all = combineKpis([h, b]);
    expect(all.submissions).toBe(25);
    expect(all.isp.sogasho).toEqual({ n: 6, of: 13, surveys: 2 });
    expect(all.isp.mobile).toEqual({ n: 3, of: 13, surveys: 2 });
    expect(all.status.active).toEqual({ n: 3, of: 4, surveys: 1 });
    expect(all.service.ftth).toEqual({ n: 1, of: 3, surveys: 1 });
    expect(all.service.router).toEqual({ n: 2, of: 5, surveys: 2 });
    expect(combineKpis([b]).status.active).toBeNull();
  });
});
