-- Phase 17 follow-up (D-50, owner 7 Dec 2026): the Leave report shows each person's days left.
--
-- report_leave gains two columns, worked out today for the year of each request's first day — the same numbers as
-- the Leave screens: annual_left = annual leave days set for the year − approved annual days (null when no days are
-- set for that year); sick_left = sick-leave limit − approved − waiting sick days (never below 0).

drop function public.report_leave(jsonb);
create function public.report_leave(p jsonb)
returns table (
  request_id uuid, full_name text, department text, leave_type text, start_date date, end_date date, working_days int, status text,
  reason text, requested_at timestamptz, decider text, decided_at timestamptz, decision_note text, override_reason text,
  over_entitlement boolean, has_document boolean, cancelled_at timestamptz, cancel_reason text, has_proof boolean,
  annual_left int, sick_left int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
  v_limit int := app.setting_int('sick_leave_days_per_year', 15);
begin
  perform app.require_report('leave');
  select * into r from app.report_period(p);
  return query
    select x.id, u.full_name, x.department, x.leave_type, x.start_date, x.end_date, x.working_days, x.status, x.reason, x.requested_at,
           d.full_name, x.decided_at, x.decision_note, x.override_reason, x.over_entitlement, x.attachment_id is not null, x.cancelled_at,
           x.cancel_reason, x.proof_attachment_id is not null,
           (e.annual_days - a.used)::int, greatest(v_limit - s.used - s.pending, 0)::int
    from public.leave_requests x
    join public.user_profiles u on u.id = x.user_id
    left join public.user_profiles d on d.id = x.decided_by
    left join public.leave_entitlements e on e.user_id = x.user_id and e.year = extract(year from x.start_date)::int
    cross join lateral app.leave_annual_taken(x.user_id, extract(year from x.start_date)::int) a
    cross join lateral app.leave_sick_taken(x.user_id, extract(year from x.start_date)::int) s
    where x.start_date <= r.to_date and x.end_date >= r.from_date
      and (nullif(p ->> 'status', '') is null or x.status = p ->> 'status')
    order by x.start_date, u.full_name;
end;
$$;

revoke execute on function public.report_leave(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.report_leave(jsonb) to authenticated;
