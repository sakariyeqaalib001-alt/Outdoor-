import "server-only";
import type { LeaveStatus, LeaveType } from "@/lib/leave";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Leave (Phase 17). Reads run as the signed-in user: RLS shows people their own requests and Super Admin everyone's;
 * balances and the people list come from database functions that check leave.review / leave.assign.
 */
async function client() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured");
  return supabase;
}

export type LeaveRow = {
  id: string;
  user_id: string;
  full_name: string;
  department: string;
  leave_type: LeaveType;
  start_date: string;
  end_date: string;
  working_days: number;
  reason: string;
  status: LeaveStatus;
  over_entitlement: boolean;
  requested_at: string;
  decider: string | null;
  decided_at: string | null;
  decision_note: string | null;
  override_reason: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  attachment_id: string | null;
  document_name: string | null;
  proof_attachment_id: string | null;
  proof_name: string | null;
};

type Raw = Omit<LeaveRow, "full_name" | "decider" | "document_name" | "proof_name"> & {
  proof: { file_name: string } | null;
  person: { full_name: string } | null;
  decider_profile: { full_name: string } | null;
  document: { file_name: string } | null;
};

const SELECT =
  "id, user_id, department, leave_type, start_date, end_date, working_days, reason, status, over_entitlement, requested_at, decided_at, " +
  "decision_note, override_reason, cancelled_at, cancel_reason, attachment_id, proof_attachment_id, person:user_profiles!leave_requests_user_id_fkey(full_name), " +
  "decider_profile:user_profiles!leave_requests_decided_by_fkey(full_name), document:private_attachments!leave_requests_attachment_id_fkey(file_name), " +
  "proof:private_attachments!leave_requests_proof_attachment_id_fkey(file_name)";

const shape = (r: Raw): LeaveRow => ({
  ...r,
  full_name: r.person?.full_name ?? "—",
  decider: r.decider_profile?.full_name ?? null,
  document_name: r.document?.file_name ?? null,
  proof_name: r.proof?.file_name ?? null,
});

/** The caller's own requests, newest first. */
export async function getMyRequests(userId: string): Promise<LeaveRow[]> {
  const { data, error } = await (await client()).from("leave_requests").select(SELECT).eq("user_id", userId).order("start_date", { ascending: false }).limit(200);
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as Raw[]).map(shape);
}

export type RequestFilter = { status?: LeaveStatus; year: number };

/** Every request in a year (Super Admin: RLS lets nobody else see other people's leave). Waiting ones first. */
export async function getRequests(f: RequestFilter): Promise<LeaveRow[]> {
  let q = (await client()).from("leave_requests").select(SELECT).gte("start_date", `${f.year}-01-01`).lte("start_date", `${f.year}-12-31`);
  if (f.status) q = q.eq("status", f.status);
  const { data, error } = await q.order("start_date", { ascending: true }).limit(2000);
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as Raw[]).map(shape);
}

/** Requests waiting for a decision, whatever their year. */
export async function getWaiting(): Promise<LeaveRow[]> {
  const { data, error } = await (await client()).from("leave_requests").select(SELECT).eq("status", "pending").order("requested_at").limit(500);
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as Raw[]).map(shape);
}

/** The leave types that can be requested now (D-49: Sick and Maternity can be switched off). */
export async function getEnabledTypes(): Promise<LeaveType[]> {
  const { data, error } = await (await client()).rpc("leave_types_enabled");
  if (error) return ["annual"];
  return (data ?? []) as LeaveType[];
}

export type Balance = {
  user_id: string; year: number; entitlement: number | null; used: number; pending: number; remaining: number;
  sick_limit: number; sick_used: number; sick_pending: number; sick_remaining: number; sick_proof_after: number;
};

export async function getBalance(userId: string | null, year: number): Promise<Balance | null> {
  const { data, error } = await (await client()).rpc("leave_balance", { p_user: userId, p_year: year });
  if (error) return null;
  return ((data ?? []) as Balance[])[0] ?? null;
}

/** Balances of several people (decision dialogs), as a map user → balance. */
export async function getBalances(users: { user_id: string; year: number }[]): Promise<Map<string, Balance>> {
  const unique = [...new Map(users.map((u) => [`${u.user_id}:${u.year}`, u])).values()];
  const rows = await Promise.all(unique.map((u) => getBalance(u.user_id, u.year)));
  return new Map(rows.filter((b): b is Balance => b !== null).map((b) => [`${b.user_id}:${b.year}`, b]));
}

export type LeavePerson = {
  user_id: string; full_name: string; is_active: boolean; roles: string[]; entitlement: number | null; used: number; pending: number; remaining: number; note: string | null;
  sick_used: number; sick_pending: number;
};

export async function getLeavePeople(year: number): Promise<LeavePerson[]> {
  const { data, error } = await (await client()).rpc("leave_people", { p_year: year });
  if (error) throw new Error(error.message);
  return (data ?? []) as LeavePerson[];
}
