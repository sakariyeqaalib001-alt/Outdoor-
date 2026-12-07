-- =====================================================================================
-- Sogasho Outdoor — database change 20261212090000_leave_options
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261212090000_leave_options.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261212090000') then
    raise exception 'Already applied: 20261212090000_leave_options. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261211090000') then
    raise exception 'Apply 20261211090000_sick_leave first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- Phase 17 follow-up (D-49, owner 7 Dec 2026): changes D-48.
--
-- • The medical certificate is attached by Super Admin, not by the person: the person asks for sick leave and hands the
--   certificate in; Super Admin attaches it to the waiting (or approved) request. Sick leave longer than
--   sick_proof_after_days (3) cannot be approved until a certificate is attached. The 15-day yearly limit stays.
--   Files go to the request's folder leave/{request_id}/{uuid}.{ext}; people can no longer upload anything.
-- • Sick and Maternity leave can each be switched off in Settings → Leave (leave_sick_enabled, leave_maternity_enabled).
--   A switched-off type cannot be requested; requests already made stay as they are. Annual leave is always on.

insert into public.app_settings (key, value, description) values
  ('leave_sick_enabled',      'true', 'Sick leave can be requested (D-49)'),
  ('leave_maternity_enabled', 'true', 'Maternity leave can be requested (D-49)')
on conflict (key) do nothing;

create or replace function public.admin_set_setting(p_key text, p_value jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_days constant text[] := array['saturday', 'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday'];
  v_old jsonb;
  v_ok boolean;
begin
  if not app.has_permission('settings.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select value into v_old from public.app_settings where key = p_key;
  if not found then raise exception 'UNKNOWN_SETTING'; end if;

  v_ok := case p_key
    when 'payroll_cutoff_day' then app.is_whole_number(p_value, 0, 28)
    when 'incentive_threshold' then app.is_whole_number(p_value, 0, 1000)
    when 'incentive_rate' then app.is_amount(p_value, 0, 1000)
    when 'temp_base_salary' then app.is_amount(p_value, 0, 100000)
    when 'performance_target_units' then app.is_whole_number(p_value, 1, 1000)
    when 'performance_baseline_units' then app.is_whole_number(p_value, 0, 1000)
    when 'free_month_amount' then app.is_amount(p_value, 0, 10000)
    when 'allowed_phone_prefixes' then jsonb_typeof(p_value) = 'array'
      and jsonb_array_length(p_value) <= 20
      and not exists (select 1 from jsonb_array_elements(p_value) e where jsonb_typeof(e) <> 'string' or not (e #>> '{}') ~ '^[1-9][0-9]$')
      and (select count(distinct e) from jsonb_array_elements(p_value) e) = jsonb_array_length(p_value)
    when 'week_start_day' then jsonb_typeof(p_value) = 'string' and (p_value #>> '{}') = any (v_days)
    when 'weekend_days' then jsonb_typeof(p_value) = 'array'
      and jsonb_array_length(p_value) <= 3
      and not exists (select 1 from jsonb_array_elements(p_value) e where jsonb_typeof(e) <> 'string' or not ((e #>> '{}') = any (v_days)))
      and (select count(distinct e) from jsonb_array_elements(p_value) e) = jsonb_array_length(p_value)
    when 'otp_enabled' then jsonb_typeof(p_value) = 'boolean'
    when 'sick_leave_days_per_year' then app.is_whole_number(p_value, 0, 366)
    when 'sick_proof_after_days' then app.is_whole_number(p_value, 0, 60)
    when 'leave_sick_enabled' then jsonb_typeof(p_value) = 'boolean'
    when 'leave_maternity_enabled' then jsonb_typeof(p_value) = 'boolean'
    else false
  end;
  if not coalesce(v_ok, false) then raise exception 'INVALID_SETTING'; end if;

  if p_key = 'performance_target_units'
     and (select (value::text)::int from public.app_settings where key = 'performance_baseline_units') >= (p_value::text)::int then
    raise exception 'BAND_ORDER';
  end if;
  if p_key = 'performance_baseline_units'
     and (p_value::text)::int >= (select (value::text)::int from public.app_settings where key = 'performance_target_units') then
    raise exception 'BAND_ORDER';
  end if;

  update public.app_settings set value = p_value where key = p_key;
  perform app.log_activity('settings.update', 'app_settings', null,
    jsonb_build_object('key', p_key, 'before', v_old, 'after', p_value));
end;
$$;

-- The leave types that can be requested now (Annual always; Sick and Maternity unless switched off).
create or replace function app.leave_type_enabled(p_type text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case p_type
    when 'annual' then true
    when 'sick' then coalesce((select (s.value #>> '{}')::boolean from public.app_settings s where s.key = 'leave_sick_enabled' and jsonb_typeof(s.value) = 'boolean'), true)
    when 'maternity' then coalesce((select (s.value #>> '{}')::boolean from public.app_settings s where s.key = 'leave_maternity_enabled' and jsonb_typeof(s.value) = 'boolean'), true)
    else false
  end
$$;

create or replace function public.leave_types_enabled()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select case when app.is_active_user()
    then array(select x from unnest(array['annual', 'sick', 'maternity']) x where app.leave_type_enabled(x))
    else array[]::text[] end
$$;

-- The certificate may be attached (or replaced) while the request waits or after approval; everything else stays fixed.
create or replace function app.leave_request_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then raise exception 'leave requests cannot be deleted'; end if;
  if new.user_id <> old.user_id or new.leave_type <> old.leave_type or new.start_date <> old.start_date or new.end_date <> old.end_date
     or new.working_days <> old.working_days or new.reason <> old.reason or new.requested_at <> old.requested_at
     or new.client_request_id <> old.client_request_id or new.department <> old.department or new.over_entitlement <> old.over_entitlement then
    raise exception 'a leave request cannot be edited';
  end if;
  if new.status <> old.status and not ((old.status = 'pending' and new.status in ('approved', 'rejected'))
                                       or (old.status = 'approved' and new.status = 'cancelled')) then
    raise exception 'LEAVE_STATUS';
  end if;
  if new.attachment_id is distinct from old.attachment_id and new.status <> 'approved' then raise exception 'LEAVE_NOT_APPROVED'; end if;
  if new.proof_attachment_id is distinct from old.proof_attachment_id
     and (new.leave_type <> 'sick' or new.status not in ('pending', 'approved') or new.status <> old.status) then
    raise exception 'LEAVE_STATUS';
  end if;
  return new;
end;
$$;

-- Storage upload: only Super Admin, only into a request's folder — the signed form for approved leave, a medical
-- certificate for sick leave that is waiting or approved. People no longer upload (D-49).
create or replace function app.leave_object_uploadable(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    app.permission_scope('leave.review') is not distinct from 'all'
    and exists (select 1 from public.leave_requests r where r.id = app.leave_object_request(p_name)
                and (r.status = 'approved' or (r.leave_type = 'sick' and r.status = 'pending'))),
    false)
$$;

-- Super Admin attaches the medical certificate to a sick-leave request (newest one counts; earlier ones are kept).
create or replace function public.attach_medical_certificate(p_request uuid, p_path text, p_file_name text, p_mime text, p_size int)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_r public.leave_requests;
  v_ext text := substring(coalesce(p_path, '') from '\.([a-z]+)$');
  v_id uuid;
  v_found boolean;
begin
  if app.permission_scope('leave.review') is distinct from 'all' then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select * into v_r from public.leave_requests where id = p_request for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_r.leave_type <> 'sick' or v_r.status not in ('pending', 'approved') then raise exception 'LEAVE_STATUS'; end if;
  if app.leave_object_request(p_path) is distinct from p_request then raise exception 'FILE_INVALID'; end if;
  if p_mime is null or p_mime not in ('application/pdf', 'image/jpeg', 'image/png')
     or (p_mime = 'application/pdf') <> (v_ext = 'pdf') or (p_mime = 'image/jpeg') <> (v_ext = 'jpg') or (p_mime = 'image/png') <> (v_ext = 'png') then
    raise exception 'FILE_TYPE';
  end if;
  if p_size is null or p_size < 1 or p_size > 5242880 then raise exception 'FILE_SIZE'; end if;
  if length(btrim(coalesce(p_file_name, ''))) not between 1 and 200 then raise exception 'FILE_INVALID'; end if;
  if exists (select 1 from public.private_attachments a where a.object_path = p_path) then raise exception 'FILE_INVALID'; end if;
  if to_regclass('storage.objects') is not null then
    execute 'select exists (select 1 from storage.objects o where o.bucket_id = $1 and o.name = $2)' into v_found using 'leave-attachments', p_path;
    if not v_found then raise exception 'FILE_MISSING'; end if;
  end if;
  insert into public.private_attachments (bucket, object_path, entity_type, entity_id, file_name, mime_type, size_bytes, uploaded_by, purpose)
  values ('leave-attachments', p_path, 'leave_requests', p_request, btrim(p_file_name), p_mime, p_size, v_me, 'medical_proof')
  returning id into v_id;
  update public.leave_requests set proof_attachment_id = v_id, updated_by = v_me where id = p_request;
  perform app.log_activity('leave.certificate_attach', 'leave_requests', p_request, jsonb_build_object('attachment_id', v_id, 'size', p_size));
  return v_id;
end;
$$;

-- The signed form must not be stored as a certificate path or vice versa: attach_leave_document keeps 'signed_form'.

-- Request (replaces D-48): no file from the person; switched-off types refused; the sick limit stays.
create or replace function public.request_leave(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
  v_req uuid;
  v_type text := p ->> 'leave_type';
  v_from date;
  v_to date;
  v_reason text := btrim(coalesce(p ->> 'reason', ''));
  v_dept text := coalesce(nullif(btrim(coalesce(p ->> 'department', '')), ''), 'Outdoor');
  v_days int;
  v_ent int;
  v_t record;
  v_over boolean := false;
  v_id uuid;
begin
  if app.permission_scope('leave.request') is null then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if app.is_super_admin(v_me) then raise exception 'SUPER_ADMIN_NO_LEAVE'; end if;
  begin
    v_req := (p ->> 'client_request_id')::uuid;
    v_from := (p ->> 'start_date')::date;
    v_to := (p ->> 'end_date')::date;
  exception when others then
    raise exception 'LEAVE_INVALID';
  end;
  if v_req is null or p ? 'proof_path' then raise exception 'LEAVE_INVALID'; end if;
  select r.id into v_id from public.leave_requests r where r.client_request_id = v_req and r.user_id = v_me;
  if found then return v_id; end if;

  if v_type is null or v_type not in ('annual', 'sick', 'maternity') then raise exception 'LEAVE_TYPE'; end if;
  if not app.leave_type_enabled(v_type) then raise exception 'LEAVE_TYPE_OFF'; end if;
  if v_from is null or v_to is null or v_to < v_from then raise exception 'LEAVE_DATES'; end if;
  if extract(year from v_from) <> extract(year from v_to) then raise exception 'LEAVE_CROSSES_YEAR'; end if;
  if v_from < v_today - 365 or v_to > v_today + 365 then raise exception 'LEAVE_DATES'; end if;
  if length(v_reason) < 3 or length(v_reason) > 500 then raise exception 'LEAVE_REASON'; end if;
  if length(v_dept) > 60 then raise exception 'LEAVE_INVALID'; end if;
  if exists (select 1 from public.leave_requests r where r.user_id = v_me and r.status in ('pending', 'approved')
             and daterange(r.start_date, r.end_date, '[]') && daterange(v_from, v_to, '[]')) then
    raise exception 'LEAVE_OVERLAP';
  end if;
  v_days := app.leave_days(v_from, v_to);
  if v_days < 1 then raise exception 'LEAVE_NO_DAYS'; end if;

  if v_type = 'annual' then
    select e.annual_days into v_ent from public.leave_entitlements e where e.user_id = v_me and e.year = extract(year from v_from)::int;
    select * into v_t from app.leave_annual_taken(v_me, extract(year from v_from)::int);
    v_over := v_days > coalesce(v_ent, 0) - v_t.used - v_t.pending;
  end if;
  if v_type = 'sick' then
    select * into v_t from app.leave_sick_taken(v_me, extract(year from v_from)::int);
    if v_t.used + v_t.pending + v_days > app.setting_int('sick_leave_days_per_year', 15) then raise exception 'SICK_LIMIT'; end if;
  end if;

  insert into public.leave_requests (client_request_id, user_id, department, leave_type, start_date, end_date, working_days, reason,
                                     over_entitlement, updated_by)
  values (v_req, v_me, v_dept, v_type, v_from, v_to, v_days, v_reason, v_over, v_me)
  returning id into v_id;

  perform app.log_activity('leave.request', 'leave_requests', v_id,
    jsonb_build_object('type', v_type, 'start', v_from, 'end', v_to, 'days', v_days, 'over_entitlement', v_over));
  perform app.notify(a, 'leave_pending', 'leave_requests', v_id,
    jsonb_build_object('agent', app.agent_name(v_me), 'days', v_days, 'type', v_type))
  from app.super_admins() a
  where a <> v_me;
  return v_id;
end;
$$;

-- Decide (replaces D-48): sick leave longer than the certificate rule needs the certificate attached before approval.
create or replace function public.decide_leave(p_request uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_r public.leave_requests;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_ent int;
  v_t record;
  v_over boolean := false;
begin
  if app.permission_scope('leave.review') is distinct from 'all' then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_approve is null then raise exception 'LEAVE_INVALID'; end if;
  select * into v_r from public.leave_requests where id = p_request for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_r.status <> 'pending' then raise exception 'ALREADY_DECIDED'; end if;
  if v_r.user_id = v_me then raise exception 'SELF_APPROVAL'; end if;
  if v_note is not null and length(v_note) > 500 then raise exception 'LEAVE_REASON'; end if;

  if not p_approve then
    if v_note is null or length(v_note) < 3 then raise exception 'REASON_REQUIRED'; end if;
    update public.leave_requests set status = 'rejected', decided_by = v_me, decided_at = now(), decision_note = v_note, updated_by = v_me
     where id = p_request;
    perform app.log_activity('leave.reject', 'leave_requests', p_request, jsonb_build_object('user_id', v_r.user_id));
    perform app.notify(v_r.user_id, 'leave_rejected', 'leave_requests', p_request,
      jsonb_build_object('days', v_r.working_days, 'type', v_r.leave_type, 'reason', v_note));
    return;
  end if;

  if v_r.leave_type = 'sick' then
    if v_r.working_days > app.setting_int('sick_proof_after_days', 3) and v_r.proof_attachment_id is null then raise exception 'PROOF_REQUIRED'; end if;
    select * into v_t from app.leave_sick_taken(v_r.user_id, extract(year from v_r.start_date)::int, v_r.id);
    if v_t.used + v_r.working_days > app.setting_int('sick_leave_days_per_year', 15) then raise exception 'SICK_LIMIT'; end if;
  end if;
  if v_r.leave_type = 'annual' then
    select e.annual_days into v_ent from public.leave_entitlements e where e.user_id = v_r.user_id and e.year = extract(year from v_r.start_date)::int;
    select * into v_t from app.leave_annual_taken(v_r.user_id, extract(year from v_r.start_date)::int, v_r.id);
    v_over := v_r.working_days > coalesce(v_ent, 0) - v_t.used;
  end if;
  if v_over and (v_note is null or length(v_note) < 3) then raise exception 'LEAVE_OVER_ENTITLEMENT'; end if;

  update public.leave_requests
     set status = 'approved', decided_by = v_me, decided_at = now(),
         decision_note = case when v_over then null else v_note end,
         override_reason = case when v_over then v_note end, updated_by = v_me
   where id = p_request;
  perform app.log_activity('leave.approve', 'leave_requests', p_request,
    jsonb_build_object('user_id', v_r.user_id, 'days', v_r.working_days, 'override', v_over));
  perform app.notify(v_r.user_id, 'leave_approved', 'leave_requests', p_request, jsonb_build_object('days', v_r.working_days, 'type', v_r.leave_type));
end;
$$;

revoke execute on function app.leave_type_enabled(text) from public;
revoke execute on function public.leave_types_enabled(), public.attach_medical_certificate(uuid, text, text, text, int)
  from public, anon, authenticated, service_role;
grant execute on function public.leave_types_enabled(), public.attach_medical_certificate(uuid, text, text, text, int) to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261212090000', 'leave_options');

commit;

select 'Applied 20261212090000_leave_options successfully' as result;
