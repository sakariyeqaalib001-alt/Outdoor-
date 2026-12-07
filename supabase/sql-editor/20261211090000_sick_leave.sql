-- =====================================================================================
-- Sogasho Outdoor — database change 20261211090000_sick_leave
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261211090000_sick_leave.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261211090000') then
    raise exception 'Already applied: 20261211090000_sick_leave. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261210090000') then
    raise exception 'Apply 20261210090000_leave first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- Phase 17 follow-up (D-48, owner 7 Dec 2026): stricter sick leave.
--
-- • Sick leave: at most 15 working days per person per calendar year (Settings → sick_leave_days_per_year). Waiting and
--   approved sick days count; a request that would go above the limit is refused, and nobody can approve above it.
-- • Sick leave of more than 3 working days (Settings → sick_proof_after_days) must come with a medical certificate
--   (PDF / JPG / PNG, ≤ 5 MB), attached by the person when they ask. The file goes to the private bucket at
--   proof/{user_id}/{uuid}.{ext}; only that person (to upload and read) and Super Admin (to read) can reach it.
-- • Annual leave (per-person days, override reason) and Maternity leave are unchanged.

-- ---------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------
insert into public.app_settings (key, value, description) values
  ('sick_leave_days_per_year', '15', 'Most sick-leave working days per person per year; above it a request is refused (D-48)'),
  ('sick_proof_after_days',    '3',  'Sick leave longer than this many working days needs a medical certificate (D-48)')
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

create or replace function app.setting_int(p_key text, p_default int)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select (s.value #>> '{}')::int from public.app_settings s where s.key = p_key and jsonb_typeof(s.value) = 'number'), p_default)
$$;

-- ---------------------------------------------------------------------------
-- Medical certificate on the request
-- ---------------------------------------------------------------------------
alter table public.private_attachments add column purpose text not null default 'signed_form'
  check (purpose in ('signed_form', 'medical_proof'));
alter table public.leave_requests add column proof_attachment_id uuid references public.private_attachments (id);
comment on column public.leave_requests.proof_attachment_id is 'Medical certificate attached by the person with a sick-leave request (D-48). Set once, never changed.';

create or replace function app.leave_request_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then raise exception 'leave requests cannot be deleted'; end if;
  if new.user_id <> old.user_id or new.leave_type <> old.leave_type or new.start_date <> old.start_date or new.end_date <> old.end_date
     or new.working_days <> old.working_days or new.reason <> old.reason or new.requested_at <> old.requested_at
     or new.client_request_id <> old.client_request_id or new.department <> old.department or new.over_entitlement <> old.over_entitlement
     or new.proof_attachment_id is distinct from old.proof_attachment_id then
    raise exception 'a leave request cannot be edited';
  end if;
  if new.status <> old.status and not ((old.status = 'pending' and new.status in ('approved', 'rejected'))
                                       or (old.status = 'approved' and new.status = 'cancelled')) then
    raise exception 'LEAVE_STATUS';
  end if;
  if new.attachment_id is distinct from old.attachment_id and new.status <> 'approved' then raise exception 'LEAVE_NOT_APPROVED'; end if;
  return new;
end;
$$;

-- The owner of a medical-certificate path: proof/{user_id}/{uuid}.{pdf|jpg|png}; null for any other path.
create or replace function app.proof_object_owner(p_name text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case when p_name ~ '^proof/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|jpg|png)$'
              then split_part(p_name, '/', 2)::uuid end
$$;

-- Storage policies (the policies call these by name): signed forms as before; a medical certificate is uploaded by the
-- person themself into their own proof folder (never by a Super Admin), and read by that person or Super Admin.
create or replace function app.leave_object_uploadable(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (app.permission_scope('leave.review') is not distinct from 'all'
       and exists (select 1 from public.leave_requests r where r.id = app.leave_object_request(p_name) and r.status = 'approved'))
    or (app.proof_object_owner(p_name) = auth.uid() and app.has_permission('leave.request') and not app.is_super_admin(auth.uid())),
    false)
$$;

create or replace function app.leave_object_readable(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (app.leave_object_request(p_name) is not null or app.proof_object_owner(p_name) is not null) and (
      app.permission_scope('leave.review') is not distinct from 'all'
      or (app.proof_object_owner(p_name) = auth.uid() and app.has_permission('leave.request'))
      or exists (select 1 from public.private_attachments a join public.leave_requests r on r.id = a.entity_id
                 where a.object_path = p_name and a.entity_type = 'leave_requests' and r.user_id = auth.uid()
                   and app.has_permission('leave.request'))),
    false)
$$;

-- Approved and waiting sick days of a person in a year (one request may be left out).
create or replace function app.leave_sick_taken(p_user uuid, p_year int, p_except uuid default null)
returns table (used int, pending int)
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(r.working_days) filter (where r.status = 'approved'), 0)::int,
         coalesce(sum(r.working_days) filter (where r.status = 'pending'), 0)::int
  from public.leave_requests r
  where r.user_id = p_user and r.leave_type = 'sick' and extract(year from r.start_date) = p_year
    and r.status in ('approved', 'pending') and (p_except is null or r.id <> p_except)
$$;

-- ---------------------------------------------------------------------------
-- Request (replaces the Phase 17 version): sick-leave limit and medical certificate
-- ---------------------------------------------------------------------------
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
  v_proof text := nullif(p ->> 'proof_path', '');
  v_proof_name text := btrim(coalesce(p ->> 'proof_name', ''));
  v_proof_mime text := p ->> 'proof_mime';
  v_proof_size int;
  v_ext text;
  v_found boolean;
  v_proof_id uuid;
begin
  if app.permission_scope('leave.request') is null then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if app.is_super_admin(v_me) then raise exception 'SUPER_ADMIN_NO_LEAVE'; end if;
  begin
    v_req := (p ->> 'client_request_id')::uuid;
    v_from := (p ->> 'start_date')::date;
    v_to := (p ->> 'end_date')::date;
    v_proof_size := (p ->> 'proof_size')::int;
  exception when others then
    raise exception 'LEAVE_INVALID';
  end;
  if v_req is null then raise exception 'LEAVE_INVALID'; end if;
  select r.id into v_id from public.leave_requests r where r.client_request_id = v_req and r.user_id = v_me;
  if found then return v_id; end if;

  if v_type is null or v_type not in ('annual', 'sick', 'maternity') then raise exception 'LEAVE_TYPE'; end if;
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
    if v_days > app.setting_int('sick_proof_after_days', 3) and v_proof is null then raise exception 'PROOF_REQUIRED'; end if;
  elsif v_proof is not null then
    raise exception 'LEAVE_INVALID';
  end if;

  v_id := gen_random_uuid();
  if v_proof is not null then
    v_ext := substring(v_proof from '\.([a-z]+)$');
    if app.proof_object_owner(v_proof) is distinct from v_me then raise exception 'FILE_INVALID'; end if;
    if v_proof_mime is null or v_proof_mime not in ('application/pdf', 'image/jpeg', 'image/png')
       or (v_proof_mime = 'application/pdf') <> (v_ext = 'pdf') or (v_proof_mime = 'image/jpeg') <> (v_ext = 'jpg')
       or (v_proof_mime = 'image/png') <> (v_ext = 'png') then
      raise exception 'FILE_TYPE';
    end if;
    if v_proof_size is null or v_proof_size < 1 or v_proof_size > 5242880 then raise exception 'FILE_SIZE'; end if;
    if length(v_proof_name) not between 1 and 200 then raise exception 'FILE_INVALID'; end if;
    if exists (select 1 from public.private_attachments a where a.object_path = v_proof) then raise exception 'FILE_INVALID'; end if;
    if to_regclass('storage.objects') is not null then
      execute 'select exists (select 1 from storage.objects o where o.bucket_id = $1 and o.name = $2)' into v_found using 'leave-attachments', v_proof;
      if not v_found then raise exception 'FILE_MISSING'; end if;
    end if;
    insert into public.private_attachments (bucket, object_path, entity_type, entity_id, file_name, mime_type, size_bytes, uploaded_by, purpose)
    values ('leave-attachments', v_proof, 'leave_requests', v_id, v_proof_name, v_proof_mime, v_proof_size, v_me, 'medical_proof')
    returning id into v_proof_id;
  end if;

  insert into public.leave_requests (id, client_request_id, user_id, department, leave_type, start_date, end_date, working_days, reason,
                                     over_entitlement, proof_attachment_id, updated_by)
  values (v_id, v_req, v_me, v_dept, v_type, v_from, v_to, v_days, v_reason, v_over, v_proof_id, v_me);

  perform app.log_activity('leave.request', 'leave_requests', v_id,
    jsonb_build_object('type', v_type, 'start', v_from, 'end', v_to, 'days', v_days, 'over_entitlement', v_over, 'proof', v_proof_id is not null));
  perform app.notify(a, 'leave_pending', 'leave_requests', v_id,
    jsonb_build_object('agent', app.agent_name(v_me), 'days', v_days, 'type', v_type))
  from app.super_admins() a
  where a <> v_me;
  return v_id;
end;
$$;

-- Decide (replaces the Phase 17 version): sick leave can never be approved above the yearly limit.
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

-- ---------------------------------------------------------------------------
-- Balance, people, documents, report: now with sick leave and the medical certificate
-- ---------------------------------------------------------------------------
drop function public.leave_balance(uuid, int);
create function public.leave_balance(p_user uuid default null, p_year int default null)
returns table (user_id uuid, year int, entitlement int, used int, pending int, remaining int,
               sick_limit int, sick_used int, sick_pending int, sick_remaining int, sick_proof_after int)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := coalesce(p_user, auth.uid());
  v_year int := coalesce(p_year, extract(year from (now() at time zone 'Africa/Mogadishu'))::int);
  v_ent int;
  v_a record;
  v_s record;
  v_limit int := app.setting_int('sick_leave_days_per_year', 15);
begin
  if not app.leave_visible(v_user) then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  select e.annual_days into v_ent from public.leave_entitlements e where e.user_id = v_user and e.year = v_year;
  select * into v_a from app.leave_annual_taken(v_user, v_year);
  select * into v_s from app.leave_sick_taken(v_user, v_year);
  return query select v_user, v_year, v_ent, v_a.used, v_a.pending, coalesce(v_ent, 0) - v_a.used,
                      v_limit, v_s.used, v_s.pending, greatest(v_limit - v_s.used - v_s.pending, 0),
                      app.setting_int('sick_proof_after_days', 3);
end;
$$;

drop function public.leave_people(int);
create function public.leave_people(p_year int)
returns table (user_id uuid, full_name text, is_active boolean, roles text[], entitlement int, used int, pending int, remaining int, note text,
               sick_used int, sick_pending int)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (app.permission_scope('leave.assign') is not distinct from 'all' or app.permission_scope('leave.review') is not distinct from 'all') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    select u.id, u.full_name, u.is_active,
           array(select ur.role_key from public.user_roles ur where ur.user_id = u.id order by ur.role_key),
           e.annual_days, t.used, t.pending, coalesce(e.annual_days, 0) - t.used, e.note, s.used, s.pending
    from public.user_profiles u
    left join public.leave_entitlements e on e.user_id = u.id and e.year = p_year
    cross join lateral app.leave_annual_taken(u.id, p_year) t
    cross join lateral app.leave_sick_taken(u.id, p_year) s
    where exists (select 1 from public.user_roles ur join public.role_permissions rp on rp.role_key = ur.role_key
                  where ur.user_id = u.id and rp.permission_key = 'leave.request')
      and not app.is_super_admin(u.id)
    order by u.is_active desc, u.full_name;
end;
$$;

drop function public.leave_document(uuid);
create function public.leave_document(p_request uuid, p_kind text default 'signed_form')
returns table (object_path text, file_name text, mime_type text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_r public.leave_requests;
  v_att uuid;
begin
  select * into v_r from public.leave_requests where id = p_request;
  if not found or not app.leave_visible(v_r.user_id) then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  v_att := case p_kind when 'signed_form' then v_r.attachment_id when 'medical_proof' then v_r.proof_attachment_id end;
  if v_att is null then raise exception 'NOT_FOUND'; end if;
  perform app.log_activity('leave.document_open', 'leave_requests', p_request, jsonb_build_object('attachment_id', v_att, 'kind', p_kind));
  return query select a.object_path, a.file_name, a.mime_type from public.private_attachments a where a.id = v_att;
end;
$$;

drop function public.report_leave(jsonb);
create function public.report_leave(p jsonb)
returns table (
  request_id uuid, full_name text, department text, leave_type text, start_date date, end_date date, working_days int, status text,
  reason text, requested_at timestamptz, decider text, decided_at timestamptz, decision_note text, override_reason text,
  over_entitlement boolean, has_document boolean, cancelled_at timestamptz, cancel_reason text, has_proof boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
begin
  perform app.require_report('leave');
  select * into r from app.report_period(p);
  return query
    select x.id, u.full_name, x.department, x.leave_type, x.start_date, x.end_date, x.working_days, x.status, x.reason, x.requested_at,
           d.full_name, x.decided_at, x.decision_note, x.override_reason, x.over_entitlement, x.attachment_id is not null, x.cancelled_at,
           x.cancel_reason, x.proof_attachment_id is not null
    from public.leave_requests x
    join public.user_profiles u on u.id = x.user_id
    left join public.user_profiles d on d.id = x.decided_by
    where x.start_date <= r.to_date and x.end_date >= r.from_date
      and (nullif(p ->> 'status', '') is null or x.status = p ->> 'status')
    order by x.start_date, u.full_name;
end;
$$;

revoke execute on function app.setting_int(text, int), app.proof_object_owner(text), app.leave_sick_taken(uuid, int, uuid) from public;
grant execute on function app.proof_object_owner(text) to authenticated;
revoke execute on function public.leave_balance(uuid, int), public.leave_people(int), public.leave_document(uuid, text), public.report_leave(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.leave_balance(uuid, int), public.leave_people(int), public.leave_document(uuid, text), public.report_leave(jsonb)
  to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261211090000', 'sick_leave');

commit;

select 'Applied 20261211090000_sick_leave successfully' as result;
