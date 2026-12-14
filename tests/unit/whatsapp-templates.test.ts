import { describe, expect, it } from "vitest";
import { classifyMetaError } from "@/lib/whatsapp";
import { fillVariables, fromMetaStatus, metaTemplateName, STOP_FOOTER, templateProblem, variablesIn } from "@/lib/whatsapp-templates";

/** WhatsApp W2: the form's template checks match the database's (app.whatsapp_template_problem). */
const ok = { audience: "expired" as const, category: "marketing", header: "", body: "Hello {{customer_name}}, please renew.", footer: STOP_FOOTER };

describe("template checks", () => {
  it("accepts a good template", () => expect(templateProblem(ok)).toBeNull());
  it("refuses another group's variable, bad spelling, edges and missing STOP", () => {
    expect(templateProblem({ ...ok, body: "Code {{voucher_code}} for you." })).toBe("WA_TEMPLATE_VARIABLE");
    expect(templateProblem({ ...ok, body: "Hi {{ customer_name }} there." })).toBe("WA_TEMPLATE_VARIABLE");
    expect(templateProblem({ ...ok, body: "Hi {{customer_name there." })).toBe("WA_TEMPLATE_VARIABLE");
    expect(templateProblem({ ...ok, body: "{{customer_name}} hello." })).toBe("WA_TEMPLATE_EDGE");
    expect(templateProblem({ ...ok, footer: "" })).toBe("WA_TEMPLATE_STOP");
    expect(templateProblem({ ...ok, category: "utility", footer: "" })).toBeNull();
    expect(templateProblem({ ...ok, header: "Hi {{customer_name}}" })).toBe("WA_TEMPLATE_HEADER");
    expect(templateProblem({ ...ok, audience: "all", body: "Hi {{customer_name}}, your {{product_name}} ended." })).toBe("WA_TEMPLATE_VARIABLE");
  });
  it("lists and fills variables", () => {
    expect(variablesIn("Hi {{customer_name}}, {{city}} and {{customer_name}}.")).toEqual(["customer_name", "city"]);
    expect(fillVariables("Hi {{customer_name}} from {{city}}.", { customer_name: "Asha" })).toBe("Hi Asha from {{city}}.");
  });
});

describe("Meta names, statuses and errors", () => {
  it("makes a valid unique Meta name", () => {
    expect(metaTemplateName("Hargeisa expired FTTH – December!", 2, "AB12-cd34")).toBe("hargeisa_expired_ftth_december_v2_ab12cd");
    expect(metaTemplateName("–––", 1, "x1")).toMatch(/^template_v1_x1$/);
  });
  it("maps Meta statuses", () => {
    expect(["APPROVED", "PENDING", "IN_APPEAL", "REJECTED", "PAUSED", "DISABLED", "DELETED"].map(fromMetaStatus))
      .toEqual(["approved", "pending", "pending", "rejected", "paused", "disabled", "disabled"]);
  });
  it("sorts Meta error codes into categories", () => {
    expect(classifyMetaError(401, 190)).toBe("auth");
    expect(classifyMetaError(400, 131030)).toBe("recipient_not_allowed");
    expect(classifyMetaError(400, 132001)).toBe("template");
    expect(classifyMetaError(429, null)).toBe("rate_limit");
    expect(classifyMetaError(null, null)).toBe("unknown");
  });
});
