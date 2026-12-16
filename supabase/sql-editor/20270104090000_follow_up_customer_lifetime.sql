-- =====================================================================================
-- Sogasho Outdoor — database change 20270104090000_follow_up_customer_lifetime
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20270104090000_follow_up_customer_lifetime.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20270104090000') then
    raise exception 'Already applied: 20270104090000_follow_up_customer_lifetime. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20270103090000') then
    raise exception 'Apply 20270103090000_whatsapp_inbox first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- Follow-up report: Every Customer — how long each customer has stayed with us and when they were expired (D-61, T-70).
--
-- public.report_follow_up_customers(p): one row per customer who has a follow-up item due in the report's period, within
--   the same scope and filters as public.report_follow_up (reports.read ∩ sales.read; city, branch, agent, product, plan).
--   The customer's whole history is used, not only the period:
--   * approved sales (refunded = reversed sales left out): first and latest sale month, how many;
--   * months with us = first sale month → this month (EAT), both counted;
--   * an expired period starts in the due month of a follow-up recorded Expire and lasts until the month before the
--     customer's next approved sale (sale month on or after that due month); a customer who came back in the same month
--     still has that one month; with no sale since, it runs to this month ("still expired"). Not Reached and Not Reviewed
--     are never counted as expired (we do not know);
--   * status now: expired (an open expired period) · active (paid months of an approved sale cover this month, or this
--     month's follow-up was recorded Active) · unknown.
--   Index is masked as in the other reports (app.masked). Phone numbers are not shown.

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
           app.masked(app.current_identifier(d.customer_id, 'index'), d.customer_id),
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

comment on function public.report_follow_up_customers(jsonb) is
  'Follow-up report, Every Customer (D-61): lifetime with us, times and months expired (Expire outcome → next approved sale), status now.';

revoke execute on function public.report_follow_up_customers(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.report_follow_up_customers(jsonb) to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20270104090000', 'follow_up_customer_lifetime');

commit;

select 'Applied 20270104090000_follow_up_customer_lifetime successfully' as result;
