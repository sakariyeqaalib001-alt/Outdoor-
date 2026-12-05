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
