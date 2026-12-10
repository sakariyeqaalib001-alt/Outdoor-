-- =====================================================================================
-- Sogasho Outdoor — database change 20261219090000_performance
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261219090000_performance.sql — do not edit; run "npm run db:sql-editor".
-- =====================================================================================
begin;

create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (
  version text not null primary key,
  statements text[],
  name text
);
-- Bookkeeping table only; not exposed by the API. RLS on, no policies: API roles see nothing,
-- the Supabase CLI (table owner) is unaffected. Also avoids the SQL Editor RLS warning.
alter table supabase_migrations.schema_migrations enable row level security;

do $sogasho_guard$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261219090000') then
    raise exception 'Already applied: 20261219090000_performance. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261218090000') then
    raise exception 'Apply 20261218090000_survey_report first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- Phase 19 — Performance and recognition (BRD §6.13 FR-PERF-01…04, SDD §14.4, D-19; owner decisions D-56, D-57; T-53).
--
-- Leaderboard: Sales Agents only (D-57: holders of the agent role who are not Team Leaders) ranked by eligible units
-- (the shared eligible-sale rule, D-06); ties: higher eligible revenue, then the earlier approval of the agent's last
-- counted unit (FR-PERF-03); agents with a Confirmed Issue case that month are left out. Titles from the frozen ranking
-- (D-19): Best Agent = #1, Hall of Fame = #1 three months in a row, Champion = four or more; a month not at #1 resets.
-- The ranking and titles are written when the month's payroll is finalized (FR-PERF-04); the current month is shown as
-- a provisional leaderboard. Who sees what (D-56): performance.read scope — agents their own row, Team Leaders their
-- team, Auditor / Super Admin everyone. This also closes a gap: the frozen ranking was readable by anyone holding
-- performance.read, whatever their scope.

-- ---------------------------------------------------------------------------
-- Who is left out, the month's ranking, and the title of a streak
-- ---------------------------------------------------------------------------
create or replace function app.confirmed_issue_agents(p_month date)
returns table (agent_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  -- A Confirmed Issue case linked to one of the agent's sales of that month, or linked to the agent and opened that month.
  select s.agent_id
  from public.audit_case_links l
  join public.audit_cases c on c.id = l.case_id
  join public.sales s on s.id = l.entity_id
  where l.entity_type = 'sales' and c.outcome = 'confirmed_issue' and s.sale_month = date_trunc('month', p_month)::date
  union
  select l.entity_id
  from public.audit_case_links l
  join public.audit_cases c on c.id = l.case_id
  where l.entity_type = 'user_profiles' and c.outcome = 'confirmed_issue'
    and app.business_month(c.opened_at) = date_trunc('month', p_month)::date
$$;
comment on function app.confirmed_issue_agents(date) is 'Agents left out of a month''s ranking: a Confirmed Issue case on their sale of that month, or on them and opened that month (FR-PERF-03, T-53).';

create or replace function app.month_ranking(p_month date)
returns table (agent_id uuid, rank int, eligible_units int, eligible_revenue numeric, last_approved_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  with f as (
    select e.agent_id, count(*)::int as n, coalesce(sum(e.amount), 0)::numeric as rev, max(e.approved_at) as last_at
    from app.eligible_sales(p_month) e
    group by e.agent_id
  )
  select f.agent_id, (row_number() over (order by f.n desc, f.rev desc, f.last_at asc, f.agent_id))::int, f.n, f.rev, f.last_at
  from f
  where f.n > 0
    and exists (select 1 from public.user_roles q where q.user_id = f.agent_id and q.role_key = 'agent')
    and not exists (select 1 from public.user_roles q where q.user_id = f.agent_id and q.role_key = 'team_leader')
    and not exists (select 1 from app.confirmed_issue_agents(p_month) x where x.agent_id = f.agent_id)
$$;
comment on function app.month_ranking(date) is 'A month''s leaderboard (SDD §14.4): Sales Agents only (D-57), eligible units, then revenue, then earlier last approval; one agent per place.';

create or replace function app.recognition_title(p_streak int)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_streak >= 4 then 'champion' when p_streak = 3 then 'hall_of_fame' when p_streak >= 1 then 'best_agent' end
$$;
comment on function app.recognition_title(int) is 'D-19: 1–2 months at #1 = Best Agent, 3 = Hall of Fame, 4 or more = Champion.';

-- Freezes a month's ranking with streaks and titles. Called by payroll_finalize, in the same transaction.
create or replace function app.freeze_rankings(p_run uuid, p_month date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m date := date_trunc('month', p_month)::date;
begin
  insert into public.monthly_rankings (month, agent_id, run_id, rank, eligible_units, eligible_revenue, band, is_best_agent, streak_months, title)
  select v_m, r.agent_id, p_run, r.rank, r.eligible_units, r.eligible_revenue, app.person_band(r.agent_id, v_m, r.eligible_units),
         r.rank = 1, s.streak, app.recognition_title(s.streak)
  from app.month_ranking(v_m) r
  cross join lateral (
    select case when r.rank = 1 then coalesce((select m.streak_months from public.monthly_rankings m
                                                where m.agent_id = r.agent_id and m.month = (v_m - interval '1 month')::date and m.is_best_agent), 0) + 1
                else 0 end as streak
  ) s;
end;
$$;

revoke execute on function app.confirmed_issue_agents(date), app.month_ranking(date), app.recognition_title(int), app.freeze_rankings(uuid, date)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Payroll finalize writes the ranking through freeze_rankings (otherwise unchanged)
-- ---------------------------------------------------------------------------
create or replace function public.payroll_finalize(p_month date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.payroll_runs;
  v_before text;
  v_after text;
begin
  perform app.require_payroll('payroll.finalize');
  perform pg_advisory_xact_lock(hashtext('payroll:' || date_trunc('month', p_month)::date::text));
  select * into v_run from public.payroll_runs where month = date_trunc('month', p_month)::date for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_run.status = 'finalized' then raise exception 'PAYROLL_FINALIZED'; end if;
  if v_run.status <> 'under_review' then raise exception 'PAYROLL_NOT_REVIEWED'; end if;
  if v_run.month >= app.business_month(now()) then raise exception 'PAYROLL_MONTH_OPEN'; end if;

  select md5(coalesce(string_agg(l.user_id::text || ':' || l.gross::text || ':' || l.grand_total::text || ':' || coalesce(l.zaad_number, '') || ':' || coalesce(l.pay_rule, '') || ':' || array_to_string(l.sale_ids, ','), '|' order by l.user_id), '')
             || coalesce((select string_agg(x.pending_id::text || ':' || x.amount::text, '|' order by x.pending_id) from public.payroll_adjustments x where x.run_id = v_run.id), ''))
    into v_before from public.payroll_lines l where l.run_id = v_run.id;
  v_after := app.payroll_build(v_run.id);
  if v_before is distinct from v_after then raise exception 'PAYROLL_CHANGED'; end if;
  if exists (select 1 from public.payroll_lines l where l.run_id = v_run.id and (l.on_hold or l.mismatch or l.missing_profile or l.zaad_invalid)) then
    raise exception 'PAYROLL_BLOCKED';
  end if;

  -- Phase 19: the month's ranking and titles, frozen in the same transaction (SDD §14.4, D-19, D-57).
  perform app.freeze_rankings(v_run.id, v_run.month);

  update public.payroll_runs set status = 'finalized', finalized_at = now(), finalized_by = auth.uid() where id = v_run.id;
  perform app.log_activity('payroll.finalize', 'payroll_runs', v_run.id,
    jsonb_build_object('month', v_run.month, 'gross', (select sum(gross) from public.payroll_lines where run_id = v_run.id)));
end;
$$;

-- ---------------------------------------------------------------------------
-- The frozen ranking is read within the performance.read scope (D-56)
-- ---------------------------------------------------------------------------
drop policy monthly_rankings_read on public.monthly_rankings;
create policy monthly_rankings_read on public.monthly_rankings for select to authenticated
  using (app.is_active_user() and (app.permission_scope('payroll.read') = 'all' or app.in_scope('performance.read', agent_id)));

-- ---------------------------------------------------------------------------
-- The page: leaderboard, titles by month, top product and top branch
-- ---------------------------------------------------------------------------
create or replace function public.performance_leaderboard(p_month date, p_city uuid default null)
returns table (
  agent_id uuid, full_name text, city text, team text, rank int, eligible_units int, eligible_revenue numeric, band text,
  is_best_agent boolean, streak_months int, title text, frozen boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_m date := date_trunc('month', p_month)::date;
  v_frozen boolean;
begin
  if not app.is_active_user() or not app.has_permission('performance.read') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if v_m is null or v_m > app.business_month(now()) then raise exception 'PERIOD_INVALID'; end if;
  v_frozen := exists (select 1 from public.payroll_runs pr where pr.month = v_m and pr.status = 'finalized');
  return query
    with r as (
      select m.agent_id as a, m.rank as rk, m.eligible_units as n, m.eligible_revenue as rev, m.band as bd, m.is_best_agent as best,
             m.streak_months as streak, coalesce(m.title, case when m.is_best_agent then app.recognition_title(m.streak_months) end) as ttl
      from public.monthly_rankings m
      where v_frozen and m.month = v_m
      union all
      select x.agent_id, x.rank, x.eligible_units, x.eligible_revenue, app.person_band(x.agent_id, v_m, x.eligible_units), x.rank = 1, 0,
             case when x.rank = 1 then 'best_agent' end
      from app.month_ranking(v_m) x
      where not v_frozen
    )
    select r.a, u.full_name, c.name,
           coalesce((select t.name from public.team_members tm join public.teams t on t.id = tm.team_id where tm.user_id = r.a order by t.name limit 1),
                    (select t.name from public.teams t where t.team_leader_id = r.a and t.is_active order by t.name limit 1)),
           r.rk, r.n, r.rev, r.bd, r.best, r.streak, r.ttl, v_frozen
    from r
    join public.user_profiles u on u.id = r.a
    left join public.cities c on c.id = u.city_id
    where app.in_scope('performance.read', r.a) and (p_city is null or u.city_id = p_city)
    order by r.rk;
end;
$$;

create or replace function public.performance_titles(p_from date, p_to date)
returns table (month date, agent_id uuid, full_name text, city text, eligible_units int, streak_months int, title text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.is_active_user() or not app.has_permission('performance.read') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    select m.month, m.agent_id, u.full_name, c.name, m.eligible_units, m.streak_months, coalesce(m.title, app.recognition_title(m.streak_months))
    from public.monthly_rankings m
    join public.payroll_runs pr on pr.id = m.run_id and pr.status = 'finalized'
    join public.user_profiles u on u.id = m.agent_id
    left join public.cities c on c.id = u.city_id
    where m.is_best_agent
      and m.month between date_trunc('month', p_from)::date and date_trunc('month', p_to)::date
      and app.in_scope('performance.read', m.agent_id)
    order by m.month desc;
end;
$$;

create or replace function public.performance_tops(p_from date, p_to date, p_city uuid default null)
returns table (kind text, item_id uuid, name text, eligible_units int, eligible_revenue numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_from date := date_trunc('month', p_from)::date;
  v_to date := date_trunc('month', p_to)::date;
begin
  if not app.is_active_user() or not app.has_permission('performance.read') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    with f as (
      select e.product_id, e.branch_id, e.amount
      from app.eligible_sale_facts() e
      where e.counting_month between v_from and v_to
        and (p_city is null or e.city_id = p_city)
        and e.agent_id in (select s.user_id from app.scope_users('performance.read') s)
    ),
    products as (
      select 'product'::text as k, p.id, p.code as nm, count(*)::int as n, coalesce(sum(f.amount), 0)::numeric as rev
      from f join public.products p on p.id = f.product_id group by p.id, p.code
    ),
    branches as (
      select 'branch'::text, b.id, b.name, count(*)::int, coalesce(sum(f.amount), 0)::numeric
      from f join public.branches b on b.id = f.branch_id group by b.id, b.name
    )
    (select * from products order by n desc, rev desc, nm limit 1)
    union all
    (select * from branches b2 order by 4 desc, 5 desc, 3 limit 1);
end;
$$;

revoke execute on function public.performance_leaderboard(date, uuid), public.performance_titles(date, date), public.performance_tops(date, date, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.performance_leaderboard(date, uuid), public.performance_titles(date, date), public.performance_tops(date, date, uuid)
  to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261219090000', 'performance');

commit;

select 'Applied 20261219090000_performance successfully' as result;
