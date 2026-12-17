-- =====================================================================================
-- Sogasho Outdoor — database change 20270108090000_load_speed_2
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20270108090000_load_speed_2.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20270108090000') then
    raise exception 'Already applied: 20270108090000_load_speed_2. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20270107090000') then
    raise exception 'Apply 20270107090000_load_speed first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- Phase 20 P20-5 load test (T-74) — second SPEED-ONLY change: the same answers, less repeated work.
--
-- After the first change the load test (docs/04-quality/load-test.md) still showed the Sales Overview and the year's
-- Sales report over 3 s at a busy month-end:
--   1. app.dashboard_filter (the city / branch / agent / product filter) was called 8 times for EVERY sale row, each call
--      inside its own exception block (a sub-transaction). It now checks the value without an exception block, and the
--      busiest functions read each filter ONCE per screen (dashboard facts, submitted sales, report facts, Follow-up
--      report, Every Customer). Bad values are still refused with FILTER_INVALID.
--   2. report_sales_rows and Every Customer read each phone and Index one row at a time; they now join them in one go
--      (same values, same masking).
--   3. The big screens always make a fresh query plan (plan_cache_mode = force_custom_plan): a reused "general" plan
--      made one Every Customer run take minutes.
-- Rules, results and permissions are unchanged; all database tests pass.

create or replace function app.dashboard_filter(p jsonb, p_key text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text := nullif(p ->> p_key, '');
begin
  if v is null then return null; end if;
  if replace(replace(replace(v, '-', ''), '{', ''), '}', '') !~* '^[0-9a-f]{32}$' then
    raise exception 'FILTER_INVALID';
  end if;
  return v::uuid;
end;
$$;

create or replace function app.dashboard_facts(p jsonb)
returns table (
  sale_id uuid, agent_id uuid, team_id uuid, city_id uuid, branch_id uuid, product_id uuid, customer_type text,
  amount numeric, sale_month date, submitted_on date, approved_at timestamptz, counting_month date, on_hold boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with fl as materialized (select app.dashboard_filter(p, 'city_id') as city, app.dashboard_filter(p, 'branch_id') as branch,
                            app.dashboard_filter(p, 'agent_id') as agent, app.dashboard_filter(p, 'product_id') as product,
                            app.report_plan(p) as plan)
  select f.* from app.eligible_sale_facts() f cross join fl
  where f.agent_id in (select su.user_id from app.scope_users('dashboard.read') su)
    and (fl.city is null or f.city_id = fl.city)
    and (fl.branch is null or f.branch_id = fl.branch)
    and (fl.agent is null or f.agent_id = fl.agent)
    and (fl.product is null or f.product_id = fl.product)
$$;

create or replace function app.dashboard_submitted(p jsonb)
returns table (
  sale_id uuid, agent_id uuid, city_id uuid, branch_id uuid, product_id uuid, customer_type text, amount numeric,
  status text, sale_month date, submitted_on date
)
language sql
stable
security definer
set search_path = ''
as $$
  with fl as materialized (select app.dashboard_filter(p, 'city_id') as city, app.dashboard_filter(p, 'branch_id') as branch,
                            app.dashboard_filter(p, 'agent_id') as agent, app.dashboard_filter(p, 'product_id') as product,
                            app.report_plan(p) as plan)
  select s.id, s.agent_id, s.city_id, s.branch_id, s.product_id, s.customer_type, s.amount_collected, s.status, s.sale_month,
         (s.submitted_at at time zone 'Africa/Mogadishu')::date
  from public.sales s cross join fl
  where s.status in ('approved', 'pending_approval')
    and s.agent_id in (select su.user_id from app.scope_users('dashboard.read') su)
    and (fl.city is null or s.city_id = fl.city)
    and (fl.branch is null or s.branch_id = fl.branch)
    and (fl.agent is null or s.agent_id = fl.agent)
    and (fl.product is null or s.product_id = fl.product)
$$;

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
  with r as (select * from app.report_period(p)),
  fl as materialized (select app.dashboard_filter(p, 'city_id') as city, app.dashboard_filter(p, 'branch_id') as branch,
                            app.dashboard_filter(p, 'agent_id') as agent, app.dashboard_filter(p, 'product_id') as product,
                            app.report_plan(p) as plan)
  select f.sale_id, f.agent_id, f.team_id, f.city_id, f.branch_id, f.product_id, s.plan_id, f.customer_type, f.amount,
         f.counting_month, f.submitted_on, f.on_hold, s.free_month
  from app.eligible_sale_facts() f
  join public.sales s on s.id = f.sale_id
  cross join r
  cross join fl
  where f.agent_id in (select u.user_id from app.report_users() u)
    and ((r.basis = 'month' and f.counting_month between r.from_month and r.to_month)
      or (r.basis = 'date' and f.submitted_on between r.from_date and r.to_date))
    and (fl.city is null or f.city_id = fl.city)
    and (fl.branch is null or f.branch_id = fl.branch)
    and (fl.agent is null or f.agent_id = fl.agent)
    and (fl.product is null or f.product_id = fl.product)
    and (fl.plan is null or s.plan_id = fl.plan)
$$;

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
  v_city uuid := app.dashboard_filter(p, 'city_id');
  v_branch uuid := app.dashboard_filter(p, 'branch_id');
  v_agent uuid := app.dashboard_filter(p, 'agent_id');
  v_product uuid := app.dashboard_filter(p, 'product_id');
  v_plan uuid := app.report_plan(p);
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
      and (v_city is null or x.city_id = v_city)
      and (v_branch is null or x.branch_id = v_branch)
      and (v_agent is null or x.agent_id = v_agent)
      and (v_product is null or x.product_id = v_product)
      and (v_plan is null or sa.plan_id = v_plan)
    group by x.due_month, x.customer_type
    order by x.due_month, x.customer_type;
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
  v_city uuid := app.dashboard_filter(p, 'city_id');
  v_branch uuid := app.dashboard_filter(p, 'branch_id');
  v_agent uuid := app.dashboard_filter(p, 'agent_id');
  v_product uuid := app.dashboard_filter(p, 'product_id');
  v_plan uuid := app.report_plan(p);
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
        and (v_city is null or x.city_id = v_city)
        and (v_branch is null or x.branch_id = v_branch)
        and (v_agent is null or x.agent_id = v_agent)
        and (v_product is null or x.product_id = v_product)
        and (v_plan is null or sa.plan_id = v_plan)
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
           case when ix.value is null then null when v_all or d.customer_id in (select rc.id from app.readable_customers('customers.read') rc) then ix.value else '••••' || right(ix.value, 3) end,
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
    left join public.customer_identifiers ix on ix.customer_id = d.customer_id and ix.kind = 'index' and ix.is_current
    left join bought b on b.customer_id = d.customer_id
    left join expired ex on ex.customer_id = d.customer_id
    left join month_list ml on ml.customer_id = d.customer_id
    order by coalesce(ml.n, 0) desc, c.full_name, d.customer_id;
end;
$$;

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
           case when ph.value is null then null when v_all or s.customer_id in (select rc.id from app.readable_customers('customers.read') rc) then ph.value else '••••' || right(ph.value, 3) end,
           case when ix.value is null then null when v_all or s.customer_id in (select rc.id from app.readable_customers('customers.read') rc) then ix.value else '••••' || right(ix.value, 3) end,
           s.amount_collected, s.free_month, f.on_hold
    from app.report_sales_facts(p) f
    join public.sales s on s.id = f.sale_id
    join public.user_profiles u on u.id = s.agent_id
    left join public.teams t on t.id = s.team_id
    join public.cities c on c.id = s.city_id
    join public.branches b on b.id = s.branch_id
    join public.products pr on pr.id = s.product_id
    join public.plans pl on pl.id = s.plan_id
    left join public.customer_identifiers ph on ph.customer_id = s.customer_id and ph.kind = 'phone' and ph.is_current
    left join public.customer_identifiers ix on ix.customer_id = s.customer_id and ix.kind = 'index' and ix.is_current
    where not p_free_only or f.free_month
    order by s.approved_at desc, s.id;
end;
$$;

alter function public.dashboard_figures(jsonb) set plan_cache_mode = force_custom_plan;
alter function public.dashboard_trend(jsonb, int) set plan_cache_mode = force_custom_plan;
alter function public.report_sales_summary(jsonb, text, boolean) set plan_cache_mode = force_custom_plan;
alter function public.report_sales_rows(jsonb, boolean) set plan_cache_mode = force_custom_plan;
alter function public.report_follow_up(jsonb) set plan_cache_mode = force_custom_plan;
alter function public.report_follow_up_customers(jsonb) set plan_cache_mode = force_custom_plan;
alter function public.follow_up_list(date) set plan_cache_mode = force_custom_plan;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20270108090000', 'load_speed_2');

commit;

select 'Applied 20270108090000_load_speed_2 successfully' as result;
