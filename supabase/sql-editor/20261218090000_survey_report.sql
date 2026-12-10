-- =====================================================================================
-- Sogasho Outdoor — database change 20261218090000_survey_report
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261218090000_survey_report.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261218090000') then
    raise exception 'Already applied: 20261218090000_survey_report. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261217090000') then
    raise exception 'Apply 20261217090000_survey_verification first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- KoboToolbox Surveys report in Reports (owner request, 10 Dec 2026; T-50).
--
-- Who: the same people as the survey pages — reports.read and surveys.read. Downloads also need reports.export and
-- surveys.export, as survey downloads do today, so nobody gains access to survey data they cannot see or export now.
-- Figures: per survey, the submissions whose business day falls in the report period (test entries and entries deleted
-- in Kobo left out, as on the survey pages) and the Follow-up Team's CRM check counts (Phase 18c). The list of
-- submissions is read through survey_list (surveys.submissions). Read-only: nothing here touches the Kobo sync, the
-- stored Kobo answers or the verification values.

-- ---------------------------------------------------------------------------
-- The report in the catalogue, the export log and the export check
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
  from unnest(array['sales', 'classification', 'agents', 'free_month', 'refunds', 'follow_up', 'stock', 'audit', 'leave', 'surveys', 'export_log']) r
  where app.report_allowed(r)
$$;

alter table public.export_log drop constraint export_log_report_check;
alter table public.export_log add constraint export_log_report_check check (report in (
  'sales', 'classification', 'agents', 'audit', 'refunds', 'stock', 'follow_up', 'free_month', 'export_log', 'payroll', 'payslip', 'leave',
  'survey_submissions', 'survey_leads', 'surveys'));

create or replace function public.log_export(p_report text, p_format text, p_filters jsonb, p_rows int)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not app.has_permission('reports.export') or not app.report_allowed(p_report)
     or (p_report = 'surveys' and not app.has_permission('surveys.export')) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_format not in ('csv', 'xlsx', 'pdf') or p_rows is null or p_rows < 0 or jsonb_typeof(coalesce(p_filters, '{}'::jsonb)) <> 'object' then
    raise exception 'EXPORT_INVALID';
  end if;
  insert into public.export_log (user_id, report, format, filters, row_count)
  values (auth.uid(), p_report, p_format, coalesce(p_filters, '{}'::jsonb), p_rows)
  returning id into v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- The report period as dates (the survey figures are counted by business day), and the CRM check counts per survey
-- ---------------------------------------------------------------------------
create or replace function public.report_survey_period(p jsonb)
returns table (from_date date, to_date date)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
begin
  perform app.require_report('surveys');
  select * into r from app.report_period(p);
  return query select r.from_date, r.to_date;
end;
$$;

create or replace function public.report_survey_checks(p jsonb)
returns table (
  project_key text, submissions bigint, verified_active bigint, verified_expired bigint, not_found bigint, pending bigint,
  with_index bigint, with_branch bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  r record;
begin
  perform app.require_report('surveys');
  select * into r from app.report_period(p);
  return query
    select pr.key,
           count(s.id),
           count(s.id) filter (where v.crm_status = 'verified_active'),
           count(s.id) filter (where v.crm_status = 'verified_expired'),
           count(s.id) filter (where v.crm_status = 'not_found'),
           count(s.id) filter (where v.crm_status is null),
           count(s.id) filter (where v.index_number is not null),
           count(s.id) filter (where v.branch_id is not null)
    from public.survey_projects pr
    left join public.survey_submissions s
      on s.project_key = pr.key and not s.deleted_in_kobo and not s.is_test
     and app.survey_day(s.submitted_at) between r.from_date and r.to_date
    left join public.survey_verifications v on v.submission_id = s.id
    group by pr.key, pr.sort_order
    order by pr.sort_order;
end;
$$;

revoke execute on function public.report_survey_period(jsonb), public.report_survey_checks(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.report_survey_period(jsonb), public.report_survey_checks(jsonb) to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261218090000', 'survey_report');

commit;

select 'Applied 20261218090000_survey_report successfully' as result;
