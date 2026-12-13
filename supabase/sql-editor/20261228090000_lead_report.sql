-- =====================================================================================
-- Sogasho Outdoor — database change 20261228090000_lead_report
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261228090000_lead_report.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261228090000') then
    raise exception 'Already applied: 20261228090000_lead_report. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261227090000') then
    raise exception 'Apply 20261227090000_lead_dashboard first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- Lead Management L4 — the Leads report (owner "Agree, build L4", 13 Dec 2026; D-59, T-62).
--  * Reports → Leads: leads registered in the report period (East Africa Time), filtered by city, branch, agent,
--    service and outcome. Totals grouped by agent, team, branch, city, service, day or month; one row per lead; and
--    every follow-up of those leads (Excel only). Excel / CSV / PDF downloads are written to the Export Log.
--  * Who: Marketing Manager and Super Admin (every lead, full phones), Team Leader (their team, full phones), Branch
--    Manager (their branch, phones masked — L4 answer a). Sales Agents: no report.
--  * The Marketing Manager and the Branch Manager get "View reports" and "Export reports"; the other reports stay
--    closed to them because each needs its own data permission (sales, stock, audit, surveys, vouchers, leave).
--  Visibility and phone masking reuse app.lead_visible and app.lead_phone_shown (L3), so the report never shows more
--  than the Leads list.

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------
insert into public.role_permissions (role_key, permission_key, scope) values
  ('marketing_manager', 'reports.read',   'all'),
  ('marketing_manager', 'reports.export', 'all'),
  ('branch_manager',    'reports.read',   'own'),
  ('branch_manager',    'reports.export', 'own')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- The report in the catalogue and the Export Log
-- ---------------------------------------------------------------------------
create or replace function app.report_allowed(p_report text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_active_user() and app.has_permission('reports.read') and case p_report
    when 'sales' then app.has_permission('sales.read')
    when 'classification' then app.has_permission('sales.read')
    when 'agents' then app.has_permission('sales.read')
    when 'free_month' then app.has_permission('sales.read')
    when 'refunds' then app.has_permission('sales.read')
    when 'follow_up' then app.has_permission('sales.read')
    when 'audit' then app.has_permission('audit.read')
    when 'export_log' then app.has_permission('audit.read')
    when 'stock' then coalesce(app.permission_scope('stock.read'), 'own') <> 'own'
    when 'leave' then app.permission_scope('leave.review') is not distinct from 'all'
    when 'surveys' then app.has_permission('surveys.read')
    when 'vouchers' then coalesce(app.permission_scope('vouchers.read'), 'own') <> 'own'
    -- Leads (L4): more than one's own leads — Team Leader, Marketing, Super Admin — or a Branch Manager's branch.
    when 'leads' then app.has_permission('leads.read')
                      and (coalesce(app.permission_scope('leads.read'), 'own') <> 'own' or app.has_permission('leads.read_branch'))
    else false
  end
$$;

create or replace function public.report_catalogue()
returns table (report text, can_export boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select r, app.has_permission('reports.export') and (r <> 'surveys' or app.has_permission('surveys.export'))
  from unnest(array['sales', 'classification', 'agents', 'free_month', 'refunds', 'follow_up', 'stock', 'audit', 'leave', 'surveys', 'vouchers',
                    'leads', 'export_log']) r
  where app.report_allowed(r)
$$;

alter table public.export_log drop constraint export_log_report_check;
alter table public.export_log add constraint export_log_report_check check (report in (
  'sales', 'classification', 'agents', 'audit', 'refunds', 'stock', 'follow_up', 'free_month', 'export_log', 'payroll', 'payslip', 'leave',
  'survey_submissions', 'survey_leads', 'surveys', 'vouchers', 'voucher_redemptions', 'leads'));

-- ---------------------------------------------------------------------------
-- The leads behind the report
-- ---------------------------------------------------------------------------
-- Leads the caller may see, registered in the period, with the filters. p: the report period (app.report_period),
-- city_id, branch_id, agent_id, service (a product id or 'other'), status = the outcome (open · converted · lost).
create or replace function app.lead_report_facts(p jsonb)
returns table (lead_id uuid, agent_id uuid, branch_id uuid, city_id uuid, product_id uuid, status text, outcome text, day date,
               due_today boolean, overdue boolean, stale boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
  v_stale timestamptz := now() - make_interval(days => app.lead_setting('lead_stale_days', 60));
  v_from date;
  v_to date;
  v_city uuid;
  v_branch uuid;
  v_agent uuid;
  v_service text := nullif(p ->> 'service', '');
  v_outcome text := nullif(p ->> 'status', '');
begin
  perform app.require_report('leads');
  select r.from_date, r.to_date into v_from, v_to from app.report_period(p) r;
  begin
    v_city := nullif(p ->> 'city_id', '')::uuid;
    v_branch := nullif(p ->> 'branch_id', '')::uuid;
    v_agent := nullif(p ->> 'agent_id', '')::uuid;
    if v_service is not null and v_service <> 'other' then perform v_service::uuid; end if;
  exception when others then
    raise exception 'LEAD_INVALID';
  end;
  if v_outcome is not null and v_outcome not in ('open', 'converted', 'lost') then raise exception 'LEAD_INVALID'; end if;

  return query
    select l.id, l.agent_id, l.branch_id, l.city_id, l.product_id, l.status, l.outcome,
           (l.created_at at time zone 'Africa/Mogadishu')::date,
           (l.outcome = 'open' and l.next_follow_up = v_today),
           (l.outcome = 'open' and l.next_follow_up < v_today),
           (l.outcome = 'open' and l.last_activity_at < v_stale)
    from public.leads l
    where app.lead_visible(l.agent_id, l.branch_id)
      and (l.created_at at time zone 'Africa/Mogadishu')::date between v_from and v_to
      and (v_city is null or l.city_id = v_city)
      and (v_branch is null or l.branch_id = v_branch)
      and (v_agent is null or l.agent_id = v_agent)
      and (v_service is null or (v_service = 'other' and l.product_id is null) or l.product_id::text = v_service)
      and (v_outcome is null or l.outcome = v_outcome);
end;
$$;

-- The first team of a person (the same rule as the Lead Dashboard).
create or replace function app.lead_team_name(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select t.name from public.team_members m join public.teams t on t.id = m.team_id where m.user_id = p_user order by t.name limit 1
$$;

-- ---------------------------------------------------------------------------
-- Totals: one row per agent · team · branch · city · service · day · month, or the one 'total' row
-- ---------------------------------------------------------------------------
create or replace function public.report_leads(p jsonb, p_group text default 'total')
returns table (label text, detail text, sort_key text, leads int, hot int, potential int, cold int, open int, converted int, lost int,
               due_today int, overdue int, stale int)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_group not in ('agent', 'team', 'branch', 'city', 'service', 'day', 'month', 'total') then raise exception 'LEAD_INVALID'; end if;
  return query
    with f as (select * from app.lead_report_facts(p)),
    keyed as (
      select case p_group
               when 'agent' then f.agent_id::text
               when 'team' then app.lead_team_name(f.agent_id)
               when 'branch' then f.branch_id::text
               when 'city' then f.city_id::text
               when 'service' then f.product_id::text
               when 'day' then to_char(f.day, 'YYYY-MM-DD')
               when 'month' then to_char(f.day, 'YYYY-MM')
               else 'total' end as k, f.*
      from f
    ),
    g as (
      select k.k, count(*)::int as n, (count(*) filter (where k.status = 'hot'))::int as hot,
             (count(*) filter (where k.status = 'potential'))::int as potential, (count(*) filter (where k.status = 'cold'))::int as cold,
             (count(*) filter (where k.outcome = 'open'))::int as open, (count(*) filter (where k.outcome = 'converted'))::int as converted,
             (count(*) filter (where k.outcome = 'lost'))::int as lost, (count(*) filter (where k.due_today))::int as due_today,
             (count(*) filter (where k.overdue))::int as overdue, (count(*) filter (where k.stale))::int as stale
      from keyed k group by k.k
    )
    select case p_group
             when 'agent' then u.full_name
             when 'branch' then br.name
             when 'city' then c.name
             when 'service' then pr.code
             when 'total' then null
             else g.k end,
           case p_group
             when 'agent' then app.lead_team_name(u.id)
             when 'branch' then bc.name
             else null end,
           case p_group
             when 'day' then g.k
             when 'month' then g.k
             when 'service' then lpad(coalesce(pr.sort_order, 9999)::text, 6, '0')
             else lpad((999999 - g.n)::text, 6, '0') || coalesce(u.full_name, br.name, c.name, g.k, '~') end,
           g.n, g.hot, g.potential, g.cold, g.open, g.converted, g.lost, g.due_today, g.overdue, g.stale
    from g
    left join public.user_profiles u on p_group = 'agent' and u.id::text = g.k
    left join public.branches br on p_group = 'branch' and br.id::text = g.k
    left join public.cities bc on bc.id = br.city_id
    left join public.cities c on p_group = 'city' and c.id::text = g.k
    left join public.products pr on p_group = 'service' and pr.id::text = g.k
    order by 3, 1;
end;
$$;

-- ---------------------------------------------------------------------------
-- One row per lead (newest first). Phones: full in the caller's lead scope, masked for a Branch Manager.
-- ---------------------------------------------------------------------------
create or replace function public.report_lead_rows(p jsonb)
returns table (lead_no text, created_at timestamptz, full_name text, business_name text, phone text, customer_kind text,
               existing_customer boolean, service text, status text, outcome text, lost_reason text, lost_at timestamptz,
               converted_at timestamptz, sold_by text, sold_product text, next_follow_up date, overdue boolean,
               last_activity_at timestamptz, stale boolean, follow_ups int, agent text, team text, branch text, city text,
               district text, area text, notes text)
language sql
stable
security definer
set search_path = ''
as $$
  select app.lead_number(l.lead_no), l.created_at, l.full_name, l.business_name, app.lead_phone_shown(l.agent_id, l.phone), l.customer_kind,
         l.existing_customer_id is not null, coalesce(pr.code, l.service_other), l.status, l.outcome, lr.name, l.lost_at,
         l.converted_at, su.full_name, sp.code, l.next_follow_up, f.overdue, l.last_activity_at, f.stale,
         (select count(*)::int from public.lead_follow_ups x where x.lead_id = l.id), u.full_name, app.lead_team_name(l.agent_id),
         br.name, c.name, d.name, l.area, l.notes
  from app.lead_report_facts(p) f
  join public.leads l on l.id = f.lead_id
  join public.user_profiles u on u.id = l.agent_id
  join public.branches br on br.id = l.branch_id
  join public.cities c on c.id = l.city_id
  join public.districts d on d.id = l.district_id
  left join public.products pr on pr.id = l.product_id
  left join public.lead_lost_reasons lr on lr.id = l.lost_reason_id
  left join public.sales s on s.id = l.converted_sale_id
  left join public.user_profiles su on su.id = s.agent_id
  left join public.products sp on sp.id = s.product_id
  order by l.created_at desc, l.lead_no desc
$$;

-- ---------------------------------------------------------------------------
-- Every follow-up of those leads, oldest first per lead (the Excel "Follow-ups" sheet, L4 answer b)
-- ---------------------------------------------------------------------------
create or replace function public.report_lead_follow_ups(p jsonb)
returns table (lead_no text, full_name text, recorded_at timestamptz, method text, reached boolean, comment text,
               status_before text, status_after text, next_follow_up date, lost_reason text, recorded_by text, agent text)
language sql
stable
security definer
set search_path = ''
as $$
  select app.lead_number(l.lead_no), l.full_name, x.created_at, x.method, x.reached, x.comment, x.status_before, x.status_after,
         x.next_follow_up, lr.name, rb.full_name, u.full_name
  from app.lead_report_facts(p) f
  join public.leads l on l.id = f.lead_id
  join public.lead_follow_ups x on x.lead_id = l.id
  join public.user_profiles rb on rb.id = x.created_by
  join public.user_profiles u on u.id = l.agent_id
  left join public.lead_lost_reasons lr on lr.id = x.lost_reason_id
  order by l.created_at desc, l.lead_no desc, x.created_at
$$;

revoke all on function app.lead_report_facts(jsonb), app.lead_team_name(uuid) from public, anon;
revoke execute on function public.report_leads(jsonb, text), public.report_lead_rows(jsonb), public.report_lead_follow_ups(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.report_leads(jsonb, text), public.report_lead_rows(jsonb), public.report_lead_follow_ups(jsonb)
  to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261228090000', 'lead_report');

commit;

select 'Applied 20261228090000_lead_report successfully' as result;
