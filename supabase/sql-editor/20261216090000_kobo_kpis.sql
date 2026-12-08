-- =====================================================================================
-- Sogasho Outdoor — database change 20261216090000_kobo_kpis
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261216090000_kobo_kpis.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261216090000') then
    raise exception 'Already applied: 20261216090000_kobo_kpis. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261215090000') then
    raise exception 'Apply 20261215090000_kobo_dashboards first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- Phase 18b (dashboard KPIs) — ISP market share, SOGASHO customer status and SOGASHO service cards (D-53, T-36).
--
-- One read-only count function: how many submissions gave each pair of answers to two questions (for example
-- Provider × Status, Provider × Service, Provider × "If No – what do you use"). Each submission is counted once per
-- pair, so a respondent can never be counted under two providers or two services. The app passes the field paths of
-- each question (every path it has had across form versions; the first one answered is used) and turns the stored
-- choice names into the cards. Test entries and entries deleted in Kobo are left out, like every other survey count.
--
-- Access: surveys.read (counts only, no respondent details) — Super Admin only at release (D-51).

create or replace function public.survey_pairs(p_project text, p_from date, p_to date, p_a text[], p_b text[])
returns table (a text, b text, n bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.has_permission('surveys.read') then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return query
    select x.a, x.b, count(*)
    from (
      select
        coalesce((select nullif(s.data ->> pa.path, '') from unnest(coalesce(p_a, '{}')) with ordinality as pa(path, i)
                  where nullif(s.data ->> pa.path, '') is not null order by pa.i limit 1), '') as a,
        coalesce((select nullif(s.data ->> pb.path, '') from unnest(coalesce(p_b, '{}')) with ordinality as pb(path, i)
                  where nullif(s.data ->> pb.path, '') is not null order by pb.i limit 1), '') as b
      from public.survey_submissions s
      where s.project_key = p_project and not s.deleted_in_kobo and not s.is_test
        and (p_from is null or app.survey_day(s.submitted_at) >= p_from) and (p_to is null or app.survey_day(s.submitted_at) <= p_to)
    ) x
    group by 1, 2;
end;
$$;

revoke execute on function public.survey_pairs(text, date, date, text[], text[]) from public, anon, service_role;
grant execute on function public.survey_pairs(text, date, date, text[], text[]) to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261216090000', 'kobo_kpis');

commit;

select 'Applied 20261216090000_kobo_kpis successfully' as result;
