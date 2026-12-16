-- =====================================================================================
-- Sogasho Outdoor — database change 20270105090000_security_review
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20270105090000_security_review.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20270105090000') then
    raise exception 'Already applied: 20270105090000_security_review. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20270104090000') then
    raise exception 'Apply 20270104090000_follow_up_customer_lifetime first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- P20-1 security review (T-71). Two fixes found by the review (docs/04-quality/security-review.md):
--   1. number counters (sequences) were usable by anon / authenticated through Supabase's default grants — closed;
--   2. a rate limit on downloads (SDD §23.1 "rate limits on … exports").

-- 1. Sequences: only the database functions (running as their owner) take numbers; nobody needs them directly.
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;

-- 2. Downloads.
--
-- Every download — reports, survey exports, payroll sheets and payslips — writes one row to public.export_log through
-- log_export / survey_log_export / log_payroll_export. A person may make at most 30 downloads in 10 minutes; the 31st
-- is refused with EXPORT_RATE_LIMIT. The download routes ask public.export_rate_check() first, so a refused download
-- does no work; the trigger is the guarantee.

create or replace function app.export_rate_ok(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select count(*) from public.export_log e
          where e.user_id = p_user and e.created_at > now() - interval '10 minutes') < 30
$$;
comment on function app.export_rate_ok(uuid) is 'True while the person has made fewer than 30 downloads in the last 10 minutes (P20-1).';

create or replace function app.export_log_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.export_rate_ok(new.user_id) then
    raise exception 'EXPORT_RATE_LIMIT' using hint = 'At most 30 downloads in 10 minutes';
  end if;
  return new;
end;
$$;
create trigger export_log_rate_limit before insert on public.export_log for each row execute function app.export_log_rate_limit();

-- Asked by the download routes before any work.
create or replace function public.export_rate_check()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_active_user() and app.export_rate_ok(auth.uid())
$$;

revoke execute on function app.export_rate_ok(uuid), app.export_log_rate_limit() from public, anon, authenticated;
revoke execute on function public.export_rate_check() from public, anon, authenticated, service_role;
grant execute on function public.export_rate_check() to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20270105090000', 'security_review');

commit;

select 'Applied 20270105090000_security_review successfully' as result;
