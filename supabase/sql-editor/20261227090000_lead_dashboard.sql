-- =====================================================================================
-- Sogasho Outdoor — database change 20261227090000_lead_dashboard
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261227090000_lead_dashboard.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261227090000') then
    raise exception 'Already applied: 20261227090000_lead_dashboard. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261226090000') then
    raise exception 'Apply 20261226090000_lead_follow_ups first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- Lead Management L3 — Branch Manager, Marketing Manager and the Lead Dashboard (owner "Agree, build L3",
-- 13 Dec 2026; D-59, T-61).
--  * Branch Manager (the voucher role, one branch): read-only access to the leads whose branch is their branch — list,
--    lead page with its timeline, dashboard — with phones masked (063 ••• 3456). Branch Staff: no lead access.
--  * Marketing Manager (new role): read-only, nationwide, full phone numbers (downloads come with the L4 report).
--  * Lead Dashboard: Team Leader (team), Branch Manager (branch), Marketing Manager and Super Admin (all). Leads
--    registered in the chosen month or year; Conversion % = converted ÷ registered.
--  Branch Managers read leads only through these functions (never the table directly), so the phone stays masked.

-- ---------------------------------------------------------------------------
-- Role and permissions
-- ---------------------------------------------------------------------------
insert into public.roles (key, name, description, sort_order) values
  ('marketing_manager', 'Marketing Manager', 'Reads every lead and the lead reports nationwide, with full phone numbers. Read-only.', 10)
on conflict (key) do nothing;

insert into public.permissions (key, module, description, sort_order) values
  ('leads.dashboard',   'leads', 'View the Lead Dashboard', 183),
  ('leads.read_branch', 'leads', 'View the leads of their own branch (read-only, phones masked)', 184)
on conflict (key) do nothing;

insert into public.role_permissions (role_key, permission_key, scope) values
  ('super_admin',       'leads.dashboard',   'all'),
  ('super_admin',       'leads.read_branch', 'all'),   -- every permission (matrix rule)
  ('team_leader',       'leads.dashboard',   'team'),
  ('branch_manager',    'leads.read',        'own'),
  ('branch_manager',    'leads.read_branch', 'own'),
  ('branch_manager',    'leads.dashboard',   'own'),
  ('marketing_manager', 'leads.read',        'all'),
  ('marketing_manager', 'leads.dashboard',   'all')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Who may see a lead, and its phone
-- ---------------------------------------------------------------------------
-- The caller's lead scope (agent own · Team Leader team · Marketing / Super Admin all) or, for a Branch Manager, the
-- leads whose branch is their own branch.
create or replace function app.lead_visible(p_agent uuid, p_branch uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_active_user() and app.has_permission('leads.read') and (
    app.in_scope('leads.read', p_agent)
    or (app.has_permission('leads.read_branch') and p_branch is not null and p_branch = app.my_branch()))
$$;

-- Full phone for whoever sees the lead through their scope (its agent, their Team Leader, Marketing, Super Admin);
-- masked for a Branch Manager seeing it through the branch.
create or replace function app.lead_phone_shown(p_agent uuid, p_phone text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case when app.in_scope('leads.read', p_agent) then p_phone else app.voucher_phone_masked(p_phone) end
$$;
revoke all on function app.lead_visible(uuid, uuid), app.lead_phone_shown(uuid, text) from public, anon;

-- ---------------------------------------------------------------------------
-- The list, one lead and the people filter now include the Branch Manager's branch
-- ---------------------------------------------------------------------------
create or replace function public.leads_overview(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
  v_stale timestamptz := now() - make_interval(days => app.lead_setting('lead_stale_days', 60));
  v_status text := nullif(p ->> 'status', '');
  v_outcome text := coalesce(nullif(p ->> 'outcome', ''), 'open');
  v_only_stale boolean := coalesce(p ->> 'stale', '') = '1';
  v_service text := nullif(p ->> 'service', '');
  v_branch uuid;
  v_agent uuid;
  v_city uuid;
  v_q text := lower(btrim(coalesce(p ->> 'q', '')));
  v_digits text;
  v_out jsonb;
begin
  if not app.is_active_user() or not app.has_permission('leads.read') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if v_outcome not in ('open', 'converted', 'lost', 'all') then raise exception 'LEAD_INVALID'; end if;
  begin
    v_branch := nullif(p ->> 'branch_id', '')::uuid;
    v_agent := nullif(p ->> 'agent_id', '')::uuid;
    v_city := nullif(p ->> 'city_id', '')::uuid;
    if v_service is not null and v_service <> 'other' then perform v_service::uuid; end if;
  exception when others then
    raise exception 'LEAD_INVALID';
  end;
  v_digits := regexp_replace(v_q, '\D', '', 'g');

  with base as (
    select l.*, (l.outcome = 'open' and l.last_activity_at < v_stale) as stale from public.leads l
    where app.lead_visible(l.agent_id, l.branch_id)
      and (v_service is null or (v_service = 'other' and l.product_id is null) or l.product_id::text = v_service)
      and (v_branch is null or l.branch_id = v_branch)
      and (v_agent is null or l.agent_id = v_agent)
      and (v_city is null or l.city_id = v_city)
      and (v_q = '' or lower(l.full_name) like '%' || v_q || '%' or lower(coalesce(l.business_name, '')) like '%' || v_q || '%'
           or lower(app.lead_number(l.lead_no)) = v_q
           -- Phone search only where the caller sees the full number.
           or (length(v_digits) >= 4 and app.in_scope('leads.read', l.agent_id) and l.phone like '%' || v_digits || '%')
           or (length(v_digits) >= 4 and v_digits like '0%' and app.in_scope('leads.read', l.agent_id) and l.phone like '%' || substr(v_digits, 2) || '%'))
  ),
  picked as (
    select b.* from base b
    where (v_status is null or b.status = v_status)
      and (v_outcome = 'all' or b.outcome = v_outcome)
      and (not v_only_stale or b.stale)
  ),
  shown as (select * from picked order by created_at desc limit 500)
  select jsonb_build_object(
    'counts', jsonb_build_object(
      'total', (select count(*) from base where outcome = 'open'),
      'hot', (select count(*) from base where outcome = 'open' and status = 'hot'),
      'potential', (select count(*) from base where outcome = 'open' and status = 'potential'),
      'cold', (select count(*) from base where outcome = 'open' and status = 'cold'),
      'due_today', (select count(*) from base where outcome = 'open' and next_follow_up = v_today),
      'overdue', (select count(*) from base where outcome = 'open' and next_follow_up < v_today),
      'stale', (select count(*) from base where stale),
      'converted', (select count(*) from base where outcome = 'converted')),
    'shown_total', (select count(*) from picked),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'lead_no', app.lead_number(s.lead_no), 'full_name', s.full_name, 'business_name', s.business_name,
        'customer_kind', s.customer_kind, 'phone', app.lead_phone_shown(s.agent_id, s.phone), 'service', coalesce(pr.code, s.service_other),
        'is_other', s.product_id is null, 'status', s.status, 'outcome', s.outcome, 'next_follow_up', s.next_follow_up, 'branch', b.name,
        'city', c.name, 'agent', u.full_name, 'existing_customer', s.existing_customer_id is not null, 'created_at', s.created_at, 'stale', s.stale)
        order by s.created_at desc)
      from shown s
      left join public.products pr on pr.id = s.product_id
      join public.branches b on b.id = s.branch_id
      join public.cities c on c.id = s.city_id
      join public.user_profiles u on u.id = s.agent_id), '[]'::jsonb))
  into v_out;
  return v_out;
end;
$$;

create or replace function public.lead_get(p_lead uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_l public.leads;
  v_wide boolean := coalesce(app.permission_scope('leads.update'), 'own') in ('team', 'all');
  v_may boolean;
begin
  if not app.is_active_user() or not app.has_permission('leads.read') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select * into v_l from public.leads where id = p_lead;
  if not found or not app.lead_visible(v_l.agent_id, v_l.branch_id) then return null; end if;
  v_may := app.has_permission('leads.update') and app.in_scope('leads.update', v_l.agent_id);
  return (
    select jsonb_build_object(
      'id', v_l.id, 'lead_no', app.lead_number(v_l.lead_no), 'customer_kind', v_l.customer_kind, 'full_name', v_l.full_name,
      'business_name', v_l.business_name, 'phone', app.lead_phone_shown(v_l.agent_id, v_l.phone), 'product_id', v_l.product_id,
      'service', coalesce(pr.code, v_l.service_other), 'service_other', v_l.service_other, 'city_id', v_l.city_id, 'city', c.name,
      'branch_id', v_l.branch_id, 'branch', b.name, 'district_id', v_l.district_id, 'district', d.name, 'area', v_l.area,
      'status', v_l.status, 'outcome', v_l.outcome, 'next_follow_up', v_l.next_follow_up, 'notes', v_l.notes,
      'existing_customer', v_l.existing_customer_id is not null, 'agent_id', v_l.agent_id, 'agent', u.full_name,
      'created_at', v_l.created_at, 'last_activity_at', v_l.last_activity_at,
      'stale', v_l.outcome = 'open' and v_l.last_activity_at < now() - make_interval(days => app.lead_setting('lead_stale_days', 60)),
      'lost_reason', (select name from public.lead_lost_reasons where id = v_l.lost_reason_id), 'lost_at', v_l.lost_at,
      'converted_sale_id', v_l.converted_sale_id, 'converted_at', v_l.converted_at,
      'can_edit', v_l.outcome = 'open' and v_may,
      'can_follow_up', v_l.outcome = 'open' and v_may and not app.is_super_admin(auth.uid()),
      'can_reassign', v_l.outcome = 'open' and v_may and v_wide,
      'can_reopen', v_l.outcome = 'lost' and v_may and v_wide,
      'events', coalesce((
        select jsonb_agg(jsonb_build_object('action', e.action, 'details', e.details, 'actor', a.full_name, 'occurred_at', e.occurred_at,
                                            'follow_up', case when f.id is null then null else jsonb_build_object(
                                              'method', f.method, 'reached', f.reached, 'comment', f.comment,
                                              'next_follow_up', f.next_follow_up, 'status_after', f.status_after) end)
                         order by e.occurred_at desc, e.id)
        from public.lead_events e
        left join public.user_profiles a on a.id = e.actor_id
        left join public.lead_follow_ups f on e.action = 'follow_up' and f.id = (e.details ->> 'follow_up_id')::uuid
        where e.lead_id = v_l.id), '[]'::jsonb))
    from public.cities c, public.branches b, public.districts d, public.user_profiles u
    left join public.products pr on pr.id = v_l.product_id
    where c.id = v_l.city_id and b.id = v_l.branch_id and d.id = v_l.district_id and u.id = v_l.agent_id);
end;
$$;

create or replace function public.lead_people()
returns table (id uuid, full_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct u.id, u.full_name from public.leads l join public.user_profiles u on u.id = l.agent_id
  where app.lead_visible(l.agent_id, l.branch_id)
  order by u.full_name
$$;

-- ---------------------------------------------------------------------------
-- Lead Dashboard
-- ---------------------------------------------------------------------------
-- p: { period: 'YYYY-MM' | 'YYYY', city_id, branch_id, agent_id, service }. Leads registered in the period (East
-- Africa Time) that the caller may see. Overdue / due today / No activity describe those leads today.
create or replace function public.lead_dashboard(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
  v_stale timestamptz := now() - make_interval(days => app.lead_setting('lead_stale_days', 60));
  v_period text := coalesce(p ->> 'period', '');
  v_year boolean;
  v_from date;
  v_to date;
  v_service text := nullif(p ->> 'service', '');
  v_branch uuid;
  v_agent uuid;
  v_city uuid;
  v_out jsonb;
begin
  if not app.is_active_user() or not app.has_permission('leads.dashboard') or not app.has_permission('leads.read') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  begin
    if v_period ~ '^\d{4}$' then
      v_year := true;
      v_from := make_date(v_period::int, 1, 1);
      v_to := make_date(v_period::int, 12, 31);
    elsif v_period ~ '^\d{4}-\d{2}$' then
      v_year := false;
      v_from := (v_period || '-01')::date;
      v_to := (v_from + interval '1 month' - interval '1 day')::date;
    else
      raise exception 'LEAD_INVALID';
    end if;
    v_branch := nullif(p ->> 'branch_id', '')::uuid;
    v_agent := nullif(p ->> 'agent_id', '')::uuid;
    v_city := nullif(p ->> 'city_id', '')::uuid;
    if v_service is not null and v_service <> 'other' then perform v_service::uuid; end if;
  exception when others then
    raise exception 'LEAD_INVALID';
  end;

  with base as (
    select l.*, (l.created_at at time zone 'Africa/Mogadishu')::date as day,
           (l.outcome = 'open' and l.last_activity_at < v_stale) as stale,
           (l.outcome = 'open' and l.next_follow_up < v_today) as overdue
    from public.leads l
    where app.lead_visible(l.agent_id, l.branch_id)
      and (l.created_at at time zone 'Africa/Mogadishu')::date between v_from and v_to
      and (v_service is null or (v_service = 'other' and l.product_id is null) or l.product_id::text = v_service)
      and (v_branch is null or l.branch_id = v_branch)
      and (v_agent is null or l.agent_id = v_agent)
      and (v_city is null or l.city_id = v_city)
  ),
  perf as (
    -- One row per group: leads, Hot, converted, overdue.
    select 'agent' as dim, b.agent_id::text as key, count(*)::int as leads, (count(*) filter (where b.status = 'hot'))::int as hot,
           (count(*) filter (where b.outcome = 'converted'))::int as converted, (count(*) filter (where b.overdue))::int as overdue
    from base b group by b.agent_id
    union all
    select 'branch', b.branch_id::text, count(*)::int, (count(*) filter (where b.status = 'hot'))::int,
           (count(*) filter (where b.outcome = 'converted'))::int, (count(*) filter (where b.overdue))::int
    from base b group by b.branch_id
    union all
    select 'city', b.city_id::text, count(*)::int, (count(*) filter (where b.status = 'hot'))::int,
           (count(*) filter (where b.outcome = 'converted'))::int, (count(*) filter (where b.overdue))::int
    from base b group by b.city_id
  )
  select jsonb_build_object(
    'from', v_from, 'to', v_to, 'year', v_year,
    'tiles', jsonb_build_object(
      'total', (select count(*) from base),
      'hot', (select count(*) from base where status = 'hot'),
      'potential', (select count(*) from base where status = 'potential'),
      'cold', (select count(*) from base where status = 'cold'),
      'converted', (select count(*) from base where outcome = 'converted'),
      'lost', (select count(*) from base where outcome = 'lost'),
      'open', (select count(*) from base where outcome = 'open'),
      'due_today', (select count(*) from base where outcome = 'open' and next_follow_up = v_today),
      'overdue', (select count(*) from base where overdue),
      'stale', (select count(*) from base where stale)),
    'services', coalesce((
      select jsonb_agg(jsonb_build_object('label', x.label, 'n', x.n, 'other', x.other) order by x.other, x.sort, x.label)
      from (select coalesce(pr.code, 'other') as label, pr.product_id is null as other, coalesce(pr.sort_order, 999) as sort, count(*)::int as n
            from base b left join (select id as product_id, code, sort_order from public.products) pr on pr.product_id = b.product_id
            group by 1, 2, 3) x), '[]'::jsonb),
    'trend', coalesce((
      select jsonb_agg(jsonb_build_object('key', x.k, 'n', x.n) order by x.k)
      from (select case when v_year then to_char(b.day, 'YYYY-MM') else to_char(b.day, 'YYYY-MM-DD') end as k, count(*)::int as n
            from base b group by 1) x), '[]'::jsonb),
    'agents', coalesce((
      select jsonb_agg(jsonb_build_object('name', u.full_name, 'team', tm.name, 'leads', pf.leads, 'hot', pf.hot, 'converted', pf.converted,
                                          'overdue', pf.overdue) order by pf.leads desc, u.full_name)
      from perf pf join public.user_profiles u on u.id = pf.key::uuid
      left join lateral (select t.name from public.team_members m join public.teams t on t.id = m.team_id
                         where m.user_id = u.id order by t.name limit 1) tm on true
      where pf.dim = 'agent'), '[]'::jsonb),
    'branches', coalesce((
      select jsonb_agg(jsonb_build_object('name', br.name, 'city', c.name, 'leads', pf.leads, 'hot', pf.hot, 'converted', pf.converted,
                                          'overdue', pf.overdue) order by pf.leads desc, br.name)
      from perf pf join public.branches br on br.id = pf.key::uuid join public.cities c on c.id = br.city_id
      where pf.dim = 'branch'), '[]'::jsonb),
    'cities', coalesce((
      select jsonb_agg(jsonb_build_object('name', c.name, 'leads', pf.leads, 'hot', pf.hot, 'converted', pf.converted,
                                          'overdue', pf.overdue) order by pf.leads desc, c.name)
      from perf pf join public.cities c on c.id = pf.key::uuid
      where pf.dim = 'city'), '[]'::jsonb),
    'lost_reasons', coalesce((
      select jsonb_agg(jsonb_build_object('reason', x.name, 'n', x.n) order by x.n desc, x.name)
      from (select r.name, count(*)::int as n from base b join public.lead_lost_reasons r on r.id = b.lost_reason_id
            where b.outcome = 'lost' group by r.name) x), '[]'::jsonb))
  into v_out;
  return v_out;
end;
$$;

revoke execute on function public.lead_dashboard(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.lead_dashboard(jsonb) to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261227090000', 'lead_dashboard');

commit;

select 'Applied 20261227090000_lead_dashboard successfully' as result;
