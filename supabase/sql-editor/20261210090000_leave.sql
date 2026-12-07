-- =====================================================================================
-- Sogasho Outdoor — database change 20261210090000_leave
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261210090000_leave.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261210090000') then
    raise exception 'Already applied: 20261210090000_leave. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261209090000') then
    raise exception 'Apply 20261209090000_payroll_auto_update first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- Phase 17 — Leave management (BRD §6.8 FR-LEAVE-01…08, D-18; SDD §16; Roadmap Phase 17; UAT-25; T-34).
--
-- leave_entitlements      : annual leave days per person and year, set by Super Admin (leave.assign).
-- leave_requests          : a person's own request (leave.request): Annual / Sick / Maternity, dates, working days
--                           (counted here: weekend days from Settings and public holidays left out), reason.
--                           pending → approved / rejected (Super Admin, leave.review); approved → cancelled before it starts.
--                           Never deleted; dates, type and reason never edited.
-- private_attachments     : the signed leave document (PDF / JPG / PNG, ≤ 5 MB) in the private Storage bucket
--                           'leave-attachments' at leave/{request_id}/{uuid}.{ext}. Read only through a short-lived
--                           signed link after the permission check; there is no public URL.
-- Leave never changes payroll (FR-LEAVE-08): nothing here is read by the payroll calculation.
-- Leave report (Super Admin) joins the Reports module.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.leave_entitlements (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.user_profiles (id),
  year        int not null check (year between 2020 and 2100),
  annual_days int not null check (annual_days between 0 and 366),
  note        text check (note is null or length(note) <= 300),
  created_at  timestamptz not null default now(),
  created_by  uuid,
  updated_at  timestamptz not null default now(),
  updated_by  uuid,
  constraint leave_entitlements_one unique (user_id, year)
);
create trigger leave_entitlements_touch before update on public.leave_entitlements for each row execute function app.touch_updated();
create trigger leave_entitlements_no_delete before delete on public.leave_entitlements for each row execute function app.prevent_change();
comment on table public.leave_entitlements is 'Annual leave days per person and year (FR-LEAVE-01). Written only by public.set_leave_entitlement.';

create table public.private_attachments (
  id          uuid primary key default gen_random_uuid(),
  bucket      text not null check (bucket = 'leave-attachments'),
  object_path text not null unique,
  entity_type text not null check (entity_type in ('leave_requests')),
  entity_id   uuid not null,
  file_name   text not null check (length(btrim(file_name)) between 1 and 200),
  mime_type   text not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png')),
  size_bytes  int not null check (size_bytes between 1 and 5242880),
  uploaded_by uuid not null references public.user_profiles (id),
  created_at  timestamptz not null default now()
);
create index private_attachments_entity_idx on public.private_attachments (entity_type, entity_id, created_at desc);
create trigger private_attachments_append_only before update or delete on public.private_attachments
  for each row execute function app.prevent_change();
comment on table public.private_attachments is
  'Private files (FR-LEAVE-04): metadata of objects in a private Storage bucket. Append-only; a replacement is a new row.';

create table public.leave_requests (
  id                uuid primary key default gen_random_uuid(),
  client_request_id uuid not null,
  user_id           uuid not null references public.user_profiles (id),
  department        text not null default 'Outdoor' check (length(btrim(department)) between 2 and 60),
  leave_type        text not null check (leave_type in ('annual', 'sick', 'maternity')),
  start_date        date not null,
  end_date          date not null,
  working_days      int not null check (working_days > 0),
  reason            text not null check (length(btrim(reason)) between 3 and 500),
  status            text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  over_entitlement  boolean not null default false,   -- annual request above the remaining days when it was made
  requested_at      timestamptz not null default now(),
  decided_by        uuid references public.user_profiles (id),
  decided_at        timestamptz,
  decision_note     text check (decision_note is null or length(decision_note) <= 500),
  override_reason   text check (override_reason is null or length(override_reason) <= 500),
  cancelled_by      uuid references public.user_profiles (id),
  cancelled_at      timestamptz,
  cancel_reason     text check (cancel_reason is null or length(cancel_reason) <= 500),
  attachment_id     uuid references public.private_attachments (id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  updated_by        uuid,
  constraint leave_requests_request_unique unique (client_request_id),
  constraint leave_requests_dates check (end_date >= start_date),
  constraint leave_requests_one_year check (extract(year from start_date) = extract(year from end_date)),
  constraint leave_requests_decided check ((status = 'pending') = (decided_by is null and decided_at is null)),
  constraint leave_requests_cancelled check ((status = 'cancelled') = (cancelled_by is not null and cancelled_at is not null))
);
create index leave_requests_user_idx on public.leave_requests (user_id, start_date desc);
create index leave_requests_status_idx on public.leave_requests (status, requested_at desc);
create index leave_requests_dates_idx on public.leave_requests (start_date, end_date);
create trigger leave_requests_touch before update on public.leave_requests for each row execute function app.touch_updated();
comment on table public.leave_requests is
  'Leave requests (FR-LEAVE-01…07). Written only by public.request_leave / decide_leave / cancel_leave / attach_leave_document. Never deleted.';

-- Requests are never deleted; what was asked never changes; status only moves forward (FR-LEAVE-05).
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
  return new;
end;
$$;
create trigger leave_requests_guard before update or delete on public.leave_requests for each row execute function app.leave_request_guard();

-- ---------------------------------------------------------------------------
-- Working days (FR-LEAVE-07): the days in the range without the weekend days from Settings (default Friday) and
-- without public holidays.
-- ---------------------------------------------------------------------------
create or replace function app.leave_days(p_from date, p_to date)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  with wk as (
    select coalesce((select array(select jsonb_array_elements_text(s.value)) from public.app_settings s
                     where s.key = 'weekend_days' and jsonb_typeof(s.value) = 'array'), array['friday']) as days
  )
  select count(*)::int
  from wk, generate_series(p_from, p_to, interval '1 day') d
  where p_from <= p_to
    and not (to_char(d, 'FMday') = any (wk.days))
    and not exists (select 1 from public.public_holidays h where h.holiday_date = d::date)
$$;

-- Approved and pending annual days of a person in a year (one request may be left out).
create or replace function app.leave_annual_taken(p_user uuid, p_year int, p_except uuid default null)
returns table (used int, pending int)
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(r.working_days) filter (where r.status = 'approved'), 0)::int,
         coalesce(sum(r.working_days) filter (where r.status = 'pending'), 0)::int
  from public.leave_requests r
  where r.user_id = p_user and r.leave_type = 'annual' and extract(year from r.start_date) = p_year
    and r.status in ('approved', 'pending') and (p_except is null or r.id <> p_except)
$$;

-- Who may see a person's leave: themself (if they may request leave) or Super Admin (leave.review / leave.assign).
create or replace function app.leave_visible(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_active_user() and (
    coalesce(p_user = auth.uid(), false) and app.has_permission('leave.request')
    or app.permission_scope('leave.review') is not distinct from 'all'
    or app.permission_scope('leave.assign') is not distinct from 'all')
$$;

-- ---------------------------------------------------------------------------
-- Notifications: leave kinds
-- ---------------------------------------------------------------------------
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in ('sale_pending', 'sale_approved',
  'sale_rejected', 'switch_pending', 'switch_approved', 'switch_rejected', 'stock_to_accept', 'audit_alert', 'audit_case_assigned',
  'refund_pending', 'refund_approved', 'refund_rejected', 'refund_return',
  'leave_pending', 'leave_approved', 'leave_rejected', 'leave_cancelled'));
alter table public.notifications drop constraint notifications_entity_type_check;
alter table public.notifications add constraint notifications_entity_type_check
  check (entity_type in ('sales', 'product_switches', 'stock_transfers', 'audit_cases', 'refunds', 'leave_requests'));

-- ---------------------------------------------------------------------------
-- API: preview, balance, request, decide, cancel, entitlement
-- ---------------------------------------------------------------------------
-- Working days for a date range, for the request form (the same count the request will store).
create or replace function public.leave_days_preview(p_from date, p_to date)
returns int
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (app.has_permission('leave.request') or app.permission_scope('leave.review') is not distinct from 'all') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then return null; end if;
  return app.leave_days(p_from, p_to);
end;
$$;

-- A person's annual leave for a year: entitlement (null = not set), used (approved), pending and remaining.
create or replace function public.leave_balance(p_user uuid default null, p_year int default null)
returns table (user_id uuid, year int, entitlement int, used int, pending int, remaining int)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := coalesce(p_user, auth.uid());
  v_year int := coalesce(p_year, extract(year from (now() at time zone 'Africa/Mogadishu'))::int);
  v_ent int;
  v_t record;
begin
  if not app.leave_visible(v_user) then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  select e.annual_days into v_ent from public.leave_entitlements e where e.user_id = v_user and e.year = v_year;
  select * into v_t from app.leave_annual_taken(v_user, v_year);
  return query select v_user, v_year, v_ent, v_t.used, v_t.pending, coalesce(v_ent, 0) - v_t.used;
end;
$$;

-- An employee's own request (FR-LEAVE-02, 06, 07). Annual leave above the remaining days is allowed but marked, and
-- the Super Admin must give an override reason to approve it (SDD §16).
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
  -- Super Admins approve leave; they do not request it here (SDD §7.2: leave.request is not a Super Admin permission).
  if app.is_super_admin(v_me) then raise exception 'SUPER_ADMIN_NO_LEAVE'; end if;
  begin
    v_req := (p ->> 'client_request_id')::uuid;
    v_from := (p ->> 'start_date')::date;
    v_to := (p ->> 'end_date')::date;
  exception when others then
    raise exception 'LEAVE_INVALID';
  end;
  if v_req is null then raise exception 'LEAVE_INVALID'; end if;
  -- Same request sent twice (double tap, retry): return the first one.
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

-- Super Admin approves or rejects (FR-LEAVE-01). Never one's own request. Reject needs a reason; approving annual
-- leave above the remaining days needs an override reason.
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

-- Super Admin cancels approved leave that has not started yet (SDD §20).
create or replace function public.cancel_leave(p_request uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_r public.leave_requests;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if app.permission_scope('leave.review') is distinct from 'all' then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select * into v_r from public.leave_requests where id = p_request for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_r.status <> 'approved' then raise exception 'LEAVE_STATUS'; end if;
  if v_r.start_date <= (now() at time zone 'Africa/Mogadishu')::date then raise exception 'LEAVE_STARTED'; end if;
  if v_reason is null or length(v_reason) < 3 or length(v_reason) > 500 then raise exception 'REASON_REQUIRED'; end if;
  update public.leave_requests set status = 'cancelled', cancelled_by = v_me, cancelled_at = now(), cancel_reason = v_reason, updated_by = v_me
   where id = p_request;
  perform app.log_activity('leave.cancel', 'leave_requests', p_request, jsonb_build_object('user_id', v_r.user_id));
  perform app.notify(v_r.user_id, 'leave_cancelled', 'leave_requests', p_request,
    jsonb_build_object('days', v_r.working_days, 'type', v_r.leave_type, 'reason', v_reason));
end;
$$;

-- Super Admin sets a person's annual leave days for a year (FR-LEAVE-01).
create or replace function public.set_leave_entitlement(p_user uuid, p_year int, p_days int, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if app.permission_scope('leave.assign') is distinct from 'all' then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_user is null or not exists (select 1 from public.user_profiles u where u.id = p_user) then raise exception 'NOT_FOUND'; end if;
  if p_year is null or p_year not between 2020 and 2100 or p_days is null or p_days not between 0 and 366
     or (v_note is not null and length(v_note) > 300) then
    raise exception 'ENTITLEMENT_INVALID';
  end if;
  insert into public.leave_entitlements (user_id, year, annual_days, note, created_by, updated_by)
  values (p_user, p_year, p_days, v_note, v_me, v_me)
  on conflict (user_id, year) do update set annual_days = excluded.annual_days, note = excluded.note, updated_by = v_me;
  perform app.log_activity('leave.entitlement', 'user_profiles', p_user, jsonb_build_object('year', p_year, 'days', p_days));
end;
$$;

-- Everyone who may request leave, with their annual balance for a year (Entitlements screen; Super Admin).
create or replace function public.leave_people(p_year int)
returns table (user_id uuid, full_name text, is_active boolean, roles text[], entitlement int, used int, pending int, remaining int, note text)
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
           e.annual_days, t.used, t.pending, coalesce(e.annual_days, 0) - t.used, e.note
    from public.user_profiles u
    left join public.leave_entitlements e on e.user_id = u.id and e.year = p_year
    cross join lateral app.leave_annual_taken(u.id, p_year) t
    where exists (select 1 from public.user_roles ur join public.role_permissions rp on rp.role_key = ur.role_key
                  where ur.user_id = u.id and rp.permission_key = 'leave.request')
      and not app.is_super_admin(u.id)
    order by u.is_active desc, u.full_name;
end;
$$;

-- ---------------------------------------------------------------------------
-- Signed leave document (FR-LEAVE-04; UAT-25)
-- ---------------------------------------------------------------------------
-- The request a Storage object path belongs to: leave/{request_id}/{uuid}.{pdf|jpg|png}; null for any other path.
create or replace function app.leave_object_request(p_name text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case when p_name ~ '^leave/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|jpg|png)$'
              then split_part(p_name, '/', 2)::uuid end
$$;

-- Storage policy: Super Admin may upload to an approved request's folder.
create or replace function app.leave_object_uploadable(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.permission_scope('leave.review') is not distinct from 'all'
     and exists (select 1 from public.leave_requests r where r.id = app.leave_object_request(p_name) and r.status = 'approved')
$$;

-- Storage policy: the person themself (their own attached document) or Super Admin may read.
create or replace function app.leave_object_readable(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(app.leave_object_request(p_name) is not null and (
    app.permission_scope('leave.review') is not distinct from 'all'
    or exists (select 1 from public.private_attachments a join public.leave_requests r on r.id = a.entity_id
               where a.object_path = p_name and a.entity_type = 'leave_requests' and r.user_id = auth.uid()
                 and app.has_permission('leave.request'))), false)
$$;

-- Record an uploaded document against an approved request (the newest one is the request's document; earlier ones stay).
create or replace function public.attach_leave_document(p_request uuid, p_path text, p_file_name text, p_mime text, p_size int)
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
  if v_r.status <> 'approved' then raise exception 'LEAVE_NOT_APPROVED'; end if;
  if app.leave_object_request(p_path) is distinct from p_request then raise exception 'FILE_INVALID'; end if;
  if p_mime is null or p_mime not in ('application/pdf', 'image/jpeg', 'image/png')
     or (p_mime = 'application/pdf') <> (v_ext = 'pdf') or (p_mime = 'image/jpeg') <> (v_ext = 'jpg') or (p_mime = 'image/png') <> (v_ext = 'png') then
    raise exception 'FILE_TYPE';
  end if;
  if p_size is null or p_size < 1 or p_size > 5242880 then raise exception 'FILE_SIZE'; end if;
  if length(btrim(coalesce(p_file_name, ''))) not between 1 and 200 then raise exception 'FILE_INVALID'; end if;
  -- The file must really be in the private bucket.
  if to_regclass('storage.objects') is not null then
    execute 'select exists (select 1 from storage.objects o where o.bucket_id = $1 and o.name = $2)' into v_found using 'leave-attachments', p_path;
    if not v_found then raise exception 'FILE_MISSING'; end if;
  end if;
  insert into public.private_attachments (bucket, object_path, entity_type, entity_id, file_name, mime_type, size_bytes, uploaded_by)
  values ('leave-attachments', p_path, 'leave_requests', p_request, btrim(p_file_name), p_mime, p_size, v_me)
  returning id into v_id;
  update public.leave_requests set attachment_id = v_id, updated_by = v_me where id = p_request;
  perform app.log_activity('leave.document_attach', 'leave_requests', p_request, jsonb_build_object('attachment_id', v_id, 'size', p_size));
  return v_id;
end;
$$;

-- Where a request's document is, for the signed link (≤ 5 minutes, made by the server after this check). Logged.
create or replace function public.leave_document(p_request uuid)
returns table (object_path text, file_name text, mime_type text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_r public.leave_requests;
begin
  select * into v_r from public.leave_requests where id = p_request;
  if not found or not app.leave_visible(v_r.user_id) then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if v_r.attachment_id is null then raise exception 'NOT_FOUND'; end if;
  perform app.log_activity('leave.document_open', 'leave_requests', p_request, jsonb_build_object('attachment_id', v_r.attachment_id));
  return query select a.object_path, a.file_name, a.mime_type from public.private_attachments a where a.id = v_r.attachment_id;
end;
$$;

-- The private bucket and its policies (Supabase Storage). Skipped where Storage is not installed.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public) values ('leave-attachments', 'leave-attachments', false)
    on conflict (id) do update set public = false;
    if exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'buckets' and column_name = 'file_size_limit')
       and exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'buckets' and column_name = 'allowed_mime_types') then
      execute $q$update storage.buckets set file_size_limit = 5242880, allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png']
                 where id = 'leave-attachments'$q$;
    end if;
  end if;
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists leave_attachments_read on storage.objects';
    execute $q$create policy leave_attachments_read on storage.objects for select to authenticated
                 using (bucket_id = 'leave-attachments' and app.leave_object_readable(name))$q$;
    execute 'drop policy if exists leave_attachments_upload on storage.objects';
    execute $q$create policy leave_attachments_upload on storage.objects for insert to authenticated
                 with check (bucket_id = 'leave-attachments' and app.leave_object_uploadable(name))$q$;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Leave report (BRD §9.2: Super Admin) — requests whose dates fall in the period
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
  select r, app.has_permission('reports.export')
  from unnest(array['sales', 'classification', 'agents', 'free_month', 'refunds', 'follow_up', 'stock', 'audit', 'leave', 'export_log']) r
  where app.report_allowed(r)
$$;

alter table public.export_log drop constraint export_log_report_check;
alter table public.export_log add constraint export_log_report_check check (report in (
  'sales', 'classification', 'agents', 'audit', 'refunds', 'stock', 'follow_up', 'free_month', 'export_log', 'payroll', 'payslip', 'leave'));

create or replace function public.report_leave(p jsonb)
returns table (
  request_id uuid, full_name text, department text, leave_type text, start_date date, end_date date, working_days int, status text,
  reason text, requested_at timestamptz, decider text, decided_at timestamptz, decision_note text, override_reason text,
  over_entitlement boolean, has_document boolean, cancelled_at timestamptz, cancel_reason text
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
           x.cancel_reason
    from public.leave_requests x
    join public.user_profiles u on u.id = x.user_id
    left join public.user_profiles d on d.id = x.decided_by
    where x.start_date <= r.to_date and x.end_date >= r.from_date
      and (nullif(p ->> 'status', '') is null or x.status = p ->> 'status')
    order by x.start_date, u.full_name;
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS, grants, change history
-- ---------------------------------------------------------------------------
alter table public.leave_entitlements enable row level security;
alter table public.leave_requests enable row level security;
alter table public.private_attachments enable row level security;
revoke all on public.leave_entitlements, public.leave_requests, public.private_attachments from anon, authenticated;
grant select on public.leave_entitlements, public.leave_requests, public.private_attachments to authenticated;

create policy leave_entitlements_read on public.leave_entitlements for select to authenticated using (app.leave_visible(user_id));
create policy leave_requests_read on public.leave_requests for select to authenticated using (app.leave_visible(user_id));
create policy private_attachments_read on public.private_attachments for select to authenticated
  using (entity_type = 'leave_requests'
         and exists (select 1 from public.leave_requests r where r.id = entity_id and app.leave_visible(r.user_id)));

select app.enable_change_log('public.leave_entitlements');
select app.enable_change_log('public.leave_requests');
select app.enable_change_log('public.private_attachments');

revoke execute on function app.leave_request_guard(), app.leave_days(date, date), app.leave_annual_taken(uuid, int, uuid),
  app.leave_visible(uuid), app.leave_object_request(text), app.leave_object_uploadable(text), app.leave_object_readable(text) from public;
grant execute on function app.leave_visible(uuid), app.leave_object_request(text), app.leave_object_uploadable(text),
  app.leave_object_readable(text) to authenticated;

revoke execute on function public.leave_days_preview(date, date), public.leave_balance(uuid, int), public.request_leave(jsonb),
  public.decide_leave(uuid, boolean, text), public.cancel_leave(uuid, text), public.set_leave_entitlement(uuid, int, int, text),
  public.leave_people(int), public.attach_leave_document(uuid, text, text, text, int), public.leave_document(uuid), public.report_leave(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.leave_days_preview(date, date), public.leave_balance(uuid, int), public.request_leave(jsonb),
  public.decide_leave(uuid, boolean, text), public.cancel_leave(uuid, text), public.set_leave_entitlement(uuid, int, int, text),
  public.leave_people(int), public.attach_leave_document(uuid, text, text, text, int), public.leave_document(uuid), public.report_leave(jsonb)
  to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261210090000', 'leave');

commit;

select 'Applied 20261210090000_leave successfully' as result;
