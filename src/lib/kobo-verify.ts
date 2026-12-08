import { answerLabel, answerOf, type SurveyModel } from "./kobo-model";

/**
 * Phase 18c — CRM verification of survey submissions (D-54). Values the Follow-up Team records by hand after checking
 * the respondent's phone in SOGASHO's CRM. Kept apart from the Kobo answers; the Kobo sync never touches them.
 */

export const CRM_STATUSES = ["verified_active", "verified_expired", "not_found"] as const;
export type CrmStatus = (typeof CRM_STATUSES)[number];
export const FORMER_HISTORY = ["former", "never"] as const;
export type FormerHistory = (typeof FORMER_HISTORY)[number];
export const VERIFY_FIELDS = ["crm_status", "former_history", "index_number", "branch"] as const;
export type VerifyField = (typeof VERIFY_FIELDS)[number];

/** Competitor providers (Former SOGASHO Customer History applies only to their customers). */
const COMPETITOR = /telesom|bluekom|soltelco/i;

/** True when the respondent named a competitor (Telesom, Bluekom, Soltelco) as their current provider. */
export function usesCompetitor(model: SurveyModel, data: Record<string, unknown>): boolean {
  return COMPETITOR.test(answerLabel(model.roles.provider, answerOf(model, data, "provider")));
}

/** Is this value allowed for the field (empty = back to Pending Verification / Unassigned / no Index)? */
export function validVerifyValue(field: VerifyField, value: string): boolean {
  if (value === "") return true;
  if (field === "crm_status") return (CRM_STATUSES as readonly string[]).includes(value);
  if (field === "former_history") return (FORMER_HISTORY as readonly string[]).includes(value);
  if (field === "index_number") return /^\d{8}$/.test(value);
  return /^[0-9a-f-]{36}$/i.test(value);
}

export type Verification = {
  submission_id: string;
  crm_status: CrmStatus | null; crm_status_by: string | null; crm_status_at: string | null;
  former_history: FormerHistory | null; former_by: string | null; former_at: string | null;
  index_number: string | null; index_by: string | null; index_at: string | null;
  branch_id: string | null; branch_name: string | null; branch_by: string | null; branch_at: string | null;
};
