-- =====================================================================================
-- Sogasho Outdoor — database change 20261215090000_kobo_dashboards
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261215090000_kobo_dashboards.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261215090000') then
    raise exception 'Already applied: 20261215090000_kobo_dashboards. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261214090000') then
    raise exception 'Apply 20261214090000_kobo first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- Phase 18b — KoboToolbox survey dashboards, submissions lists, management overview and leads (D-51, D-52, T-36).
--
-- Read-only views over public.survey_submissions (Phase 18a). Counts leave out submissions marked as test or deleted
-- in Kobo. Which answer is "District", "Provider" and so on is worked out by the app from each form's field names and
-- passed in as paths, so a form change never needs a database change. Dates are business dates (East Africa Time).
--
-- Access (Super Admin only at release, D-51): counts and trends need surveys.read; lists, single submissions and map
-- points (respondent details) need surveys.submissions; marking a test entry needs surveys.quality; exports need
-- surveys.export and are written to export_log.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- A phone number as entered in Kobo (often a number without its leading 0) → 0XXXXXXXXX, or null when it does not look
-- like a Somaliland mobile number (9 digits starting with 6, 06 + 8 digits, or +252 6…).
create or replace function app.survey_phone(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when d ~ '^6\d{8}$' then '0' || d
    when d ~ '^06\d{8}$' then d
    when d ~ '^2526\d{8}$' then '0' || substr(d, 4)
  end
  from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x
$$;

-- Business date of a submission.
create or replace function app.survey_day(p timestamptz)
returns date
language sql
immutable
set search_path = ''
as $$
  select (p at time zone 'Africa/Mogadishu')::date
$$;

-- One condition {path, values[], not?}: the answer at path is (not) one of values. A missing answer counts as ''.
create or replace function app.survey_cond(d jsonb, c jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case when coalesce((c ->> 'not')::boolean, false)
    then not (coalesce(d ->> (c ->> 'path'), '') in (select jsonb_array_elements_text(coalesce(c -> 'values', '[]'::jsonb))))
    else coalesce(d ->> (c ->> 'path'), '') in (select jsonb_array_elements_text(coalesce(c -> 'values', '[]'::jsonb)))
  end
$$;

-- Does a submission pass the list filters? p: from, to (dates), filters (all must hold), either (at least one),
-- search (text anywhere in the answers; a phone with or without its 0), include_test, include_deleted,
-- quality (bad_phone | dup_phone | no_gps | old_version) with phone_path / latest_version.
create or replace function app.survey_match(s public.survey_submissions, p jsonb)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  v_search text := nullif(trim(coalesce(p ->> 'search', '')), '');
  v_quality text := nullif(p ->> 'quality', '');
  v_phone_path text := nullif(p ->> 'phone_path', '');
  v_phone text;
begin
  if s.deleted_in_kobo and not coalesce((p ->> 'include_deleted')::boolean, false) then return false; end if;
  if s.is_test and not coalesce((p ->> 'include_test')::boolean, false) then return false; end if;
  if nullif(p ->> 'from', '') is not null and (s.submitted_at is null or app.survey_day(s.submitted_at) < (p ->> 'from')::date) then return false; end if;
  if nullif(p ->> 'to', '') is not null and (s.submitted_at is null or app.survey_day(s.submitted_at) > (p ->> 'to')::date) then return false; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p -> 'filters', '[]'::jsonb)) c where not app.survey_cond(s.data, c)) then return false; end if;
  if jsonb_array_length(coalesce(p -> 'either', '[]'::jsonb)) > 0
     and not exists (select 1 from jsonb_array_elements(p -> 'either') c where app.survey_cond(s.data, c)) then return false; end if;
  if v_search is not null then
    if not (s.data::text ilike '%' || replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_') || '%'
            or (v_search ~ '^0\d{8,}$' and s.data::text like '%' || substr(v_search, 2) || '%')
            or s.kobo_id::text = v_search) then
      return false;
    end if;
  end if;
  if v_quality is not null then
    v_phone := case when v_phone_path is not null then nullif(s.data ->> v_phone_path, '') end;
    case v_quality
      when 'bad_phone' then return v_phone is not null and app.survey_phone(v_phone) is null;
      when 'dup_phone' then
        return app.survey_phone(v_phone) is not null and exists (
          select 1 from public.survey_submissions o
          where o.project_key = s.project_key and o.id <> s.id and not o.deleted_in_kobo and not o.is_test
            and app.survey_phone(o.data ->> v_phone_path) = app.survey_phone(v_phone));
      when 'no_gps' then return coalesce(s.data -> '_geolocation' ->> 0, '') = '';
      when 'old_version' then return s.form_version is distinct from nullif(p ->> 'latest_version', '');
      else return true;
    end case;
  end if;
  return true;
end;
$$;

create index if not exists survey_submissions_project_day_idx on public.survey_submissions (project_key, app.survey_day(submitted_at));

-- ---------------------------------------------------------------------------
-- Counts and trends (surveys.read)
-- ---------------------------------------------------------------------------

-- Per survey: totals for the selected dates and for today / this week (from Monday) / this month, first and last.
create or replace function public.survey_totals(p_from date default null, p_to date default null)
returns table (project_key text, total bigint, today bigint, week bigint, month bigint, first_at timestamptz, last_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
begin
  if not app.has_permission('surveys.read') then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return query
    select p.key,
           count(s.id) filter (where (p_from is null or app.survey_day(s.submitted_at) >= p_from) and (p_to is null or app.survey_day(s.submitted_at) <= p_to)),
           count(s.id) filter (where app.survey_day(s.submitted_at) = v_today),
           count(s.id) filter (where app.survey_day(s.submitted_at) >= date_trunc('week', v_today)::date),
           count(s.id) filter (where app.survey_day(s.submitted_at) >= date_trunc('month', v_today)::date),
           min(s.submitted_at), max(s.submitted_at)
    from public.survey_projects p
    left join public.survey_submissions s on s.project_key = p.key and not s.deleted_in_kobo and not s.is_test
    group by p.key, p.sort_order
    order by p.sort_order;
end;
$$;

-- Submissions per day / week / month (business dates) for one survey, or all five when p_project is null.
create or replace function public.survey_trend(p_project text, p_from date, p_to date, p_grain text)
returns table (project_key text, bucket date, n bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.has_permission('surveys.read') then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if p_grain not in ('day', 'week', 'month') then raise exception 'SURVEY_INVALID'; end if;
  return query
    select s.project_key, date_trunc(p_grain, app.survey_day(s.submitted_at))::date, count(*)
    from public.survey_submissions s
    where (p_project is null or s.project_key = p_project) and not s.deleted_in_kobo and not s.is_test and s.submitted_at is not null
      and (p_from is null or app.survey_day(s.submitted_at) >= p_from) and (p_to is null or app.survey_day(s.submitted_at) <= p_to)
    group by 1, 2
    order by 2, 1;
end;
$$;

-- How often each answer was given, for each of the given answer paths (one chart per path in the app).
create or replace function public.survey_counts(p_project text, p_from date, p_to date, p_paths text[])
returns table (path text, value text, n bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.has_permission('surveys.read') then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return query
    select x.path, coalesce(s.data ->> x.path, ''), count(*)
    from public.survey_submissions s
    cross join unnest(coalesce(p_paths, '{}')) as x(path)
    where s.project_key = p_project and not s.deleted_in_kobo and not s.is_test and s.data ? x.path
      and (p_from is null or app.survey_day(s.submitted_at) >= p_from) and (p_to is null or app.survey_day(s.submitted_at) <= p_to)
    group by 1, 2;
end;
$$;

-- Data-quality warnings for one survey (counts only).
create or replace function public.survey_quality(p_project text, p_phone_path text, p_gps boolean, p_latest_version text)
returns table (bad_phone bigint, dup_phone bigint, no_gps bigint, old_version bigint, tests bigint, deleted bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.has_permission('surveys.read') then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return query
    with live as (
      select s.* from public.survey_submissions s where s.project_key = p_project and not s.deleted_in_kobo and not s.is_test
    ), phones as (
      select app.survey_phone(l.data ->> p_phone_path) as phone from live l where p_phone_path is not null
    )
    select
      (select count(*) from live l where p_phone_path is not null and nullif(l.data ->> p_phone_path, '') is not null
                                     and app.survey_phone(l.data ->> p_phone_path) is null),
      (select coalesce(sum(c), 0)::bigint from (select count(*) as c from phones where phone is not null group by phone having count(*) > 1) d),
      (select count(*) from live l where p_gps and coalesce(l.data -> '_geolocation' ->> 0, '') = ''),
      (select count(*) from live l where p_latest_version is not null and l.form_version is distinct from p_latest_version),
      (select count(*) from public.survey_submissions s where s.project_key = p_project and s.is_test and not s.deleted_in_kobo),
      (select count(*) from public.survey_submissions s where s.project_key = p_project and s.deleted_in_kobo);
end;
$$;

-- ---------------------------------------------------------------------------
-- Lists, map points and test marks (surveys.submissions / surveys.quality)
-- ---------------------------------------------------------------------------

-- Submissions of one survey that pass the filters (see app.survey_match), newest first, with the total count.
create or replace function public.survey_list(p_project text, p jsonb default '{}'::jsonb)
returns table (id uuid, kobo_id bigint, submitted_at timestamptz, form_version text, data jsonb, edits int, deleted_in_kobo boolean,
               is_test boolean, test_marked_at timestamptz, total bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_limit int := least(greatest(coalesce((p ->> 'limit')::int, 50), 1), 50000);
  v_offset int := greatest(coalesce((p ->> 'offset')::int, 0), 0);
begin
  if not app.has_permission('surveys.submissions') then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if jsonb_typeof(coalesce(p, '{}'::jsonb)) <> 'object' then raise exception 'SURVEY_INVALID'; end if;
  return query
    select s.id, s.kobo_id, s.submitted_at, s.form_version, s.data, s.edits, s.deleted_in_kobo, s.is_test, s.test_marked_at,
           count(*) over ()
    from public.survey_submissions s
    where s.project_key = p_project and app.survey_match(s, coalesce(p, '{}'::jsonb))
    order by s.submitted_at desc nulls last, s.kobo_id desc
    limit v_limit offset v_offset;
end;
$$;

-- GPS points of a survey's submissions (for the map), newest first.
create or replace function public.survey_points(p_project text, p_from date, p_to date)
returns table (id uuid, lat double precision, lng double precision, submitted_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.has_permission('surveys.submissions') then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return query
    select s.id, (s.data -> '_geolocation' ->> 0)::double precision, (s.data -> '_geolocation' ->> 1)::double precision, s.submitted_at
    from public.survey_submissions s
    where s.project_key = p_project and not s.deleted_in_kobo and not s.is_test
      and coalesce(s.data -> '_geolocation' ->> 0, '') ~ '^-?\d+(\.\d+)?$' and coalesce(s.data -> '_geolocation' ->> 1, '') ~ '^-?\d+(\.\d+)?$'
      and (p_from is null or app.survey_day(s.submitted_at) >= p_from) and (p_to is null or app.survey_day(s.submitted_at) <= p_to)
    order by s.submitted_at desc
    limit 20000;
end;
$$;

-- Mark (or unmark) a submission as a test entry: kept, left out of every count (D-51). Logged.
create or replace function public.survey_mark_test(p_submission uuid, p_test boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_project text;
begin
  if not app.has_permission('surveys.quality') then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  update public.survey_submissions
     set is_test = p_test, test_marked_by = case when p_test then auth.uid() end, test_marked_at = case when p_test then now() end
   where id = p_submission and is_test is distinct from p_test
  returning project_key into v_project;
  if v_project is not null then
    perform app.log_activity(case when p_test then 'survey.test_marked' else 'survey.test_unmarked' end, 'survey_submissions', p_submission,
                             jsonb_build_object('project', v_project));
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Exports (surveys.export), recorded in export_log
-- ---------------------------------------------------------------------------
alter table public.export_log drop constraint export_log_report_check;
alter table public.export_log add constraint export_log_report_check check (report in (
  'sales', 'classification', 'agents', 'audit', 'refunds', 'stock', 'follow_up', 'free_month', 'export_log', 'payroll', 'payslip', 'leave',
  'survey_submissions', 'survey_leads'));

create or replace function public.survey_log_export(p_project text, p_kind text, p_format text, p_filters jsonb, p_rows int)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not app.has_permission('surveys.export') then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if p_kind not in ('submissions', 'leads') or p_format not in ('csv', 'xlsx') or p_rows is null or p_rows < 0
     or not exists (select 1 from public.survey_projects where key = p_project)
     or jsonb_typeof(coalesce(p_filters, '{}'::jsonb)) <> 'object' then
    raise exception 'EXPORT_INVALID';
  end if;
  insert into public.export_log (user_id, report, format, filters, row_count)
  values (auth.uid(), 'survey_' || p_kind, p_format, jsonb_build_object('survey', p_project) || coalesce(p_filters, '{}'::jsonb), p_rows)
  returning id into v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke execute on function app.survey_phone(text), app.survey_day(timestamptz), app.survey_cond(jsonb, jsonb),
  app.survey_match(public.survey_submissions, jsonb) from public;
grant execute on function app.survey_day(timestamptz) to authenticated, service_role;

revoke execute on function public.survey_totals(date, date), public.survey_trend(text, date, date, text), public.survey_counts(text, date, date, text[]),
  public.survey_quality(text, text, boolean, text), public.survey_list(text, jsonb), public.survey_points(text, date, date),
  public.survey_mark_test(uuid, boolean), public.survey_log_export(text, text, text, jsonb, int)
  from public, anon, service_role;
grant execute on function public.survey_totals(date, date), public.survey_trend(text, date, date, text), public.survey_counts(text, date, date, text[]),
  public.survey_quality(text, text, boolean, text), public.survey_list(text, jsonb), public.survey_points(text, date, date),
  public.survey_mark_test(uuid, boolean), public.survey_log_export(text, text, text, jsonb, int)
  to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261215090000', 'kobo_dashboards');

commit;

select 'Applied 20261215090000_kobo_dashboards successfully' as result;
