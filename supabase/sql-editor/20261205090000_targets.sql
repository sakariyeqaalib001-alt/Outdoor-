-- =====================================================================================
-- Sogasho Outdoor — database change 20261205090000_targets
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261205090000_targets.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261205090000') then
    raise exception 'Already applied: 20261205090000_targets. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261203120000') then
    raise exception 'Apply 20261203120000_follow_up_all_months first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- Phase 14 — Targets, KPIs and performance bands (BRD §6.3 FR-CONF-02, 04, 06, 07, BR-14, BR-19; SDD §14.5;
-- Roadmap Phase 14; D-42; T-31).
--
-- targets                       : a target for one agent or one team, for a KPI (eligible units, eligible revenue or
--                                 eligible Retention units) over whole months (start month … end month, at most 12),
--                                 with a value (0 = "no target set"). Written only by public.save_target /
--                                 public.delete_target (targets.manage = Super Admin). No city targets: a city's target
--                                 stays its people's targets added up (D-42).
-- app.target_achieved           : achievement from app.eligible_sale_facts() — the ONE eligible-sale rule (BR-14), by
--                                 counting month. Pending, rejected, refunded and Confirmed-issue sales never count.
-- app.performance_band          : the monthly band from eligible units and the two Settings values (FR-CONF-07):
--                                 ≥ target → target_met; ≥ baseline → baseline; else underperforming. No month is frozen
--                                 before payroll exists (Phase 16 stores the band in monthly_rankings at finalization),
--                                 so changing the settings changes every month's band until then.
-- public.target_progress(month) : targets covering the month that the caller may see (targets.read scope), with progress.
-- public.agent_month_bands(month): agents and Team Leaders in the caller's targets.read scope with the month's eligible
--                                 units, revenue, New / Retention, band and personal units target for that month.
-- public.dashboard_unit_targets : each person's personal units target for one month (dashboard.read scope) — the
--                                 dashboard uses it instead of the Settings target where one is set (D-42).

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------
create table public.targets (
  id           uuid primary key default gen_random_uuid(),
  scope        text not null check (scope in ('agent', 'team')),
  agent_id     uuid references public.user_profiles (id),
  team_id      uuid references public.teams (id),
  kpi          text not null check (kpi in ('units', 'revenue', 'retention_units')),
  period_start date not null,                      -- first day of the start month
  period_end   date not null,                      -- last day of the end month
  target_value numeric(12, 2) not null check (target_value >= 0 and target_value <= 10000000),
  note         text check (note is null or length(note) <= 300),
  created_by   uuid references public.user_profiles (id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  updated_by   uuid,
  constraint targets_scope_owner check (
    (scope = 'agent' and agent_id is not null and team_id is null) or (scope = 'team' and team_id is not null and agent_id is null)),
  constraint targets_whole_months check (
    period_start = date_trunc('month', period_start)::date
    and period_end = (date_trunc('month', period_end) + interval '1 month' - interval '1 day')::date
    and period_end > period_start
    and period_end < (period_start + interval '12 months')::date),
  constraint targets_whole_units check (kpi = 'revenue' or target_value = trunc(target_value))
);
create index targets_agent_idx on public.targets (agent_id, period_start);
create index targets_team_idx on public.targets (team_id, period_start);
create trigger targets_touch before update on public.targets for each row execute function app.touch_updated();
comment on table public.targets is
  'Targets per agent or team, KPI and whole months (BRD FR-CONF-02/04). Progress always from eligible sales (BR-14). Written only by public.save_target / public.delete_target.';

-- ---------------------------------------------------------------------------
-- Achievement and bands
-- ---------------------------------------------------------------------------
create or replace function app.target_achieved(p_agent uuid, p_team uuid, p_kpi text, p_start date, p_end date)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(case p_kpi
           when 'units' then count(*)::numeric
           when 'revenue' then sum(f.amount)
           when 'retention_units' then (count(*) filter (where f.customer_type = 'retention'))::numeric
         end, 0)
  from app.eligible_sale_facts() f
  where f.counting_month between date_trunc('month', p_start)::date and date_trunc('month', p_end)::date
    and ((p_agent is not null and f.agent_id = p_agent) or (p_team is not null and f.team_id = p_team))
$$;

-- FR-CONF-07 / BR-19: the same thresholds as the dashboard's bandOf() in src/lib/dashboard.ts.
create or replace function app.performance_band(p_units int)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_units >= coalesce((select (value #>> '{}')::int from public.app_settings where key = 'performance_target_units'), 20) then 'target_met'
    when p_units >= coalesce((select (value #>> '{}')::int from public.app_settings where key = 'performance_baseline_units'), 15) then 'baseline'
    else 'underperforming'
  end
$$;
comment on function app.performance_band(int) is
  'Monthly performance band from eligible units and the Settings target / baseline (FR-CONF-07). Phase 16 freezes it per month in monthly_rankings.';

-- ---------------------------------------------------------------------------
-- Visibility (targets.read): own (agent) · team (Team Leader: own, team members, teams they lead) · all
-- ---------------------------------------------------------------------------
create or replace function app.target_visible(p_agent uuid, p_team uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_active_user() and (
    app.permission_scope('targets.read') = 'all'
    or app.has_permission('targets.manage')
    or (p_agent is not null and app.in_scope('targets.read', p_agent))
    or (p_team is not null and app.permission_scope('targets.read') is not null and (
          exists (select 1 from public.teams t where t.id = p_team and t.team_leader_id = auth.uid())
          or exists (select 1 from public.team_members tm where tm.team_id = p_team and tm.user_id = auth.uid()))))
$$;

-- ---------------------------------------------------------------------------
-- Writes (Super Admin: targets.manage)
-- ---------------------------------------------------------------------------
-- p: { id?, scope: agent|team, agent_id?, team_id?, kpi, start_month: 'YYYY-MM-01', end_month: 'YYYY-MM-01', value, note? }
create or replace function public.save_target(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_scope text := p ->> 'scope';
  v_kpi text := p ->> 'kpi';
  v_agent uuid;
  v_team uuid;
  v_start date;
  v_end date;
  v_value numeric;
  v_note text := nullif(btrim(coalesce(p ->> 'note', '')), '');
  v_before public.targets;
begin
  if app.permission_scope('targets.manage') is distinct from 'all' then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  begin
    v_id := nullif(p ->> 'id', '')::uuid;
    v_agent := nullif(p ->> 'agent_id', '')::uuid;
    v_team := nullif(p ->> 'team_id', '')::uuid;
    v_start := date_trunc('month', (p ->> 'start_month')::date)::date;
    v_end := (date_trunc('month', (p ->> 'end_month')::date) + interval '1 month' - interval '1 day')::date;
    v_value := (p ->> 'value')::numeric;
  exception when others then
    raise exception 'TARGET_INVALID';
  end;
  if v_scope is null or v_scope not in ('agent', 'team') then raise exception 'TARGET_INVALID'; end if;
  if v_kpi is null or v_kpi not in ('units', 'revenue', 'retention_units') then raise exception 'TARGET_KPI'; end if;
  if v_start is null or v_end is null or v_end <= v_start or v_end >= (v_start + interval '12 months')::date then
    raise exception 'TARGET_PERIOD';
  end if;
  if v_value is null or v_value < 0 or v_value > 10000000 or (v_kpi <> 'revenue' and v_value <> trunc(v_value))
     or v_value <> round(v_value, 2) then
    raise exception 'TARGET_VALUE';
  end if;
  if v_note is not null and length(v_note) > 300 then raise exception 'TARGET_INVALID'; end if;

  if v_scope = 'agent' then
    v_team := null;
    if v_agent is null or not exists (
         select 1 from public.user_profiles u
         where u.id = v_agent and u.is_active
           and exists (select 1 from public.user_roles r where r.user_id = u.id and r.role_key in ('agent', 'team_leader'))) then
      raise exception 'TARGET_OWNER';
    end if;
  else
    v_agent := null;
    if v_team is null or not exists (select 1 from public.teams t where t.id = v_team and t.is_active) then
      raise exception 'TARGET_OWNER';
    end if;
  end if;

  -- One target per owner and KPI for any month (no overlapping periods).
  perform pg_advisory_xact_lock(hashtext('targets:' || coalesce(v_agent, v_team)::text || ':' || v_kpi));
  if exists (select 1 from public.targets t
             where t.kpi = v_kpi and t.agent_id is not distinct from v_agent and t.team_id is not distinct from v_team
               and t.id is distinct from v_id
               and t.period_start <= v_end and t.period_end >= v_start) then
    raise exception 'TARGET_OVERLAP';
  end if;

  if v_id is null then
    insert into public.targets (scope, agent_id, team_id, kpi, period_start, period_end, target_value, note, created_by, updated_by)
    values (v_scope, v_agent, v_team, v_kpi, v_start, v_end, v_value, v_note, auth.uid(), auth.uid())
    returning id into v_id;
    perform app.log_activity('target.create', 'targets', v_id,
      jsonb_build_object('scope', v_scope, 'kpi', v_kpi, 'start', v_start, 'end', v_end, 'value', v_value));
  else
    select * into v_before from public.targets where id = v_id for update;
    if not found then raise exception 'NOT_FOUND'; end if;
    update public.targets
       set scope = v_scope, agent_id = v_agent, team_id = v_team, kpi = v_kpi, period_start = v_start, period_end = v_end,
           target_value = v_value, note = v_note, updated_by = auth.uid()
     where id = v_id;
    perform app.log_activity('target.update', 'targets', v_id,
      jsonb_build_object('kpi', v_kpi, 'start', v_start, 'end', v_end, 'value', v_value, 'value_before', v_before.target_value));
  end if;
  return v_id;
end;
$$;

create or replace function public.delete_target(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.targets;
begin
  if app.permission_scope('targets.manage') is distinct from 'all' then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  delete from public.targets where id = p_id returning * into v;
  if v.id is null then raise exception 'NOT_FOUND'; end if;
  perform app.log_activity('target.delete', 'targets', p_id,
    jsonb_build_object('scope', v.scope, 'agent_id', v.agent_id, 'team_id', v.team_id, 'kpi', v.kpi, 'start', v.period_start,
                       'end', v.period_end, 'value', v.target_value));
end;
$$;

-- ---------------------------------------------------------------------------
-- Reads
-- ---------------------------------------------------------------------------
-- Targets whose period includes the month (any month inside it), with achievement over the whole period.
create or replace function public.target_progress(p_month date)
returns table (
  id uuid, scope text, agent_id uuid, agent_name text, team_id uuid, team_name text, kpi text,
  period_start date, period_end date, target_value numeric, achieved numeric, note text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
begin
  if not (app.has_permission('targets.read') or app.has_permission('targets.manage')) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    select t.id, t.scope, t.agent_id, u.full_name, coalesce(t.team_id, tm.team_id), coalesce(tt.name, mt.name), t.kpi,
           t.period_start, t.period_end, t.target_value,
           app.target_achieved(t.agent_id, t.team_id, t.kpi, t.period_start, t.period_end), t.note
    from public.targets t
    left join public.user_profiles u on u.id = t.agent_id
    left join public.teams tt on tt.id = t.team_id
    left join public.team_members tm on tm.user_id = t.agent_id
    left join public.teams mt on mt.id = tm.team_id
    where v_month between t.period_start and t.period_end
      and app.target_visible(t.agent_id, t.team_id)
    order by t.scope desc, coalesce(tt.name, mt.name) nulls last, u.full_name, t.kpi;
end;
$$;

-- Agents and Team Leaders in the caller's targets.read scope (active, or with eligible sales that month), with the
-- month's eligible figures, band and personal units target (a units target covering exactly that one month).
create or replace function public.agent_month_bands(p_month date)
returns table (
  agent_id uuid, full_name text, team_name text, is_active boolean, units int, revenue numeric, new_units int,
  retention_units int, on_hold_units int, band text, units_target numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
begin
  if not (app.has_permission('targets.read') or app.has_permission('targets.manage')) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    with f as (
      select e.agent_id, count(*)::int as n, sum(e.amount) as rev,
             (count(*) filter (where e.customer_type = 'new'))::int as nu,
             (count(*) filter (where e.customer_type = 'retention'))::int as ru,
             (count(*) filter (where e.on_hold))::int as hu
      from app.eligible_sales(v_month) e
      group by e.agent_id
    ),
    people as (
      select u.id, u.full_name, u.is_active from public.user_profiles u
      where (u.is_active and exists (select 1 from public.user_roles r where r.user_id = u.id and r.role_key in ('agent', 'team_leader')))
         or u.id in (select f.agent_id from f)
    )
    select p.id, p.full_name,
           coalesce((select t.name from public.teams t where t.team_leader_id = p.id and t.is_active order by t.name limit 1),
                    (select t.name from public.team_members m join public.teams t on t.id = m.team_id where m.user_id = p.id limit 1)),
           p.is_active, coalesce(f.n, 0), coalesce(f.rev, 0)::numeric, coalesce(f.nu, 0), coalesce(f.ru, 0), coalesce(f.hu, 0),
           app.performance_band(coalesce(f.n, 0)),
           (select t.target_value from public.targets t
             where t.agent_id = p.id and t.kpi = 'units' and t.period_start = v_month
               and t.period_end = (v_month + interval '1 month' - interval '1 day')::date)
    from people p
    left join f on f.agent_id = p.id
    where (app.permission_scope('targets.read') = 'all' or app.has_permission('targets.manage') or app.in_scope('targets.read', p.id))
    order by coalesce(f.n, 0) desc, p.full_name;
end;
$$;

-- Personal one-month units targets of the people the caller sees on the dashboard (D-42: used instead of the
-- Settings target where set).
create or replace function public.dashboard_unit_targets(p_month date)
returns table (user_id uuid, units_target numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
begin
  perform app.require_permission('dashboard.read');
  return query
    select t.agent_id, t.target_value
    from public.targets t
    where t.kpi = 'units' and t.agent_id is not null
      and t.period_start = v_month and t.period_end = (v_month + interval '1 month' - interval '1 day')::date
      and t.agent_id in (select su.user_id from app.scope_users('dashboard.read') su);
end;
$$;

-- Band settings and whether a month is frozen (finalized payroll, Phase 16) — for the screens.
create or replace function public.performance_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_active_user() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return jsonb_build_object(
    'target_units', coalesce((select (value #>> '{}')::int from public.app_settings where key = 'performance_target_units'), 20),
    'baseline_units', coalesce((select (value #>> '{}')::int from public.app_settings where key = 'performance_baseline_units'), 15),
    'current_month', app.business_month(now()));
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS, grants, change history
-- ---------------------------------------------------------------------------
alter table public.targets enable row level security;
revoke all on public.targets from anon, authenticated;
grant select on public.targets to authenticated;
create policy targets_read on public.targets for select to authenticated using (app.target_visible(agent_id, team_id));

select app.enable_change_log('public.targets');

revoke execute on function app.target_achieved(uuid, uuid, text, date, date), app.performance_band(int),
  app.target_visible(uuid, uuid) from public;
grant execute on function app.target_visible(uuid, uuid) to authenticated;

revoke execute on function public.save_target(jsonb), public.delete_target(uuid), public.target_progress(date),
  public.agent_month_bands(date), public.dashboard_unit_targets(date), public.performance_settings()
  from public, anon, authenticated, service_role;
grant execute on function public.save_target(jsonb), public.delete_target(uuid), public.target_progress(date),
  public.agent_month_bands(date), public.dashboard_unit_targets(date), public.performance_settings()
  to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261205090000', 'targets');

commit;

select 'Applied 20261205090000_targets successfully' as result;
