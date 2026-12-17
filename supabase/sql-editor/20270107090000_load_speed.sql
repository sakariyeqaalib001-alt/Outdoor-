-- =====================================================================================
-- Sogasho Outdoor — database change 20270107090000_load_speed
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20270107090000_load_speed.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20270107090000') then
    raise exception 'Already applied: 20270107090000_load_speed. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20270106090000') then
    raise exception 'Apply 20270106090000_data_retention first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- Phase 20 P20-5 load test (T-74) — SPEED ONLY: the same answers, computed once per screen instead of once per row.
--
-- The load test at 3× size (docs/04-quality/load-test.md) showed that "may this person see this record?" was worked out
-- again for every row (app.in_scope / app.can_read_customer / app.masked inside row filters), tens of thousands of
-- times per screen. Each check below now works out the caller's scope ONCE (app.scope_users, as the dashboards
-- already do) and compares rows to that list. Rules, results and permissions are unchanged; the database tests prove it.
--
--   sales_read, follow_ups_read            : agent in the caller's scope list (was app.in_scope per row)
--   customers_read, customer_identifiers_read: "all" checked once, else customer in app.readable_customers (once)
--   report_sales_rows, report_follow_up_customers : phone / Index masked with the same rule, checked once
--   follow_up_list, follow_up_overdue      : agent in the caller's scope list

-- Customers the caller may read through a permission: those with a sale by someone in the caller's scope
-- (the same rule as app.can_read_customer, for a whole screen at once).
create or replace function app.readable_customers(p_permission text)
returns table (id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct s.customer_id from public.sales s
  where s.agent_id in (select su.user_id from app.scope_users(p_permission) su)
$$;
revoke execute on function app.readable_customers(text) from public, anon, service_role;
grant execute on function app.readable_customers(text) to authenticated;
-- The row rules below call these as the signed-in user (like app.in_scope / app.permission_scope already).
grant execute on function app.scope_users(text) to authenticated;

drop policy sales_read on public.sales;
create policy sales_read on public.sales for select to authenticated
  using (agent_id in (select su.user_id from app.scope_users('sales.read') su));

drop policy follow_ups_read on public.follow_ups;
create policy follow_ups_read on public.follow_ups for select to authenticated
  using ((select app.is_active_user()) and agent_id in (select su.user_id from app.scope_users('sales.read') su));

drop policy customers_read on public.customers;
create policy customers_read on public.customers for select to authenticated
  using ((select app.permission_scope('customers.read')) = 'all'
         or id in (select rc.id from app.readable_customers('customers.read') rc));

drop policy customer_identifiers_read on public.customer_identifiers;
create policy customer_identifiers_read on public.customer_identifiers for select to authenticated
  using ((select app.permission_scope('customers.read')) = 'all'
         or customer_id in (select rc.id from app.readable_customers('customers.read') rc));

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
declare
  v_all boolean := app.permission_scope('customers.read') = 'all';
begin
  perform app.require_report(case when p_free_only then 'free_month' else 'sales' end);
  return query
    select s.id, s.submitted_at, s.approved_at, f.counting_month, u.full_name, t.name, c.name, b.name, pr.code, pl.name, s.unit_price,
           s.months_paid, s.customer_type, s.customer_name,
           case when app.current_identifier(s.customer_id, 'phone') is null then null when v_all or s.customer_id in (select rc.id from app.readable_customers('customers.read') rc) then app.current_identifier(s.customer_id, 'phone') else '••••' || right(app.current_identifier(s.customer_id, 'phone'), 3) end,
           case when app.current_identifier(s.customer_id, 'index') is null then null when v_all or s.customer_id in (select rc.id from app.readable_customers('customers.read') rc) then app.current_identifier(s.customer_id, 'index') else '••••' || right(app.current_identifier(s.customer_id, 'index'), 3) end,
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

create or replace function public.report_follow_up_customers(p jsonb)
returns table (
  full_name text, index_number text, city text, branch text, agent text,
  first_sale date, latest_sale date, approved_sales int, months_with_us int,
  times_expired int, months_expired int, expired_months date[], status_now text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
  v_cur date := app.business_month(now());
  v_all boolean := app.permission_scope('customers.read') = 'all';
begin
  perform app.require_report('follow_up');
  select * into r from app.report_period(p);
  return query
    with due as (
      -- the customers of the period (as report_follow_up counts them); city / branch / agent from their latest item
      select distinct on (x.customer_id) x.customer_id, x.city_id, x.branch_id, x.agent_id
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
      order by x.customer_id, x.due_month desc
    ),
    bought as (
      select s.customer_id, min(s.sale_month) as first_sale, max(s.sale_month) as latest_sale, count(*)::int as n,
             bool_or(s.sale_month <= v_cur and (s.sale_month + make_interval(months => s.months_paid))::date > v_cur) as paid_now
      from public.sales s
      where s.status = 'approved' and s.customer_id in (select d.customer_id from due d)
      group by s.customer_id
    ),
    periods as (
      -- one row per Expire outcome: from its due month to the month before the next approved sale (or to this month)
      select e.customer_id, e.due_month as start_month,
             (select min(s.sale_month) from public.sales s
               where s.customer_id = e.customer_id and s.status = 'approved' and s.sale_month >= e.due_month) as back_month
      from public.follow_ups e
      where e.outcome = 'expire' and e.customer_id in (select d.customer_id from due d)
    ),
    months as (
      select distinct pr.customer_id, m::date as month
      from periods pr,
           generate_series(pr.start_month,
                           case when pr.back_month is null then greatest(pr.start_month, v_cur)
                                else greatest(pr.start_month, (pr.back_month - interval '1 month')::date) end,
                           interval '1 month') m
    ),
    expired as (
      select pr.customer_id, count(*)::int as times, bool_or(pr.back_month is null) as still_open
      from periods pr group by pr.customer_id
    ),
    month_list as (
      select mo.customer_id, count(*)::int as n, array_agg(mo.month order by mo.month) as list
      from months mo group by mo.customer_id
    )
    select c.full_name,
           case when app.current_identifier(d.customer_id, 'index') is null then null when v_all or d.customer_id in (select rc.id from app.readable_customers('customers.read') rc) then app.current_identifier(d.customer_id, 'index') else '••••' || right(app.current_identifier(d.customer_id, 'index'), 3) end,
           ci.name, br.name, up.full_name,
           b.first_sale, b.latest_sale, coalesce(b.n, 0),
           case when b.first_sale is null then 0
                else ((extract(year from v_cur) - extract(year from b.first_sale)) * 12
                      + extract(month from v_cur) - extract(month from b.first_sale))::int + 1 end,
           coalesce(ex.times, 0), coalesce(ml.n, 0), coalesce(ml.list, '{}'::date[]),
           case when coalesce(ex.still_open, false) then 'expired'
                when coalesce(b.paid_now, false)
                  or exists (select 1 from public.follow_ups a where a.customer_id = d.customer_id and a.due_month = v_cur and a.outcome = 'active')
                  then 'active'
                else 'unknown' end
    from due d
    join public.customers c on c.id = d.customer_id
    join public.cities ci on ci.id = d.city_id
    join public.branches br on br.id = d.branch_id
    join public.user_profiles up on up.id = d.agent_id
    left join bought b on b.customer_id = d.customer_id
    left join expired ex on ex.customer_id = d.customer_id
    left join month_list ml on ml.customer_id = d.customer_id
    order by coalesce(ml.n, 0) desc, c.full_name, d.customer_id;
end;
$$;

create or replace function public.follow_up_list(p_due_month date default null)
returns table (
  id uuid, due_month date, sale_month date, customer_name text, index_number text, phone text, branch text, city text,
  customer_type text, outcome text, note text, completed_by text, completed_at timestamptz, state text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_permission('followup.read');
  return query
    select f.id, f.due_month, f.sale_month, c.full_name, app.current_identifier(f.customer_id, 'index'),
           app.current_identifier(f.customer_id, 'phone'), b.name, ci.name, f.customer_type, f.outcome, f.note, u.full_name,
           f.completed_at, app.follow_up_state(f.outcome, f.due_month)
    from public.follow_ups f
    join public.customers c on c.id = f.customer_id
    join public.branches b on b.id = f.branch_id
    join public.cities ci on ci.id = f.city_id
    left join public.user_profiles u on u.id = f.completed_by
    where (p_due_month is null or f.due_month = date_trunc('month', p_due_month)::date)
      and f.agent_id in (select su.user_id from app.scope_users('followup.read') su)
    order by f.due_month desc, (f.outcome is not null), ci.name, b.name, c.full_name, f.id
    limit 5000;
end;
$$;

create or replace function public.follow_up_overdue()
returns table (
  id uuid, due_month date, sale_month date, customer_name text, index_number text, phone text, branch text, city text,
  customer_type text, outcome text, note text, completed_by text, completed_at timestamptz, state text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_permission('followup.read');
  return query
    select f.id, f.due_month, f.sale_month, c.full_name, app.current_identifier(f.customer_id, 'index'),
           app.current_identifier(f.customer_id, 'phone'), b.name, ci.name, f.customer_type, f.outcome, f.note,
           null::text, null::timestamptz, 'not_reviewed'::text
    from public.follow_ups f
    join public.customers c on c.id = f.customer_id
    join public.branches b on b.id = f.branch_id
    join public.cities ci on ci.id = f.city_id
    where f.outcome is null and f.due_month < app.business_month(now())
      and f.agent_id in (select su.user_id from app.scope_users('followup.read') su)
    order by f.due_month, ci.name, b.name, c.full_name, f.id
    limit 2000;
end;
$$;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20270107090000', 'load_speed');

commit;

select 'Applied 20270107090000_load_speed successfully' as result;
