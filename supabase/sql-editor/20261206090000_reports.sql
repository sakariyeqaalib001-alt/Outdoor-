-- =====================================================================================
-- Sogasho Outdoor — database change 20261206090000_reports
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261206090000_reports.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261206090000') then
    raise exception 'Already applied: 20261206090000_reports. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261205090000') then
    raise exception 'Apply 20261205090000_targets first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- Phase 15 — Reports and exports (BRD §6.14 FR-REP-01…05, §9.2, D-24, D-26; SDD §14.3; Roadmap Phase 15; T-32).
--
-- export_log                : append-only; one row per CSV / XLSX download (user, report, format, filters, rows, time).
--                             Written only by public.log_export, which checks reports.export AND the report's own data
--                             permission (app.report_allowed). Read by audit.read (Auditor, Super Admin).
-- app.report_period         : week (current, start day from Settings) · month · quarter · half · year (around an anchor
--                             month) · custom dates. Month-based periods use counting months, date-based ones the
--                             submission date — the same two bases as the dashboard, so equal filters give equal totals.
-- app.report_sales_facts    : the dashboard's eligible-sale facts (app.eligible_sale_facts, BR-14) in the caller's scope
--                             (reports.read ∩ sales.read) with the period and the filters city, branch, product, plan
--                             (= price), agent.
-- public.report_*           : one function per report of the catalogue; phone and Index are masked unless the caller
--                             may read that customer (customers.read).
-- Payroll and leave reports arrive with Phases 16 and 17.

-- ---------------------------------------------------------------------------
-- Export log
-- ---------------------------------------------------------------------------
create table public.export_log (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.user_profiles (id),
  report     text not null check (report in ('sales', 'classification', 'agents', 'audit', 'refunds', 'stock', 'follow_up', 'free_month', 'export_log')),
  format     text not null check (format in ('csv', 'xlsx')),
  filters    jsonb not null default '{}'::jsonb check (jsonb_typeof(filters) = 'object'),
  row_count  int not null check (row_count >= 0),
  created_at timestamptz not null default now()
);
create index export_log_created_idx on public.export_log (created_at desc);
create trigger export_log_append_only before update or delete on public.export_log for each row execute function app.prevent_change();
create trigger export_log_no_truncate before truncate on public.export_log for each statement execute function app.prevent_change();
comment on table public.export_log is 'Every report export (FR-REP-04): who, what, when, which filters, how many rows. Append-only.';

-- ---------------------------------------------------------------------------
-- Period (FR-REP-01, FR-REP-05)
-- ---------------------------------------------------------------------------
-- p: { period: week|month|quarter|half|year|custom, at?: 'YYYY-MM-01' (anchor month, default current), from?, to? }
create or replace function app.report_period(p jsonb)
returns table (basis text, from_date date, to_date date, from_month date, to_month date)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
  v_at date;
  v_start text;
  v_from date;
  v_to date;
  v_m int;
begin
  begin
    v_at := date_trunc('month', coalesce(nullif(p ->> 'at', '')::date, v_today))::date;
  exception when others then
    raise exception 'PERIOD_INVALID';
  end;
  if v_at > date_trunc('month', v_today)::date then raise exception 'PERIOD_INVALID'; end if;
  v_m := extract(month from v_at)::int;
  case coalesce(p ->> 'period', 'month')
    when 'week' then
      select value #>> '{}' into v_start from public.app_settings where key = 'week_start_day';
      v_from := v_today - ((extract(dow from v_today)::int
        - (array_position(array['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'], coalesce(v_start, 'saturday')) - 1)
        + 7) % 7);
      return query select 'date'::text, v_from, v_today, null::date, null::date;
    when 'month' then
      return query select 'month'::text, v_at, (v_at + interval '1 month' - interval '1 day')::date, v_at, v_at;
    when 'quarter' then
      v_from := make_date(extract(year from v_at)::int, ((v_m - 1) / 3) * 3 + 1, 1);
      return query select 'month'::text, v_from, (v_from + interval '3 months' - interval '1 day')::date, v_from, (v_from + interval '2 months')::date;
    when 'half' then
      v_from := make_date(extract(year from v_at)::int, case when v_m <= 6 then 1 else 7 end, 1);
      return query select 'month'::text, v_from, (v_from + interval '6 months' - interval '1 day')::date, v_from, (v_from + interval '5 months')::date;
    when 'year' then
      v_from := make_date(extract(year from v_at)::int, 1, 1);
      return query select 'month'::text, v_from, make_date(extract(year from v_at)::int, 12, 31), v_from, make_date(extract(year from v_at)::int, 12, 1);
    when 'custom' then
      begin
        v_from := (p ->> 'from')::date;
        v_to := (p ->> 'to')::date;
      exception when others then
        raise exception 'PERIOD_INVALID';
      end;
      if v_from is null or v_to is null or v_from > v_to or v_to > v_today or v_to - v_from > 366 then
        raise exception 'PERIOD_INVALID';
      end if;
      return query select 'date'::text, v_from, v_to, null::date, null::date;
    else
      raise exception 'PERIOD_INVALID';
  end case;
end;
$$;

-- ---------------------------------------------------------------------------
-- Who may open which report (data permission on top of reports.read)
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
    else false
  end
$$;

create or replace function app.require_report(p_report text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.report_allowed(p_report) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
end;
$$;

-- The reports the caller may open, and whether they may export them.
create or replace function public.report_catalogue()
returns table (report text, can_export boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select r, app.has_permission('reports.export')
  from unnest(array['sales', 'classification', 'agents', 'free_month', 'refunds', 'follow_up', 'stock', 'audit', 'export_log']) r
  where app.report_allowed(r)
$$;

-- Users whose records the caller may report on: reports.read scope ∩ sales.read scope.
create or replace function app.report_users()
returns table (user_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select a.user_id from app.scope_users('reports.read') a
  intersect
  select b.user_id from app.scope_users('sales.read') b
$$;

-- Sales Agents and Team Leaders the caller may report on (the agent filter list), active or not.
create or replace function public.report_people()
returns table (user_id uuid, full_name text, city_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.has_permission('reports.read') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    select u.id, u.full_name, u.city_id from public.user_profiles u
    where u.id in (select r.user_id from app.report_users() r)
      and (exists (select 1 from public.user_roles q where q.user_id = u.id and q.role_key in ('agent', 'team_leader'))
           or exists (select 1 from public.sales s where s.agent_id = u.id))
    order by u.full_name;
end;
$$;

-- Plan filter ("price", FR-REP-01).
create or replace function app.report_plan(p jsonb)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select app.dashboard_filter(p, 'plan_id')
$$;

-- Masked phone / Index unless the caller may read the customer (SDD §23.2).
create or replace function app.masked(p_value text, p_customer uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case when p_value is null then null
              when app.can_read_customer(p_customer) then p_value
              else '••••' || right(p_value, 3) end
$$;

-- ---------------------------------------------------------------------------
-- Eligible sales for reports (BR-14): the dashboard's facts, the report scope, period and filters
-- ---------------------------------------------------------------------------
create or replace function app.report_sales_facts(p jsonb)
returns table (
  sale_id uuid, agent_id uuid, team_id uuid, city_id uuid, branch_id uuid, product_id uuid, plan_id uuid, customer_type text,
  amount numeric, counting_month date, submitted_on date, on_hold boolean, free_month boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with r as (select * from app.report_period(p))
  select f.sale_id, f.agent_id, f.team_id, f.city_id, f.branch_id, f.product_id, s.plan_id, f.customer_type, f.amount,
         f.counting_month, f.submitted_on, f.on_hold, s.free_month
  from app.eligible_sale_facts() f
  join public.sales s on s.id = f.sale_id
  cross join r
  where f.agent_id in (select u.user_id from app.report_users() u)
    and ((r.basis = 'month' and f.counting_month between r.from_month and r.to_month)
      or (r.basis = 'date' and f.submitted_on between r.from_date and r.to_date))
    and (app.dashboard_filter(p, 'city_id') is null or f.city_id = app.dashboard_filter(p, 'city_id'))
    and (app.dashboard_filter(p, 'branch_id') is null or f.branch_id = app.dashboard_filter(p, 'branch_id'))
    and (app.dashboard_filter(p, 'agent_id') is null or f.agent_id = app.dashboard_filter(p, 'agent_id'))
    and (app.dashboard_filter(p, 'product_id') is null or f.product_id = app.dashboard_filter(p, 'product_id'))
    and (app.report_plan(p) is null or s.plan_id = app.report_plan(p))
$$;

-- ---------------------------------------------------------------------------
-- Sales performance and free-month sales (§9.2)
-- ---------------------------------------------------------------------------
-- p_group: total | city | branch | product | plan | agent | month. p_free_only: free-month sales only.
create or replace function public.report_sales_summary(p jsonb, p_group text default 'total', p_free_only boolean default false)
returns table (
  key text, label text, detail text, units int, revenue numeric, new_units int, retention_units int, free_month_units int, on_hold_units int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_report(case when p_free_only then 'free_month' else 'sales' end);
  if p_group not in ('total', 'city', 'branch', 'product', 'plan', 'agent', 'month') then raise exception 'GROUP_INVALID'; end if;
  return query
    with f as (select * from app.report_sales_facts(p) x where not p_free_only or x.free_month),
    g as (
      select case p_group when 'city' then f.city_id::text when 'branch' then f.branch_id::text when 'product' then f.product_id::text
                          when 'plan' then f.plan_id::text when 'agent' then f.agent_id::text
                          when 'month' then coalesce(f.counting_month, date_trunc('month', f.submitted_on)::date)::text else 'total' end as k,
             count(*)::int as u, coalesce(sum(f.amount), 0)::numeric as rev,
             (count(*) filter (where f.customer_type = 'new'))::int as nu,
             (count(*) filter (where f.customer_type = 'retention'))::int as ru,
             (count(*) filter (where f.free_month))::int as fu,
             (count(*) filter (where f.on_hold))::int as hu
      from f
      group by 1
    )
    select g.k,
           case p_group when 'city' then (select c.name from public.cities c where c.id::text = g.k)
                        when 'branch' then (select b.name from public.branches b where b.id::text = g.k)
                        when 'product' then (select pr.code from public.products pr where pr.id::text = g.k)
                        when 'plan' then (select pr.code || ' · ' || pl.name from public.plans pl join public.products pr on pr.id = pl.product_id where pl.id::text = g.k)
                        when 'agent' then (select u.full_name from public.user_profiles u where u.id::text = g.k)
                        else g.k end,
           case p_group when 'branch' then (select c.name from public.branches b join public.cities c on c.id = b.city_id where b.id::text = g.k)
                        when 'agent' then (select t.name from public.team_members m join public.teams t on t.id = m.team_id where m.user_id::text = g.k)
                        end,
           g.u, g.rev, g.nu, g.ru, g.fu, g.hu
    from g
    order by g.u desc, g.rev desc, 2;
end;
$$;

-- The sales behind the figures (FR-REP-03), newest first. Callers page through with a range.
create or replace function public.report_sales_rows(p jsonb, p_free_only boolean default false)
returns table (
  sale_id uuid, submitted_at timestamptz, approved_at timestamptz, counting_month date, agent text, team text, city text, branch text,
  product text, plan text, unit_price numeric, months_paid int, customer_type text, customer_name text, phone text, index_number text,
  amount numeric, free_month boolean, on_hold boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_report(case when p_free_only then 'free_month' else 'sales' end);
  return query
    select s.id, s.submitted_at, s.approved_at, f.counting_month, u.full_name, t.name, c.name, b.name, pr.code, pl.name, s.unit_price,
           s.months_paid, s.customer_type, s.customer_name,
           app.masked(app.current_identifier(s.customer_id, 'phone'), s.customer_id),
           app.masked(app.current_identifier(s.customer_id, 'index'), s.customer_id),
           s.amount_collected, s.free_month, f.on_hold
    from app.report_sales_facts(p) f
    join public.sales s on s.id = f.sale_id
    join public.user_profiles u on u.id = s.agent_id
    left join public.teams t on t.id = s.team_id
    join public.cities c on c.id = s.city_id
    join public.branches b on b.id = s.branch_id
    join public.products pr on pr.id = s.product_id
    join public.plans pl on pl.id = s.plan_id
    where not p_free_only or f.free_month
    order by s.approved_at desc, s.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Customer classification (FR-REP-02): New vs Retention with follow-up outcomes
-- ---------------------------------------------------------------------------
create or replace function public.report_classification(p jsonb)
returns table (
  customer_type text, units int, revenue numeric, follow_up_due int, active int, expire int, not_reached int, not_reviewed int, open int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
  v_cur date := app.business_month(now());
begin
  perform app.require_report('classification');
  select * into r from app.report_period(p);
  return query
    with s as (
      select f.customer_type as ct, count(*)::int as n, coalesce(sum(f.amount), 0)::numeric as rev from app.report_sales_facts(p) f group by 1
    ),
    fu as (
      select x.customer_type as ct, count(*)::int as due,
             (count(*) filter (where x.outcome = 'active'))::int as act,
             (count(*) filter (where x.outcome = 'expire'))::int as exp,
             (count(*) filter (where x.outcome = 'not_reached'))::int as nr,
             (count(*) filter (where x.outcome is null and x.due_month < v_cur))::int as nrev,
             (count(*) filter (where x.outcome is null and x.due_month >= v_cur))::int as op
      from public.follow_ups x
      join public.sales sa on sa.id = x.sale_id
      where x.due_month between coalesce(r.from_month, date_trunc('month', r.from_date)::date)
                            and coalesce(r.to_month, date_trunc('month', r.to_date)::date)
        and x.agent_id in (select u.user_id from app.report_users() u)
        and (app.dashboard_filter(p, 'city_id') is null or x.city_id = app.dashboard_filter(p, 'city_id'))
        and (app.dashboard_filter(p, 'branch_id') is null or x.branch_id = app.dashboard_filter(p, 'branch_id'))
        and (app.dashboard_filter(p, 'agent_id') is null or x.agent_id = app.dashboard_filter(p, 'agent_id'))
        and (app.dashboard_filter(p, 'product_id') is null or x.product_id = app.dashboard_filter(p, 'product_id'))
        and (app.report_plan(p) is null or sa.plan_id = app.report_plan(p))
      group by 1
    )
    select t.code, coalesce(s.n, 0), coalesce(s.rev, 0)::numeric, coalesce(fu.due, 0), coalesce(fu.act, 0), coalesce(fu.exp, 0),
           coalesce(fu.nr, 0), coalesce(fu.nrev, 0), coalesce(fu.op, 0)
    from (values ('new'), ('retention')) t (code)
    left join s on s.ct = t.code
    left join fu on fu.ct = t.code
    order by t.code;
end;
$$;

-- Follow-up outcome report (§9.2): due, completed, each outcome, overdue — per due month and customer type.
create or replace function public.report_follow_up(p jsonb)
returns table (
  due_month date, customer_type text, due int, completed int, active int, expire int, not_reached int, not_reviewed int, open int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
  v_cur date := app.business_month(now());
begin
  perform app.require_report('follow_up');
  select * into r from app.report_period(p);
  return query
    select x.due_month, x.customer_type, count(*)::int, count(x.outcome)::int,
           (count(*) filter (where x.outcome = 'active'))::int,
           (count(*) filter (where x.outcome = 'expire'))::int,
           (count(*) filter (where x.outcome = 'not_reached'))::int,
           (count(*) filter (where x.outcome is null and x.due_month < v_cur))::int,
           (count(*) filter (where x.outcome is null and x.due_month >= v_cur))::int
    from public.follow_ups x
    join public.sales sa on sa.id = x.sale_id
    where x.due_month between coalesce(r.from_month, date_trunc('month', r.from_date)::date)
                          and coalesce(r.to_month, date_trunc('month', r.to_date)::date)
      and x.agent_id in (select u.user_id from app.report_users() u)
      and (app.dashboard_filter(p, 'city_id') is null or x.city_id = app.dashboard_filter(p, 'city_id'))
      and (app.dashboard_filter(p, 'branch_id') is null or x.branch_id = app.dashboard_filter(p, 'branch_id'))
      and (app.dashboard_filter(p, 'agent_id') is null or x.agent_id = app.dashboard_filter(p, 'agent_id'))
      and (app.dashboard_filter(p, 'product_id') is null or x.product_id = app.dashboard_filter(p, 'product_id'))
      and (app.report_plan(p) is null or sa.plan_id = app.report_plan(p))
    group by x.due_month, x.customer_type
    order by x.due_month, x.customer_type;
end;
$$;

-- ---------------------------------------------------------------------------
-- Agent performance (§9.2): actual vs target, band, product mix, New / Retention, revenue, rank
-- ---------------------------------------------------------------------------
create or replace function public.report_agents(p jsonb)
returns table (
  agent_id uuid, full_name text, team text, is_active boolean, units int, revenue numeric, new_units int, retention_units int,
  ftta int, ftth int, fttb int, lte int, units_target numeric, band text, rank int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
begin
  perform app.require_report('agents');
  select * into r from app.report_period(p);
  return query
    with f as (
      select x.agent_id as a, count(*)::int as n, coalesce(sum(x.amount), 0)::numeric as rev,
             (count(*) filter (where x.customer_type = 'new'))::int as nu,
             (count(*) filter (where x.customer_type = 'retention'))::int as ru,
             (count(*) filter (where pr.code = 'FTTA'))::int as c1, (count(*) filter (where pr.code = 'FTTH'))::int as c2,
             (count(*) filter (where pr.code = 'FTTB'))::int as c3, (count(*) filter (where pr.code = 'LTE'))::int as c4
      from app.report_sales_facts(p) x join public.products pr on pr.id = x.product_id
      group by x.agent_id
    ),
    people as (
      select u.id, u.full_name, u.is_active from public.user_profiles u
      where u.id in (select ru.user_id from app.report_users() ru)
        and ((u.is_active and exists (select 1 from public.user_roles q where q.user_id = u.id and q.role_key in ('agent', 'team_leader')))
             or u.id in (select f.a from f))
        and (app.dashboard_filter(p, 'agent_id') is null or u.id = app.dashboard_filter(p, 'agent_id'))
        and (app.dashboard_filter(p, 'city_id') is null or u.city_id = app.dashboard_filter(p, 'city_id') or u.id in (select f.a from f))
    )
    select pe.id, pe.full_name,
           coalesce((select t.name from public.teams t where t.team_leader_id = pe.id and t.is_active order by t.name limit 1),
                    (select t.name from public.team_members m join public.teams t on t.id = m.team_id where m.user_id = pe.id limit 1)),
           pe.is_active, coalesce(f.n, 0), coalesce(f.rev, 0)::numeric, coalesce(f.nu, 0), coalesce(f.ru, 0),
           coalesce(f.c1, 0), coalesce(f.c2, 0), coalesce(f.c3, 0), coalesce(f.c4, 0),
           -- Units target: one-month units targets of the months in the period (month-based periods only).
           case when r.basis = 'month' then (
             select sum(t.target_value) from public.targets t
             where t.agent_id = pe.id and t.kpi = 'units' and t.period_start between r.from_month and r.to_month
               and t.period_end = (t.period_start + interval '1 month' - interval '1 day')::date) end,
           -- Band only for a single month (FR-CONF-07 is monthly).
           case when r.basis = 'month' and r.from_month = r.to_month then app.performance_band(coalesce(f.n, 0)) end,
           (rank() over (order by coalesce(f.n, 0) desc, coalesce(f.rev, 0) desc))::int
    from people pe
    left join f on f.a = pe.id
    order by 15, pe.full_name;
end;
$$;

-- ---------------------------------------------------------------------------
-- Audit and duplicates (§9.2): attempts, matched identity, rule, investigator, state, disposition
-- ---------------------------------------------------------------------------
create or replace function public.report_audit(p jsonb)
returns table (
  event_id uuid, occurred_at timestamptz, rule_code text, rule_name text, severity text, actor text, attempted jsonb,
  matched_type text, case_no bigint, case_status text, outcome text, investigator text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
  v_all boolean := app.permission_scope('customers.read') = 'all';
begin
  perform app.require_report('audit');
  select * into r from app.report_period(p);
  return query
    select e.id, e.occurred_at, e.rule_code, ar.name, e.severity, u.full_name,
           case when v_all then e.attempted_values
                else e.attempted_values
                  || coalesce(case when e.attempted_values ? 'phone' then jsonb_build_object('phone', '••••' || right(e.attempted_values ->> 'phone', 3)) end, '{}'::jsonb)
                  || coalesce(case when e.attempted_values ? 'index' then jsonb_build_object('index', '••••' || right(e.attempted_values ->> 'index', 3)) end, '{}'::jsonb)
           end,
           e.matched_entity_type, c.case_no, c.status, c.outcome, iv.full_name
    from public.audit_events e
    left join public.audit_rules ar on ar.code = e.rule_code
    left join public.user_profiles u on u.id = e.actor_id
    left join lateral (
      select ac.* from public.audit_case_links l join public.audit_cases ac on ac.id = l.case_id
      where l.entity_type = 'audit_events' and l.entity_id = e.id order by ac.opened_at limit 1) c on true
    left join public.user_profiles iv on iv.id = c.assigned_to
    where e.occurred_at >= (r.from_date::timestamp at time zone 'Africa/Mogadishu')
      and e.occurred_at < ((r.to_date + 1)::timestamp at time zone 'Africa/Mogadishu')
      and (nullif(p ->> 'rule', '') is null or e.rule_code = p ->> 'rule')
      and (app.dashboard_filter(p, 'agent_id') is null or e.actor_id = app.dashboard_filter(p, 'agent_id'))
    order by e.occurred_at desc, e.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Refunds (§9.2): requested / approved / rejected amounts, reason, branch, product, approver
-- ---------------------------------------------------------------------------
create or replace function public.report_refunds(p jsonb)
returns table (
  refund_id uuid, requested_at timestamptz, status text, amount numeric, amount_collected numeric, reason text, note text,
  customer_name text, branch text, city text, product text, agent text, requester text, decider text, decided_at timestamptz,
  decision_note text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
begin
  perform app.require_report('refunds');
  select * into r from app.report_period(p);
  return query
    select x.id, x.requested_at, x.status, x.amount, x.amount_collected, x.reason, x.note, x.customer_name, b.name, c.name, pr.code,
           ag.full_name, rq.full_name, dc.full_name, x.decided_at, x.decision_note
    from public.refunds x
    join public.branches b on b.id = x.branch_id
    join public.cities c on c.id = b.city_id
    join public.products pr on pr.id = x.product_id
    left join public.user_profiles ag on ag.id = x.agent_id
    left join public.user_profiles rq on rq.id = x.requested_by
    left join public.user_profiles dc on dc.id = x.decided_by
    where x.requested_at >= (r.from_date::timestamp at time zone 'Africa/Mogadishu')
      and x.requested_at < ((r.to_date + 1)::timestamp at time zone 'Africa/Mogadishu')
      and x.agent_id in (select u.user_id from app.report_users() u)
      and (nullif(p ->> 'status', '') is null or x.status = p ->> 'status')
      and (app.dashboard_filter(p, 'city_id') is null or b.city_id = app.dashboard_filter(p, 'city_id'))
      and (app.dashboard_filter(p, 'branch_id') is null or x.branch_id = app.dashboard_filter(p, 'branch_id'))
      and (app.dashboard_filter(p, 'agent_id') is null or x.agent_id = app.dashboard_filter(p, 'agent_id'))
      and (app.dashboard_filter(p, 'product_id') is null or x.product_id = app.dashboard_filter(p, 'product_id'))
    order by x.requested_at desc, x.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Stock reconciliation (§9.2, D-35): the Stock report for the period's dates, with names
-- ---------------------------------------------------------------------------
create or replace function public.report_stock(p jsonb)
returns table (
  location text, location_kind text, item text, opening int, received int, transferred_in int, transferred_out int, issued int,
  returned_in int, returned_out int, adjusted int, closing int, in_transit int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
begin
  perform app.require_report('stock');
  select * into r from app.report_period(p);
  return query
    select case l.kind when 'central' then 'Central Store' when 'faulty' then 'Faulty store' else coalesce(t.name, 'Team') end,
           l.kind, i.display_name, s.opening, s.received, s.transferred_in, s.transferred_out, s.issued, s.returned_in, s.returned_out,
           s.adjusted, s.closing, s.in_transit
    from public.stock_report(r.from_date, least(r.to_date, (now() at time zone 'Africa/Mogadishu')::date)) s
    join public.stock_locations l on l.id = s.location_id
    left join public.teams t on t.id = l.team_id
    join public.stock_items i on i.id = s.item_id
    where app.can_read_location(l.id)
    order by case l.kind when 'central' then 0 when 'faulty' then 1 else 2 end, 1, i.sort_order;
end;
$$;

-- ---------------------------------------------------------------------------
-- Export log report and recording an export (FR-REP-04)
-- ---------------------------------------------------------------------------
create or replace function public.report_export_log(p jsonb)
returns table (created_at timestamptz, user_name text, report text, format text, filters jsonb, row_count int)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
begin
  perform app.require_report('export_log');
  select * into r from app.report_period(p);
  return query
    select x.created_at, u.full_name, x.report, x.format, x.filters, x.row_count
    from public.export_log x left join public.user_profiles u on u.id = x.user_id
    where x.created_at >= (r.from_date::timestamp at time zone 'Africa/Mogadishu')
      and x.created_at < ((r.to_date + 1)::timestamp at time zone 'Africa/Mogadishu')
      and (app.dashboard_filter(p, 'agent_id') is null or x.user_id = app.dashboard_filter(p, 'agent_id'))
    order by x.created_at desc;
end;
$$;

create or replace function public.log_export(p_report text, p_format text, p_filters jsonb, p_rows int)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not app.has_permission('reports.export') or not app.report_allowed(p_report) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_format not in ('csv', 'xlsx') or p_rows is null or p_rows < 0 or jsonb_typeof(coalesce(p_filters, '{}'::jsonb)) <> 'object' then
    raise exception 'EXPORT_INVALID';
  end if;
  insert into public.export_log (user_id, report, format, filters, row_count)
  values (auth.uid(), p_report, p_format, coalesce(p_filters, '{}'::jsonb), p_rows)
  returning id into v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS, grants, change history
-- ---------------------------------------------------------------------------
alter table public.export_log enable row level security;
revoke all on public.export_log from anon, authenticated;
grant select on public.export_log to authenticated;
create policy export_log_read on public.export_log for select to authenticated
  using (app.is_active_user() and (app.has_permission('audit.read') or user_id = auth.uid()));

select app.enable_change_log('public.export_log');

revoke execute on function app.report_period(jsonb), app.report_allowed(text), app.require_report(text), app.report_users(),
  app.report_plan(jsonb), app.masked(text, uuid), app.report_sales_facts(jsonb) from public;

revoke execute on function public.report_people(), public.report_catalogue(), public.report_sales_summary(jsonb, text, boolean), public.report_sales_rows(jsonb, boolean),
  public.report_classification(jsonb), public.report_follow_up(jsonb), public.report_agents(jsonb), public.report_audit(jsonb),
  public.report_refunds(jsonb), public.report_stock(jsonb), public.report_export_log(jsonb), public.log_export(text, text, jsonb, int)
  from public, anon, authenticated, service_role;
grant execute on function public.report_people(), public.report_catalogue(), public.report_sales_summary(jsonb, text, boolean), public.report_sales_rows(jsonb, boolean),
  public.report_classification(jsonb), public.report_follow_up(jsonb), public.report_agents(jsonb), public.report_audit(jsonb),
  public.report_refunds(jsonb), public.report_stock(jsonb), public.report_export_log(jsonb), public.log_export(text, text, jsonb, int)
  to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261206090000', 'reports');

commit;

select 'Applied 20261206090000_reports successfully' as result;
