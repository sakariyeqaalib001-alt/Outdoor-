-- =====================================================================================
-- Sogasho Outdoor — database change 20261207090000_reports_pdf
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261207090000_reports_pdf.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261207090000') then
    raise exception 'Already applied: 20261207090000_reports_pdf. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261206090000') then
    raise exception 'Apply 20261206090000_reports first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- Phase 15 owner change (D-45, 6 Dec 2026): reports can also be downloaded as PDF (D-26 had PDF for payroll only).
-- A PDF holds the totals and at most 2,000 rows; the export log records the rows actually in the file.

alter table public.export_log drop constraint export_log_format_check;
alter table public.export_log add constraint export_log_format_check check (format in ('csv', 'xlsx', 'pdf'));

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
  if p_format not in ('csv', 'xlsx', 'pdf') or p_rows is null or p_rows < 0 or jsonb_typeof(coalesce(p_filters, '{}'::jsonb)) <> 'object' then
    raise exception 'EXPORT_INVALID';
  end if;
  insert into public.export_log (user_id, report, format, filters, row_count)
  values (auth.uid(), p_report, p_format, coalesce(p_filters, '{}'::jsonb), p_rows)
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.log_export(text, text, jsonb, int) from public, anon, authenticated, service_role;
grant execute on function public.log_export(text, text, jsonb, int) to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261207090000', 'reports_pdf');

commit;

select 'Applied 20261207090000_reports_pdf successfully' as result;
