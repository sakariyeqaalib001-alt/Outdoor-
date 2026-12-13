-- =====================================================================================
-- Sogasho Outdoor — database change 20261225090000_leads
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261225090000_leads.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261225090000') then
    raise exception 'Already applied: 20261225090000_leads. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261224090000') then
    raise exception 'Apply 20261224090000_voucher_reports first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- Lead Management L1 — registering leads (owner "Agree, build L1", 13 Dec 2026; D-59, T-59).
--  * A Sales Agent or Team Leader registers a potential customer met in the field: name (+ optional business name for
--    a Business), 063/065 phone, Individual / Business, the service (a product, or Other with a description), branch
--    (chosen per lead — agents have no home branch, D-31), district + area of the agent's own city, status Hot /
--    Potential / Cold, the next follow-up date and notes. Number LD-000123; agent and time are set by the server.
--  * Follow-up date: Hot within lead_hot_days (3), Potential within lead_potential_days (14) — required; Cold optional
--    ("re-engage on"). Settings → Leads (Super Admin) also holds lead_stale_days (60) and lead_conversion_days (90),
--    used from L2, and the Lost reasons list.
--  * One OPEN lead per phone in the whole system: another agent's attempt is blocked without showing whose it is and
--    recorded as audit event LEAD_DUPLICATE (event only); a phone that belongs to a customer is allowed and marked
--    "Existing customer". Super Admins do not register leads (as sales, D-38).
--  * Scope: agent own · Team Leader team (incl. own) · Super Admin all. Every change is in append-only lead_events.
--  Leads never change sales, payroll, targets or rankings. Outcome stays 'open' in L1 (Lost / Converted come in L2).

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------
insert into public.permissions (key, module, description, sort_order) values
  ('leads.create', 'leads', 'Register leads', 180),
  ('leads.read',   'leads', 'View leads', 181),
  ('leads.update', 'leads', 'Update leads: details, status and the next follow-up date', 182)
on conflict (key) do nothing;

insert into public.role_permissions (role_key, permission_key, scope) values
  ('super_admin', 'leads.create', 'all'),   -- every permission (matrix rule); Super Admins do not register leads
  ('super_admin', 'leads.read',   'all'),
  ('super_admin', 'leads.update', 'all'),
  ('agent',       'leads.create', 'own'),
  ('agent',       'leads.read',   'own'),
  ('agent',       'leads.update', 'own'),
  ('team_leader', 'leads.create', 'own'),
  ('team_leader', 'leads.read',   'team'),
  ('team_leader', 'leads.update', 'team')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Settings (Settings → Leads)
-- ---------------------------------------------------------------------------
insert into public.app_settings (key, value, description) values
  ('lead_hot_days',        '3',  'A Hot lead needs a follow-up within this many days (D-59)'),
  ('lead_potential_days',  '14', 'A Potential lead needs a follow-up within this many days (D-59)'),
  ('lead_stale_days',      '60', 'An open lead with no activity for this many days is flagged "No activity" (D-59)'),
  ('lead_conversion_days', '90', 'A sale approved within this many days of the lead converts it (D-59)')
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
    when 'lead_hot_days' then app.is_whole_number(p_value, 1, 30)
    when 'lead_potential_days' then app.is_whole_number(p_value, 1, 90)
    when 'lead_stale_days' then app.is_whole_number(p_value, 7, 365)
    when 'lead_conversion_days' then app.is_whole_number(p_value, 1, 365)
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
  -- A Hot lead is followed up sooner than a Potential one.
  if p_key = 'lead_hot_days'
     and (p_value::text)::int > (select (value::text)::int from public.app_settings where key = 'lead_potential_days') then
    raise exception 'LEAD_DAYS_ORDER';
  end if;
  if p_key = 'lead_potential_days'
     and (select (value::text)::int from public.app_settings where key = 'lead_hot_days') > (p_value::text)::int then
    raise exception 'LEAD_DAYS_ORDER';
  end if;

  update public.app_settings set value = p_value where key = p_key;
  perform app.log_activity('settings.update', 'app_settings', null,
    jsonb_build_object('key', p_key, 'before', v_old, 'after', p_value));
end;
$$;

create or replace function app.lead_setting(p_key text, p_default int)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select (value #>> '{}')::int from public.app_settings where key = p_key), p_default)
$$;
revoke all on function app.lead_setting(text, int) from public, anon;

-- ---------------------------------------------------------------------------
-- Lost reasons (used from L2; edited in Settings → Leads)
-- ---------------------------------------------------------------------------
create table public.lead_lost_reasons (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique check (length(btrim(name)) between 2 and 80),
  is_active  boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
comment on table public.lead_lost_reasons is 'Why a lead was Lost (D-59). Edited by Super Admin in Settings → Leads; used from L2. Never deleted.';
create trigger lead_lost_reasons_touch before update on public.lead_lost_reasons for each row execute function app.touch_updated();
create trigger lead_lost_reasons_no_delete before delete on public.lead_lost_reasons for each row execute function app.prevent_change();
insert into public.lead_lost_reasons (name, sort_order) values
  ('Too expensive', 10), ('No coverage in the area', 20), ('Chose another provider', 30),
  ('Not reachable', 40), ('Not interested', 50), ('Other', 60);

alter table public.lead_lost_reasons enable row level security;
revoke all on public.lead_lost_reasons from public, anon, authenticated;
grant select on public.lead_lost_reasons to authenticated;
create policy lead_lost_reasons_read on public.lead_lost_reasons for select to authenticated
  using (app.is_active_user() and (app.has_permission('leads.read') or app.has_permission('settings.manage')));
select app.enable_change_log('public.lead_lost_reasons');

create or replace function public.lead_lost_reason_save(p_id uuid, p_name text, p_active boolean)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not app.is_active_user() or not app.has_permission('settings.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if length(btrim(coalesce(p_name, ''))) not between 2 and 80 then raise exception 'LEAD_REASON_NAME'; end if;
  begin
    if p_id is null then
      insert into public.lead_lost_reasons (name, is_active, sort_order, created_by)
      values (btrim(p_name), coalesce(p_active, true),
              coalesce((select max(sort_order) from public.lead_lost_reasons), 0) + 10, auth.uid())
      returning id into v_id;
    else
      update public.lead_lost_reasons set name = btrim(p_name), is_active = coalesce(p_active, true), updated_by = auth.uid()
       where id = p_id returning id into v_id;
      if v_id is null then raise exception 'LEAD_REASON_NAME'; end if;
    end if;
  exception when unique_violation then
    raise exception 'LEAD_REASON_TAKEN';
  end;
  perform app.log_activity('lead.lost_reason_save', 'lead_lost_reasons', v_id, jsonb_build_object('name', btrim(p_name), 'active', p_active));
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Leads and their history
-- ---------------------------------------------------------------------------
insert into public.audit_rules (code, name, description, severity, enabled, can_disable, opens_case, threshold, sort_order) values
  ('LEAD_DUPLICATE', 'Duplicate lead', 'A lead was attempted with a phone number that already has an open lead of another agent. It was blocked.',
   'low', true, true, false, '{}', 110)
on conflict (code) do nothing;

create table public.leads (
  id                   uuid primary key default gen_random_uuid(),
  lead_no              bigint generated always as identity unique,
  client_request_id    uuid not null,
  customer_kind        text not null check (customer_kind in ('individual', 'business')),
  full_name            text not null check (length(btrim(full_name)) between 2 and 120),
  business_name        text check (business_name is null or length(btrim(business_name)) between 2 and 120),
  phone                text not null check (phone ~ '^\+252[1-9][0-9]{6,8}$'),
  product_id           uuid references public.products (id),
  service_other        text check (service_other is null or length(btrim(service_other)) between 2 and 80),
  city_id              uuid not null references public.cities (id),
  branch_id            uuid not null references public.branches (id),
  district_id          uuid not null references public.districts (id),
  area                 text not null check (length(btrim(area)) between 2 and 100),
  status               text not null check (status in ('hot', 'potential', 'cold')),
  outcome              text not null default 'open' check (outcome in ('open', 'converted', 'lost')),
  next_follow_up       date,
  notes                text check (notes is null or length(notes) <= 1000),
  existing_customer_id uuid references public.customers (id),
  agent_id             uuid not null references public.user_profiles (id),
  created_by           uuid not null references public.user_profiles (id),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  updated_by           uuid,
  last_activity_at     timestamptz not null default now(),
  constraint leads_service check ((product_id is null) = (service_other is not null)),
  constraint leads_business check (customer_kind = 'business' or business_name is null),
  constraint leads_follow_up check (outcome <> 'open' or status = 'cold' or next_follow_up is not null),
  unique (created_by, client_request_id)
);
comment on table public.leads is
  'Potential customers met in the field (Lead Management, D-59). Status (Hot / Potential / Cold) and outcome (Open / Converted / Lost) are separate. Never deleted.';
-- One open lead per phone in the whole system (D-59 #3).
create unique index leads_one_open_per_phone on public.leads (phone) where outcome = 'open';
create index leads_agent_idx on public.leads (agent_id, created_at desc);
create index leads_follow_up_idx on public.leads (next_follow_up) where outcome = 'open';
create trigger leads_touch before update on public.leads for each row execute function app.touch_updated();
create trigger leads_no_delete before delete on public.leads for each row execute function app.prevent_change();
create trigger leads_no_truncate before truncate on public.leads for each statement execute function app.prevent_change();

alter table public.leads enable row level security;
revoke all on public.leads from public, anon, authenticated;
grant select on public.leads to authenticated;
create policy leads_read on public.leads for select to authenticated
  using (app.is_active_user() and app.in_scope('leads.read', agent_id));
select app.enable_change_log('public.leads');

create table public.lead_events (
  id          uuid primary key default gen_random_uuid(),
  lead_id     uuid not null references public.leads (id),
  action      text not null check (action in ('created', 'updated', 'status_changed')),
  details     jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  actor_id    uuid not null,
  occurred_at timestamptz not null default now()
);
create index lead_events_lead_idx on public.lead_events (lead_id, occurred_at);
create trigger lead_events_append_only before update or delete on public.lead_events for each row execute function app.prevent_change();
create trigger lead_events_no_truncate before truncate on public.lead_events for each statement execute function app.prevent_change();
comment on table public.lead_events is 'The history of each lead: created, details updated, status changed (L1). Append-only.';

alter table public.lead_events enable row level security;
revoke all on public.lead_events from public, anon, authenticated;
grant select on public.lead_events to authenticated;
-- Visible to whoever may see the lead (the leads policy applies inside the sub-query).
create policy lead_events_read on public.lead_events for select to authenticated
  using (app.is_active_user() and exists (select 1 from public.leads l where l.id = lead_events.lead_id));
select app.enable_change_log('public.lead_events');

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
-- The live customer behind a phone, if any ("Existing customer").
create or replace function app.lead_existing_customer(p_phone text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select ci.customer_id from public.customer_identifiers ci
  where ci.kind = 'phone' and ci.value = p_phone and ci.released_at is null
  limit 1
$$;

-- Null when the follow-up date fits the status; otherwise the error code.
create or replace function app.lead_follow_up_error(p_status text, p_date date)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_status in ('hot', 'potential') and p_date is null then 'LEAD_FOLLOW_UP_REQUIRED'
    when p_date is null then null
    when p_date < (now() at time zone 'Africa/Mogadishu')::date then 'LEAD_FOLLOW_UP_RANGE'
    when p_status = 'hot' and p_date > (now() at time zone 'Africa/Mogadishu')::date + app.lead_setting('lead_hot_days', 3) then 'LEAD_FOLLOW_UP_RANGE'
    when p_status = 'potential' and p_date > (now() at time zone 'Africa/Mogadishu')::date + app.lead_setting('lead_potential_days', 14) then 'LEAD_FOLLOW_UP_RANGE'
    when p_date > (now() at time zone 'Africa/Mogadishu')::date + 730 then 'LEAD_FOLLOW_UP_RANGE'
    else null end
$$;

create or replace function app.lead_number(p_no bigint)
returns text
language sql
immutable
set search_path = ''
as $$
  select 'LD-' || lpad(p_no::text, 6, '0')
$$;

-- The checked fields of a lead form (create and update share them). City = p_city (the lead's / agent's city).
create or replace function app.lead_fields(p jsonb, p_city uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_kind text := p ->> 'customer_kind';
  v_name text := btrim(coalesce(p ->> 'full_name', ''));
  v_business text := nullif(btrim(coalesce(p ->> 'business_name', '')), '');
  v_service text := btrim(coalesce(p ->> 'service', ''));
  v_other text := nullif(btrim(coalesce(p ->> 'service_other', '')), '');
  v_area text := btrim(coalesce(p ->> 'area', ''));
  v_status text := p ->> 'status';
  v_notes text := nullif(btrim(coalesce(p ->> 'notes', '')), '');
  v_product uuid;
  v_branch uuid;
  v_district uuid;
  v_date date;
  v_err text;
begin
  if v_kind is null or v_kind not in ('individual', 'business') then raise exception 'LEAD_INVALID'; end if;
  if length(v_name) not between 2 and 120 then raise exception 'LEAD_NAME'; end if;
  if v_kind = 'individual' then v_business := null; end if;
  if v_business is not null and length(v_business) not between 2 and 120 then raise exception 'LEAD_NAME'; end if;
  if v_status is null or v_status not in ('hot', 'potential', 'cold') then raise exception 'LEAD_INVALID'; end if;
  if length(v_area) not between 2 and 100 then raise exception 'LEAD_AREA'; end if;
  if v_notes is not null and length(v_notes) > 1000 then raise exception 'LEAD_INVALID'; end if;
  begin
    v_branch := (p ->> 'branch_id')::uuid;
    v_district := (p ->> 'district_id')::uuid;
    v_date := nullif(p ->> 'next_follow_up', '')::date;
    if v_service <> 'other' then v_product := v_service::uuid; end if;
  exception when others then
    raise exception 'LEAD_INVALID';
  end;
  if v_service = 'other' then
    if v_other is null or length(v_other) not between 2 and 80 then raise exception 'LEAD_SERVICE'; end if;
  else
    v_other := null;
    if v_product is null or not exists (select 1 from public.products where id = v_product and is_active) then raise exception 'LEAD_SERVICE'; end if;
  end if;
  if v_branch is null or not exists (select 1 from public.branches where id = v_branch and is_active) then raise exception 'LEAD_BRANCH'; end if;
  if v_district is null or not exists (select 1 from public.districts where id = v_district and is_active and city_id = p_city) then
    raise exception 'LEAD_DISTRICT';
  end if;
  v_err := app.lead_follow_up_error(v_status, v_date);
  if v_err is not null then raise exception '%', v_err; end if;

  return jsonb_build_object(
    'customer_kind', v_kind, 'full_name', v_name, 'business_name', v_business, 'phone', app.customer_phone(p ->> 'phone'),
    'product_id', v_product, 'service_other', v_other, 'branch_id', v_branch, 'district_id', v_district, 'area', v_area,
    'status', v_status, 'next_follow_up', v_date, 'notes', v_notes);
end;
$$;

-- Another agent's open lead with this phone: record the blocked attempt (event only) and say so — without details.
create or replace function app.lead_duplicate(p_phone text, p_except uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_other public.leads;
begin
  perform pg_advisory_xact_lock(hashtext('lead_phone:' || p_phone));
  select * into v_other from public.leads where phone = p_phone and outcome = 'open' and id is distinct from p_except;
  if not found then return null; end if;
  if v_other.agent_id = auth.uid() then
    return jsonb_build_object('status', 'own_duplicate', 'lead_id', v_other.id, 'lead_no', app.lead_number(v_other.lead_no));
  end if;
  perform app.record_audit_event('LEAD_DUPLICATE', 'low',
    jsonb_build_object('phone', p_phone),
    'leads', v_other.id,
    jsonb_build_object('agent_id', auth.uid(), 'lead_no', app.lead_number(v_other.lead_no), 'lead_agent_id', v_other.agent_id));
  return jsonb_build_object('status', 'duplicate');
end;
$$;

revoke all on function app.lead_existing_customer(text), app.lead_follow_up_error(text, date), app.lead_number(bigint),
  app.lead_fields(jsonb, uuid), app.lead_duplicate(text, uuid) from public, anon;

-- ---------------------------------------------------------------------------
-- Register a lead
-- ---------------------------------------------------------------------------
-- Returns {status: ok | duplicate | own_duplicate, lead_id, lead_no, existing_customer}. The same form sent again
-- (client_request_id) returns the first lead.
create or replace function public.lead_create(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_request uuid;
  v_city uuid;
  v_f jsonb;
  v_dup jsonb;
  v_lead public.leads;
begin
  if not app.is_active_user() or not app.has_permission('leads.create') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if app.is_super_admin(v_me) then raise exception 'LEAD_SUPER_ADMIN'; end if;
  begin
    v_request := (p ->> 'client_request_id')::uuid;
  exception when others then
    raise exception 'LEAD_INVALID';
  end;
  if v_request is null then raise exception 'LEAD_INVALID'; end if;
  select * into v_lead from public.leads where created_by = v_me and client_request_id = v_request;
  if found then
    return jsonb_build_object('status', 'ok', 'lead_id', v_lead.id, 'lead_no', app.lead_number(v_lead.lead_no),
                              'existing_customer', v_lead.existing_customer_id is not null, 'repeat', true);
  end if;

  select city_id into v_city from public.user_profiles where id = v_me;
  if v_city is null then raise exception 'LEAD_NO_CITY'; end if;
  v_f := app.lead_fields(p, v_city);

  v_dup := app.lead_duplicate(v_f ->> 'phone', null);
  if v_dup is not null then return v_dup; end if;

  insert into public.leads (client_request_id, customer_kind, full_name, business_name, phone, product_id, service_other, city_id,
                            branch_id, district_id, area, status, next_follow_up, notes, existing_customer_id, agent_id, created_by)
  values (v_request, v_f ->> 'customer_kind', v_f ->> 'full_name', v_f ->> 'business_name', v_f ->> 'phone',
          (v_f ->> 'product_id')::uuid, v_f ->> 'service_other', v_city, (v_f ->> 'branch_id')::uuid, (v_f ->> 'district_id')::uuid,
          v_f ->> 'area', v_f ->> 'status', (v_f ->> 'next_follow_up')::date, v_f ->> 'notes',
          app.lead_existing_customer(v_f ->> 'phone'), v_me, v_me)
  returning * into v_lead;
  insert into public.lead_events (lead_id, action, details, actor_id)
    values (v_lead.id, 'created', jsonb_build_object('status', v_lead.status, 'next_follow_up', v_lead.next_follow_up), v_me);
  perform app.log_activity('lead.create', 'leads', v_lead.id, jsonb_build_object('lead_no', app.lead_number(v_lead.lead_no), 'status', v_lead.status));
  return jsonb_build_object('status', 'ok', 'lead_id', v_lead.id, 'lead_no', app.lead_number(v_lead.lead_no),
                            'existing_customer', v_lead.existing_customer_id is not null);
end;
$$;

-- ---------------------------------------------------------------------------
-- Update an open lead (details, status, next follow-up). The city never changes.
-- ---------------------------------------------------------------------------
create or replace function public.lead_update(p_lead uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_old public.leads;
  v_f jsonb;
  v_dup jsonb;
  v_changed text[] := '{}';
  v_k text;
begin
  if not app.is_active_user() or not app.has_permission('leads.update') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select * into v_old from public.leads where id = p_lead for update;
  if not found or not app.in_scope('leads.update', v_old.agent_id) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if v_old.outcome <> 'open' then raise exception 'LEAD_CLOSED'; end if;
  v_f := app.lead_fields(p, v_old.city_id);

  if v_f ->> 'phone' <> v_old.phone then
    v_dup := app.lead_duplicate(v_f ->> 'phone', v_old.id);
    if v_dup is not null then return v_dup; end if;
  end if;

  foreach v_k in array array['customer_kind', 'full_name', 'business_name', 'phone', 'product_id', 'service_other', 'branch_id',
                             'district_id', 'area', 'next_follow_up', 'notes'] loop
    if (v_f ->> v_k) is distinct from (to_jsonb(v_old) ->> v_k) then v_changed := v_changed || v_k; end if;
  end loop;
  if v_f ->> 'status' = v_old.status and cardinality(v_changed) = 0 then
    return jsonb_build_object('status', 'ok', 'lead_id', v_old.id, 'unchanged', true);
  end if;

  update public.leads set
    customer_kind = v_f ->> 'customer_kind', full_name = v_f ->> 'full_name', business_name = v_f ->> 'business_name',
    phone = v_f ->> 'phone', product_id = (v_f ->> 'product_id')::uuid, service_other = v_f ->> 'service_other',
    branch_id = (v_f ->> 'branch_id')::uuid, district_id = (v_f ->> 'district_id')::uuid, area = v_f ->> 'area',
    status = v_f ->> 'status', next_follow_up = (v_f ->> 'next_follow_up')::date, notes = v_f ->> 'notes',
    existing_customer_id = case when v_f ->> 'phone' <> v_old.phone then app.lead_existing_customer(v_f ->> 'phone') else existing_customer_id end,
    updated_by = v_me, last_activity_at = now()
  where id = v_old.id;

  if v_f ->> 'status' <> v_old.status then
    insert into public.lead_events (lead_id, action, details, actor_id)
      values (v_old.id, 'status_changed', jsonb_build_object('from', v_old.status, 'to', v_f ->> 'status'), v_me);
  end if;
  if cardinality(v_changed) > 0 then
    insert into public.lead_events (lead_id, action, details, actor_id)
      values (v_old.id, 'updated', jsonb_build_object('fields', to_jsonb(v_changed)), v_me);
  end if;
  perform app.log_activity('lead.update', 'leads', v_old.id,
    jsonb_build_object('fields', to_jsonb(v_changed), 'status_from', v_old.status, 'status_to', v_f ->> 'status'));
  return jsonb_build_object('status', 'ok', 'lead_id', v_old.id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Reading: the list with its counts, and one lead with its history
-- ---------------------------------------------------------------------------
-- Filters (all optional): status, service ('other' or a product id), branch_id, agent_id, city_id, q (name, business
-- name, lead number or phone digits). The counts use every filter except status. At most 500 rows, newest first.
create or replace function public.leads_overview(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
  v_status text := nullif(p ->> 'status', '');
  v_service text := nullif(p ->> 'service', '');
  v_branch uuid;
  v_agent uuid;
  v_city uuid;
  v_q text := lower(btrim(coalesce(p ->> 'q', '')));
  v_digits text;
  v_out jsonb;
begin
  if not app.is_active_user() or not app.has_permission('leads.read') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  begin
    v_branch := nullif(p ->> 'branch_id', '')::uuid;
    v_agent := nullif(p ->> 'agent_id', '')::uuid;
    v_city := nullif(p ->> 'city_id', '')::uuid;
    if v_service is not null and v_service <> 'other' then perform v_service::uuid; end if;
  exception when others then
    raise exception 'LEAD_INVALID';
  end;
  v_digits := regexp_replace(v_q, '\D', '', 'g');

  with base as (
    select l.* from public.leads l
    where app.in_scope('leads.read', l.agent_id)
      and (v_service is null or (v_service = 'other' and l.product_id is null) or l.product_id::text = v_service)
      and (v_branch is null or l.branch_id = v_branch)
      and (v_agent is null or l.agent_id = v_agent)
      and (v_city is null or l.city_id = v_city)
      and (v_q = '' or lower(l.full_name) like '%' || v_q || '%' or lower(coalesce(l.business_name, '')) like '%' || v_q || '%'
           or lower(app.lead_number(l.lead_no)) = v_q
           or (length(v_digits) >= 4 and l.phone like '%' || v_digits || '%')
           or (length(v_digits) >= 4 and v_digits like '0%' and l.phone like '%' || substr(v_digits, 2) || '%'))
  ),
  shown as (
    select b.* from base b where v_status is null or b.status = v_status
    order by b.created_at desc limit 500
  )
  select jsonb_build_object(
    'counts', jsonb_build_object(
      'total', (select count(*) from base),
      'hot', (select count(*) from base where status = 'hot'),
      'potential', (select count(*) from base where status = 'potential'),
      'cold', (select count(*) from base where status = 'cold'),
      'due_today', (select count(*) from base where outcome = 'open' and next_follow_up = v_today),
      'overdue', (select count(*) from base where outcome = 'open' and next_follow_up < v_today)),
    'shown_total', (select count(*) from base where v_status is null or status = v_status),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'lead_no', app.lead_number(s.lead_no), 'full_name', s.full_name, 'business_name', s.business_name,
        'customer_kind', s.customer_kind, 'phone', s.phone, 'service', coalesce(pr.code, s.service_other), 'is_other', s.product_id is null,
        'status', s.status, 'outcome', s.outcome, 'next_follow_up', s.next_follow_up, 'branch', b.name, 'city', c.name,
        'agent', u.full_name, 'existing_customer', s.existing_customer_id is not null, 'created_at', s.created_at)
        order by s.created_at desc)
      from shown s
      left join public.products pr on pr.id = s.product_id
      join public.branches b on b.id = s.branch_id
      join public.cities c on c.id = s.city_id
      join public.user_profiles u on u.id = s.agent_id), '[]'::jsonb))
  into v_out;
  return v_out;
end;
$$;

-- One lead, its history and whether the caller may edit it.
create or replace function public.lead_get(p_lead uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_l public.leads;
begin
  if not app.is_active_user() or not app.has_permission('leads.read') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select * into v_l from public.leads where id = p_lead;
  if not found or not app.in_scope('leads.read', v_l.agent_id) then return null; end if;
  return (
    select jsonb_build_object(
      'id', v_l.id, 'lead_no', app.lead_number(v_l.lead_no), 'customer_kind', v_l.customer_kind, 'full_name', v_l.full_name,
      'business_name', v_l.business_name, 'phone', v_l.phone, 'product_id', v_l.product_id, 'service', coalesce(pr.code, v_l.service_other),
      'service_other', v_l.service_other, 'city_id', v_l.city_id, 'city', c.name, 'branch_id', v_l.branch_id, 'branch', b.name,
      'district_id', v_l.district_id, 'district', d.name, 'area', v_l.area, 'status', v_l.status, 'outcome', v_l.outcome,
      'next_follow_up', v_l.next_follow_up, 'notes', v_l.notes, 'existing_customer', v_l.existing_customer_id is not null,
      'agent_id', v_l.agent_id, 'agent', u.full_name, 'created_at', v_l.created_at, 'last_activity_at', v_l.last_activity_at,
      'can_edit', v_l.outcome = 'open' and app.has_permission('leads.update') and app.in_scope('leads.update', v_l.agent_id),
      'events', coalesce((
        select jsonb_agg(jsonb_build_object('action', e.action, 'details', e.details, 'actor', a.full_name, 'occurred_at', e.occurred_at)
                         order by e.occurred_at desc, e.id)
        from public.lead_events e left join public.user_profiles a on a.id = e.actor_id
        where e.lead_id = v_l.id), '[]'::jsonb))
    from public.cities c, public.branches b, public.districts d, public.user_profiles u
    left join public.products pr on pr.id = v_l.product_id
    where c.id = v_l.city_id and b.id = v_l.branch_id and d.id = v_l.district_id and u.id = v_l.agent_id);
end;
$$;

-- People whose leads the caller may see (the Agent filter): Team Leader their team, Super Admin everyone with leads.
create or replace function public.lead_people()
returns table (id uuid, full_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct u.id, u.full_name from public.leads l join public.user_profiles u on u.id = l.agent_id
  where app.is_active_user() and app.has_permission('leads.read') and app.in_scope('leads.read', l.agent_id)
  order by u.full_name
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke execute on function public.lead_create(jsonb), public.lead_update(uuid, jsonb), public.leads_overview(jsonb), public.lead_get(uuid),
  public.lead_people(), public.lead_lost_reason_save(uuid, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.lead_create(jsonb), public.lead_update(uuid, jsonb), public.leads_overview(jsonb), public.lead_get(uuid),
  public.lead_people(), public.lead_lost_reason_save(uuid, text, boolean) to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261225090000', 'leads');

commit;

select 'Applied 20261225090000_leads successfully' as result;
