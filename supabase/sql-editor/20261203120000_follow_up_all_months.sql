-- =====================================================================================
-- Sogasho Outdoor — database change 20261203120000_follow_up_all_months
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261203120000_follow_up_all_months.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261203120000') then
    raise exception 'Already applied: 20261203120000_follow_up_all_months. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261203090000') then
    raise exception 'Apply 20261203090000_follow_up first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- Phase 13 owner changes (3 Dec 2026, D-44): the due list can show all months at once, and both lists show the month
-- the customer was sold in ("Sold in"). The returned columns change, so the two functions are dropped and recreated.

drop function if exists public.follow_up_list(date);
drop function if exists public.follow_up_overdue();

-- p_due_month null = every due month (newest first); otherwise one month.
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
      and app.in_scope('followup.read', f.agent_id)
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
      and app.in_scope('followup.read', f.agent_id)
    order by f.due_month, ci.name, b.name, c.full_name, f.id
    limit 2000;
end;
$$;

revoke execute on function public.follow_up_list(date), public.follow_up_overdue() from public, anon, authenticated, service_role;
grant execute on function public.follow_up_list(date), public.follow_up_overdue() to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261203120000', 'follow_up_all_months');

commit;

select 'Applied 20261203120000_follow_up_all_months successfully' as result;
