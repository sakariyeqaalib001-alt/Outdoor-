-- =====================================================================================
-- Sogasho Outdoor — ALL database changes in order (50), for a NEW empty Supabase project
-- Up to 20261231100000_whatsapp_audience_field_case.
-- HOW TO APPLY: new project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: one transaction (everything or nothing); refuses if the project already has any change.
-- For an existing project use the single files in supabase/sql-editor instead.
-- Generated from supabase/migrations — do not edit; run "npm run db:sql-editor".
-- =====================================================================================
begin;

create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (
  version text not null primary key,
  statements text[],
  name text
);
alter table supabase_migrations.schema_migrations enable row level security;

do $sogasho_guard$
begin
  if exists (select 1 from supabase_migrations.schema_migrations) then
    raise exception 'This project already has database changes. Use the single files in supabase/sql-editor. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ================================ 20261019120000_foundation ================================
-- Phase 2 — Database foundation (SDD §8.1, §7.3, §8.3, §20)
-- Conventions, the private `app` schema with RLS helper functions, `app_settings`,
-- and the two insert-only logs (`activity_log`, `audit_events`).
-- No business tables here: users arrive in Phase 3/4, master data in Phase 5, stock in 6, sales in 7.

-- ---------------------------------------------------------------------------
-- Private helper schema (not exposed through the Data API; config.toml exposes only `public`)
-- ---------------------------------------------------------------------------
create schema if not exists app;
comment on schema app is 'Private helpers for RLS policies and business rules. Never exposed through the API.';

revoke all on schema app from public;
grant usage on schema app to authenticated, service_role;

-- Functions are executable by PUBLIC by default; remove that for everything this project creates.
alter default privileges in schema app revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from public;

-- ---------------------------------------------------------------------------
-- Business time (D-24, D-30): East Africa Time, UTC+3, no daylight saving.
-- Declared IMMUTABLE so later phases can use it in generated columns (e.g. sales.sale_month);
-- safe because EAT has a fixed offset.
-- ---------------------------------------------------------------------------
create or replace function app.business_month(ts timestamptz)
returns date
language sql
immutable
parallel safe
set search_path = ''
as $$
  select date_trunc('month', ts at time zone 'Africa/Mogadishu')::date
$$;
comment on function app.business_month(timestamptz) is
  'First day of the business month (EAT, UTC+3) containing ts. Sale month is always derived from server time (D-30).';

-- ---------------------------------------------------------------------------
-- Session helpers for RLS
-- ---------------------------------------------------------------------------
create or replace function app.current_user_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select auth.uid()
$$;
comment on function app.current_user_id() is 'Authenticated user id from the JWT (null for anonymous requests).';

-- Phase 2 stub: any authenticated session counts as active.
-- Phase 3/4 replaces the body to also require user_profiles.is_active (SDD §6.3).
create or replace function app.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
$$;
comment on function app.is_active_user() is
  'True when the caller is signed in and active. STUB until Phase 4: checks only that a user is signed in.';

-- Phase 2 stub: deny every permission until the permission model exists (Phase 4, SDD §7).
create or replace function app.has_permission(permission_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select false
$$;
comment on function app.has_permission(text) is
  'True when the caller holds the permission key. STUB until Phase 4: always false (deny by default).';

-- Phase 2 stub: deny every data scope until users, teams and cities exist (Phase 4, SDD §7.3).
create or replace function app.in_scope(owner_id uuid, team_id uuid default null, city_id uuid default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select false
$$;
comment on function app.in_scope(uuid, uuid, uuid) is
  'True when the record (owner/team/city) is inside the caller''s data scope. STUB until Phase 4: always false.';

grant execute on function app.business_month(timestamptz) to authenticated, service_role;
grant execute on function app.current_user_id() to authenticated, service_role;
grant execute on function app.is_active_user() to authenticated, service_role;
grant execute on function app.has_permission(text) to authenticated, service_role;
grant execute on function app.in_scope(uuid, uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Shared trigger: keep updated_at / updated_by current on mutable tables
-- ---------------------------------------------------------------------------
create or replace function app.touch_updated()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Shared trigger: append-only tables (SDD §8.1, §8.4). Blocks UPDATE, DELETE and TRUNCATE
-- for every role, including the table owner and service_role.
-- ---------------------------------------------------------------------------
create or replace function app.prevent_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '% is append-only: % is not allowed', tg_table_name, tg_op
    using errcode = 'insufficient_privilege';
end;
$$;

-- ---------------------------------------------------------------------------
-- app_settings — configurable business values (values are added in Phase 5)
-- ---------------------------------------------------------------------------
create table public.app_settings (
  key         text primary key check (key ~ '^[a-z][a-z0-9_]{1,62}$'),
  value       jsonb not null,
  description text not null default '',
  created_at  timestamptz not null default now(),
  created_by  uuid,
  updated_at  timestamptz not null default now(),
  updated_by  uuid
);
comment on table public.app_settings is
  'Business settings edited by Super Admin (payroll cutoff, incentive, base salary, bands, free-month amount…). Values arrive in Phase 5.';

create trigger app_settings_touch
  before update on public.app_settings
  for each row execute function app.touch_updated();

alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;
grant select on public.app_settings to authenticated;

create policy app_settings_read on public.app_settings
  for select to authenticated
  using (app.is_active_user());
-- No insert/update/delete policies yet: settings management arrives in Phase 5 (settings.manage).

-- ---------------------------------------------------------------------------
-- activity_log — who did what and when, for sensitive actions (SDD §20). Insert-only.
-- ---------------------------------------------------------------------------
create table public.activity_log (
  id          uuid primary key default gen_random_uuid(),
  occurred_at timestamptz not null default now(),
  actor_id    uuid,
  action      text not null check (action ~ '^[a-z][a-z0-9_.]{2,79}$'),
  entity_type text check (entity_type is null or entity_type ~ '^[a-z][a-z0-9_]{1,62}$'),
  entity_id   uuid,
  details     jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object')
);
comment on table public.activity_log is
  'Append-only history of sensitive actions. details holds a safe subset only — never passwords, OTPs, tokens or secrets.';

create index activity_log_occurred_at_idx on public.activity_log (occurred_at desc);
create index activity_log_entity_idx on public.activity_log (entity_type, entity_id);
create index activity_log_actor_idx on public.activity_log (actor_id, occurred_at desc);

create trigger activity_log_no_update_delete
  before update or delete on public.activity_log
  for each row execute function app.prevent_change();
create trigger activity_log_no_truncate
  before truncate on public.activity_log
  for each statement execute function app.prevent_change();

alter table public.activity_log enable row level security;
revoke all on public.activity_log from anon, authenticated, service_role;
grant select, insert on public.activity_log to service_role;
grant select on public.activity_log to authenticated;

create policy activity_log_read on public.activity_log
  for select to authenticated
  using (app.is_active_user() and app.has_permission('audit.read'));
-- No insert policy for authenticated: rows are written only through app.log_activity().

-- ---------------------------------------------------------------------------
-- audit_events — durable rule hits such as duplicate attempts (SDD §11.1). Insert-only.
-- Written through app.record_audit_event() so the event commits even when the business
-- operation that triggered it is rejected (the caller returns a result instead of raising).
-- Cases and links arrive in Phase 9 as separate tables; events are never edited.
-- ---------------------------------------------------------------------------
create table public.audit_events (
  id                  uuid primary key default gen_random_uuid(),
  occurred_at         timestamptz not null default now(),
  rule_code           text not null check (rule_code ~ '^[A-Z][A-Z0-9_]{2,62}$'),
  severity            text not null default 'medium' check (severity in ('info', 'low', 'medium', 'high')),
  actor_id            uuid,
  attempted_values    jsonb not null default '{}'::jsonb check (jsonb_typeof(attempted_values) = 'object'),
  matched_entity_type text check (matched_entity_type is null or matched_entity_type ~ '^[a-z][a-z0-9_]{1,62}$'),
  matched_entity_id   uuid,
  context             jsonb not null default '{}'::jsonb check (jsonb_typeof(context) = 'object')
);
comment on table public.audit_events is
  'Append-only rule hits (e.g. DUP_PHONE). A risk indicator, not proof of fraud (FR-AUD-06).';

create index audit_events_occurred_at_idx on public.audit_events (occurred_at desc);
create index audit_events_rule_idx on public.audit_events (rule_code, occurred_at desc);
create index audit_events_actor_idx on public.audit_events (actor_id, occurred_at desc);
create index audit_events_matched_idx on public.audit_events (matched_entity_type, matched_entity_id);

create trigger audit_events_no_update_delete
  before update or delete on public.audit_events
  for each row execute function app.prevent_change();
create trigger audit_events_no_truncate
  before truncate on public.audit_events
  for each statement execute function app.prevent_change();

alter table public.audit_events enable row level security;
revoke all on public.audit_events from anon, authenticated, service_role;
grant select, insert on public.audit_events to service_role;
grant select on public.audit_events to authenticated;

create policy audit_events_read on public.audit_events
  for select to authenticated
  using (app.is_active_user() and app.has_permission('audit.read'));
-- No insert policy for authenticated: rows are written only through app.record_audit_event().

-- ---------------------------------------------------------------------------
-- Writers (SECURITY DEFINER): the actor is always taken from the session, never from the caller.
-- ---------------------------------------------------------------------------
create or replace function app.log_activity(
  p_action      text,
  p_entity_type text default null,
  p_entity_id   uuid default null,
  p_details     jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not app.is_active_user() then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  insert into public.activity_log (actor_id, action, entity_type, entity_id, details)
  values (auth.uid(), p_action, p_entity_type, p_entity_id, coalesce(p_details, '{}'::jsonb))
  returning id into v_id;
  return v_id;
end;
$$;
comment on function app.log_activity(text, text, uuid, jsonb) is
  'Append an activity_log row for the current user. Never pass secrets in p_details.';

create or replace function app.record_audit_event(
  p_rule_code           text,
  p_severity            text default 'medium',
  p_attempted_values    jsonb default '{}'::jsonb,
  p_matched_entity_type text default null,
  p_matched_entity_id   uuid default null,
  p_context             jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not app.is_active_user() then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  insert into public.audit_events
    (rule_code, severity, actor_id, attempted_values, matched_entity_type, matched_entity_id, context)
  values
    (p_rule_code, coalesce(p_severity, 'medium'), auth.uid(), coalesce(p_attempted_values, '{}'::jsonb),
     p_matched_entity_type, p_matched_entity_id, coalesce(p_context, '{}'::jsonb))
  returning id into v_id;
  return v_id;
end;
$$;
comment on function app.record_audit_event(text, text, jsonb, text, uuid, jsonb) is
  'Append an audit_events row for the current user. Call it and RETURN (do not RAISE) so the event commits (SDD §11.1).';

revoke execute on function app.touch_updated() from public;
revoke execute on function app.prevent_change() from public;
revoke execute on function app.log_activity(text, text, uuid, jsonb) from public;
revoke execute on function app.record_audit_event(text, text, jsonb, text, uuid, jsonb) from public;
grant execute on function app.log_activity(text, text, uuid, jsonb) to authenticated, service_role;
grant execute on function app.record_audit_event(text, text, jsonb, text, uuid, jsonb) to authenticated, service_role;

insert into supabase_migrations.schema_migrations (version, name) values ('20261019120000', 'foundation');

-- ================================ 20261019130000_change_log ================================
-- Phase 2 — Automatic before/after change history for every table (T-13).
-- Like `audit_logs` in the Sogasho stock system, but applied to EVERY business table, not only
-- sensitive ones: each INSERT / UPDATE / DELETE stores who, when, which table and record, and the
-- old and new values. Nobody has to remember to log a change — the database does it.
--
-- Three logs, three purposes:
--   activity_log  — what a person did in the app (e.g. "approved retention"), written by the app
--   audit_events  — rule hits such as duplicate attempts (fraud signals), written by the app
--   change_log    — every data change with before/after values, written automatically by triggers

create table public.change_log (
  id              uuid primary key default gen_random_uuid(),
  occurred_at     timestamptz not null default now(),
  actor_id        uuid,
  actor_role      text not null,
  table_name      text not null,
  record_key      text,
  operation       text not null check (operation in ('INSERT', 'UPDATE', 'DELETE')),
  old_data        jsonb,
  new_data        jsonb,
  changed_columns text[] not null default '{}'
);
comment on table public.change_log is
  'Append-only before/after history of every change to business tables, written automatically by app.record_change().';

create index change_log_record_idx on public.change_log (table_name, record_key, occurred_at desc);
create index change_log_occurred_at_idx on public.change_log (occurred_at desc);
create index change_log_actor_idx on public.change_log (actor_id, occurred_at desc);

create trigger change_log_no_update_delete
  before update or delete on public.change_log
  for each row execute function app.prevent_change();
create trigger change_log_no_truncate
  before truncate on public.change_log
  for each statement execute function app.prevent_change();

alter table public.change_log enable row level security;
revoke all on public.change_log from anon, authenticated, service_role;
grant select on public.change_log to authenticated, service_role;

create policy change_log_read on public.change_log
  for select to authenticated
  using (app.is_active_user() and app.has_permission('audit.read'));
-- No insert policy or grant for any API role: rows are written only by the trigger below.

-- ---------------------------------------------------------------------------
-- Trigger function. Argument 0 = name of the key column (default 'id').
-- Columns listed after it are masked (stored as '***') — for any field that must never be copied.
-- ---------------------------------------------------------------------------
create or replace function app.record_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key_column text := coalesce(tg_argv[0], 'id');
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_changed text[] := '{}';
  v_claims jsonb := coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb;
  i int;
begin
  -- Mask sensitive columns (trigger arguments after the first).
  if tg_nargs > 1 then
    for i in 1 .. tg_nargs - 1 loop
      if v_old ? tg_argv[i] then v_old := jsonb_set(v_old, array[tg_argv[i]], '"***"'); end if;
      if v_new ? tg_argv[i] then v_new := jsonb_set(v_new, array[tg_argv[i]], '"***"'); end if;
    end loop;
  end if;

  if tg_op = 'UPDATE' then
    select coalesce(array_agg(n.key order by n.key), '{}')
      into v_changed
      from jsonb_each(v_new) n
     where n.value is distinct from v_old -> n.key;
    if cardinality(v_changed) = 0 then
      return null; -- nothing actually changed; nothing to record
    end if;
  elsif tg_op = 'INSERT' then
    select coalesce(array_agg(k order by k), '{}') into v_changed from jsonb_object_keys(v_new) k;
  end if;

  insert into public.change_log
    (actor_id, actor_role, table_name, record_key, operation, old_data, new_data, changed_columns)
  values (
    nullif(v_claims ->> 'sub', '')::uuid,
    coalesce(nullif(v_claims ->> 'role', ''), current_user::text),
    tg_table_name,
    coalesce(v_new, v_old) ->> v_key_column,
    tg_op,
    v_old,
    v_new,
    v_changed
  );
  return null;
end;
$$;
comment on function app.record_change() is
  'AFTER row trigger writing before/after values to change_log. Arg 0: key column (default id); further args: columns to mask.';
revoke execute on function app.record_change() from public;

-- ---------------------------------------------------------------------------
-- Helper every later migration calls for each new table:
--   select app.enable_change_log('public.sales');               -- key column "id"
--   select app.enable_change_log('public.app_settings', 'key');  -- other key column
-- tests/db fails if any public table (other than the three logs) is missing this trigger.
-- ---------------------------------------------------------------------------
create or replace function app.enable_change_log(p_table regclass, p_key_column text default 'id', variadic p_masked text[] default '{}')
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_args text := array_to_string(
    array(select quote_literal(a) from unnest(array[p_key_column] || p_masked) a), ', ');
begin
  execute format('drop trigger if exists zz_change_log on %s', p_table);
  execute format(
    'create trigger zz_change_log after insert or update or delete on %s for each row execute function app.record_change(%s)',
    p_table, v_args);
end;
$$;
comment on function app.enable_change_log(regclass, text, text[]) is
  'Attach the automatic before/after history trigger (zz_change_log) to a table.';
revoke execute on function app.enable_change_log(regclass, text, text[]) from public;

-- Existing business table from the foundation migration.
select app.enable_change_log('public.app_settings', 'key');

insert into supabase_migrations.schema_migrations (version, name) values ('20261019130000', 'change_log');

-- ================================ 20261020090000_auth ================================
-- Phase 3 — Authentication: user profiles, sign-in lockout, SMS one-time passwords (SDD §6, BRD §6.1)
--
-- Design (DECISIONS T-15..T-18):
--  * Supabase Auth stores passwords. Permanent users sign in with email; temporary agents with phone,
--    which the server maps to an internal address (T-16) — no phone provider needed in Supabase.
--  * OTP is generated and checked in this database (app OTP, T-15); the server only delivers it by SMS.
--    Codes are stored hashed, valid 5 minutes, single use, max 5 tries; max 3 sends per 15 minutes.
--  * A temporary agent's session counts only after OTP is verified for that session (JWT session_id).
--  * app.is_active_user() now requires: profile exists, active, password changed, and OTP done
--    (temporary agents, when OTP is enabled). Every RLS policy built on it inherits these rules.
--  * Lockout: 5 failed sign-ins within 15 minutes lock the identifier for 15 minutes (FR-AUTH-08).
--  * Security events go to activity_log (FR-AUTH-07); every table records before/after history (T-13).

-- ---------------------------------------------------------------------------
-- user_profiles — one row per Supabase Auth user
-- ---------------------------------------------------------------------------
create table public.user_profiles (
  id                   uuid primary key references auth.users (id),
  full_name            text not null check (length(btrim(full_name)) between 2 and 120),
  employment_type      text not null check (employment_type in ('temporary', 'permanent')),
  login_phone_e164     text unique check (login_phone_e164 is null or login_phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  email                text unique check (email is null or email = lower(email)),
  is_active            boolean not null default true,
  must_change_password boolean not null default true,
  password_changed_at  timestamptz,
  start_date           date not null default (now() at time zone 'Africa/Mogadishu')::date,
  end_date             date,
  created_at           timestamptz not null default now(),
  created_by           uuid,
  updated_at           timestamptz not null default now(),
  updated_by           uuid,
  constraint temporary_agents_sign_in_by_phone check (employment_type <> 'temporary' or login_phone_e164 is not null),
  constraint permanent_users_sign_in_by_email check (employment_type <> 'permanent' or email is not null),
  constraint end_after_start check (end_date is null or end_date >= start_date)
);
comment on table public.user_profiles is 'Application profile for each Supabase Auth user (SDD §8.3). Roles, teams and locations arrive in Phase 4.';

create trigger user_profiles_touch
  before update on public.user_profiles
  for each row execute function app.touch_updated();

alter table public.user_profiles enable row level security;
revoke all on public.user_profiles from anon, authenticated;
grant select on public.user_profiles to authenticated;

-- Everyone may read their own profile (needed to show "who am I" even before OTP / password change).
-- Phase 4 adds team / city / all scopes for managers.
create policy user_profiles_read_own on public.user_profiles
  for select to authenticated
  using (id = auth.uid());

select app.enable_change_log('public.user_profiles');

-- Create the profile automatically when an Auth user is created (by the create-user script now,
-- by the Users screen in Phase 4). Metadata: full_name, employment_type, phone_e164.
create or replace function app.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_type text := coalesce(nullif(v_meta ->> 'employment_type', ''), 'permanent');
begin
  insert into public.user_profiles (id, full_name, employment_type, login_phone_e164, email)
  values (
    new.id,
    coalesce(nullif(btrim(v_meta ->> 'full_name'), ''), split_part(coalesce(new.email, 'user'), '@', 1)),
    v_type,
    nullif(v_meta ->> 'phone_e164', ''),
    case when v_type = 'permanent' then lower(new.email) end
  );
  return new;
end;
$$;
revoke execute on function app.handle_new_auth_user() from public;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function app.handle_new_auth_user();

-- ---------------------------------------------------------------------------
-- Settings helper: OTP for temporary agents is on unless Super Admin turns it off (Phase 5 setting).
-- ---------------------------------------------------------------------------
create or replace function app.otp_required()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select (value)::text::boolean from public.app_settings where key = 'otp_enabled'), true)
$$;
revoke execute on function app.otp_required() from public;
grant execute on function app.otp_required() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- OTP challenges and verified sessions
-- ---------------------------------------------------------------------------
create table public.otp_challenges (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references public.user_profiles (id),
  session_id          uuid not null,
  code_hash           bytea not null,
  created_at          timestamptz not null default now(),
  expires_at          timestamptz not null,
  attempts            int not null default 0 check (attempts between 0 and 5),
  consumed_at         timestamptz,
  delivery_status     text not null default 'pending' check (delivery_status in ('pending', 'sent', 'failed')),
  provider_message_id text
);
comment on table public.otp_challenges is 'SMS one-time passwords for temporary agents. Codes are stored hashed only (FR-NOT-04).';
create index otp_challenges_user_idx on public.otp_challenges (user_id, created_at desc);

alter table public.otp_challenges enable row level security;
revoke all on public.otp_challenges from anon, authenticated, service_role;
-- No policies: only the SECURITY DEFINER functions below read or write this table.
select app.enable_change_log('public.otp_challenges', 'id', 'code_hash');

create table public.otp_verified_sessions (
  session_id  uuid primary key,
  user_id     uuid not null references public.user_profiles (id),
  verified_at timestamptz not null default now()
);
comment on table public.otp_verified_sessions is 'Sign-in sessions (JWT session_id) that completed SMS OTP.';
alter table public.otp_verified_sessions enable row level security;
revoke all on public.otp_verified_sessions from anon, authenticated, service_role;
select app.enable_change_log('public.otp_verified_sessions', 'session_id');

-- ---------------------------------------------------------------------------
-- Sign-in lockout (identifier stored as a hash, never in plain text)
-- ---------------------------------------------------------------------------
create table public.auth_lockouts (
  identifier_hash text primary key,
  failed_count    int not null default 0,
  window_started  timestamptz not null default now(),
  locked_until    timestamptz,
  updated_at      timestamptz not null default now()
);
comment on table public.auth_lockouts is 'Failed sign-in counters: 5 failures in 15 minutes lock the identifier for 15 minutes (FR-AUTH-08).';
alter table public.auth_lockouts enable row level security;
revoke all on public.auth_lockouts from anon, authenticated, service_role;
select app.enable_change_log('public.auth_lockouts', 'identifier_hash');

create or replace function app.identifier_hash(p_identifier text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(sha256(convert_to(lower(btrim(coalesce(p_identifier, ''))), 'UTF8')), 'hex')
$$;
revoke execute on function app.identifier_hash(text) from public;

-- Internal security-event writer (works for anonymous requests too, unlike app.log_activity).
create or replace function app.log_security_event(p_action text, p_actor uuid, p_details jsonb default '{}'::jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.activity_log (actor_id, action, entity_type, entity_id, details)
  values (p_actor, p_action, case when p_actor is null then null else 'user_profiles' end, p_actor, coalesce(p_details, '{}'::jsonb))
$$;
revoke execute on function app.log_security_event(text, uuid, jsonb) from public;

-- ---------------------------------------------------------------------------
-- app.is_active_user — replaces the Phase 2 stub (T-12): the single gate every RLS policy uses.
-- ---------------------------------------------------------------------------
create or replace function app.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.user_profiles p
    where p.id = auth.uid()
      and p.is_active
      and not p.must_change_password
      and (
        p.employment_type <> 'temporary'
        or not app.otp_required()
        or exists (
          select 1 from public.otp_verified_sessions s
          where s.user_id = p.id
            and s.session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid
        )
      )
  )
$$;
comment on function app.is_active_user() is
  'True when the caller is signed in, active, has changed the first-login password and (temporary agents) passed OTP for this session.';

-- ---------------------------------------------------------------------------
-- API functions (public schema = callable through Supabase; each checks its own caller)
-- ---------------------------------------------------------------------------

-- Is this identifier locked? Returns the unlock time, or null. Callable before sign-in.
create or replace function public.auth_lockout_until(p_identifier text)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select l.locked_until
  from public.auth_lockouts l
  where l.identifier_hash = app.identifier_hash(p_identifier)
    and l.locked_until > now()
$$;

-- Record a failed sign-in. Returns the unlock time when this failure triggers (or continues) a lock.
create or replace function public.auth_record_failure(p_identifier text)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash text := app.identifier_hash(p_identifier);
  v_row public.auth_lockouts;
begin
  insert into public.auth_lockouts as l (identifier_hash, failed_count, window_started)
  values (v_hash, 1, now())
  on conflict (identifier_hash) do update
    set failed_count   = case when l.window_started < now() - interval '15 minutes' then 1 else l.failed_count + 1 end,
        window_started = case when l.window_started < now() - interval '15 minutes' then now() else l.window_started end,
        updated_at     = now()
  returning * into v_row;

  if v_row.failed_count >= 5 and (v_row.locked_until is null or v_row.locked_until <= now()) then
    update public.auth_lockouts
       set locked_until = now() + interval '15 minutes', failed_count = 0, window_started = now()
     where identifier_hash = v_hash
     returning * into v_row;
    perform app.log_security_event('auth.locked', null, jsonb_build_object('identifier_hash', left(v_hash, 12)));
  end if;

  perform app.log_security_event('auth.sign_in_failed', null, jsonb_build_object('identifier_hash', left(v_hash, 12)));
  return case when v_row.locked_until > now() then v_row.locked_until end;
end;
$$;

-- Record a successful sign-in for the CALLER only: clears their counter and logs the event.
create or replace function public.auth_record_success()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.user_profiles;
begin
  select * into v_profile from public.user_profiles where id = auth.uid();
  if not found then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  delete from public.auth_lockouts
   where identifier_hash in (app.identifier_hash(v_profile.email), app.identifier_hash(v_profile.login_phone_e164));
  perform app.log_security_event('auth.sign_in', v_profile.id, jsonb_build_object('employment_type', v_profile.employment_type));
end;
$$;

-- Where must the signed-in caller go next? ok | inactive | change_password | otp_required | no_profile
create or replace function public.my_session_status()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select jsonb_build_object(
       'status', case
         when not p.is_active then 'inactive'
         when p.must_change_password then 'change_password'
         when p.employment_type = 'temporary' and app.otp_required() and not exists (
           select 1 from public.otp_verified_sessions s
           where s.user_id = p.id and s.session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid)
           then 'otp_required'
         else 'ok' end,
       'full_name', p.full_name,
       'employment_type', p.employment_type,
       'phone_hint', case when p.login_phone_e164 is not null then '••••' || right(p.login_phone_e164, 3) end)
     from public.user_profiles p where p.id = auth.uid()),
    jsonb_build_object('status', 'no_profile'))
$$;

-- First-login password change done (the password itself is changed in Supabase Auth by the caller).
create or replace function public.mark_password_changed()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.user_profiles
     set must_change_password = false, password_changed_at = now()
   where id = auth.uid() and is_active;
  if not found then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  perform app.log_security_event('auth.password_changed', auth.uid());
end;
$$;

-- Issue an OTP. SERVER ONLY (service_role): the plain code is returned once so the server can send
-- the SMS; it is never stored. Signed-in users cannot call this, so they can never see their own code.
create or replace function public.issue_otp_challenge(p_user_id uuid, p_session_id uuid)
returns table (challenge_id uuid, code text, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.user_profiles;
  v_code text;
  v_id uuid := gen_random_uuid();
begin
  select * into v_profile from public.user_profiles where id = p_user_id;
  if not found or not v_profile.is_active or v_profile.employment_type <> 'temporary' then
    raise exception 'OTP_NOT_ALLOWED' using errcode = 'insufficient_privilege';
  end if;
  if (select count(*) from public.otp_challenges c
       where c.user_id = p_user_id and c.created_at > now() - interval '15 minutes') >= 3 then
    perform app.log_security_event('auth.otp_rate_limited', p_user_id);
    raise exception 'OTP_RATE_LIMIT' using errcode = 'P0001';
  end if;

  -- 6 digits from cryptographically strong randomness (gen_random_uuid).
  v_code := lpad((abs(('x' || left(replace(gen_random_uuid()::text, '-', ''), 8))::bit(32)::bigint) % 1000000)::text, 6, '0');

  -- Older open challenges for this session stop working.
  update public.otp_challenges set consumed_at = now()
   where user_id = p_user_id and session_id = p_session_id and consumed_at is null;

  insert into public.otp_challenges (id, user_id, session_id, code_hash, expires_at)
  values (v_id, p_user_id, p_session_id, sha256(convert_to(v_id::text || ':' || v_code, 'UTF8')), now() + interval '5 minutes');

  perform app.log_security_event('auth.otp_issued', p_user_id);
  return query select v_id, v_code, now() + interval '5 minutes';
end;
$$;

-- Record whether the SMS went out (SERVER ONLY). Never receives the code.
create or replace function public.record_otp_delivery(p_challenge_id uuid, p_sent boolean, p_provider_message_id text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
begin
  update public.otp_challenges
     set delivery_status = case when p_sent then 'sent' else 'failed' end,
         provider_message_id = left(p_provider_message_id, 120)
   where id = p_challenge_id
   returning user_id into v_user;
  perform app.log_security_event(case when p_sent then 'auth.otp_sent' else 'auth.otp_send_failed' end, v_user);
end;
$$;

-- Verify the caller's latest OTP for THIS session. Returns: ok | invalid | expired | too_many_attempts | no_challenge
create or replace function public.verify_otp(p_code text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
  v_challenge public.otp_challenges;
begin
  if auth.uid() is null or v_session is null then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;

  select * into v_challenge from public.otp_challenges c
   where c.user_id = auth.uid() and c.session_id = v_session and c.consumed_at is null
   order by c.created_at desc limit 1
   for update;

  if not found then
    return 'no_challenge';
  end if;
  if v_challenge.expires_at <= now() then
    update public.otp_challenges set consumed_at = now() where id = v_challenge.id;
    perform app.log_security_event('auth.otp_expired', auth.uid());
    return 'expired';
  end if;
  if v_challenge.attempts >= 5 then
    update public.otp_challenges set consumed_at = now() where id = v_challenge.id;
    return 'too_many_attempts';
  end if;

  if v_challenge.code_hash = sha256(convert_to(v_challenge.id::text || ':' || coalesce(btrim(p_code), ''), 'UTF8')) then
    update public.otp_challenges set consumed_at = now() where id = v_challenge.id;
    insert into public.otp_verified_sessions (session_id, user_id) values (v_session, auth.uid())
      on conflict (session_id) do nothing;
    perform app.log_security_event('auth.otp_verified', auth.uid());
    return 'ok';
  end if;

  update public.otp_challenges set attempts = attempts + 1 where id = v_challenge.id;
  perform app.log_security_event('auth.otp_failed', auth.uid());
  if v_challenge.attempts + 1 >= 5 then
    update public.otp_challenges set consumed_at = now() where id = v_challenge.id;
    return 'too_many_attempts';
  end if;
  return 'invalid';
end;
$$;

-- Grants: nothing is callable by PUBLIC; each role gets exactly what it needs.
revoke execute on function public.auth_lockout_until(text) from public, anon, authenticated, service_role;
revoke execute on function public.auth_record_failure(text) from public, anon, authenticated, service_role;
revoke execute on function public.auth_record_success() from public, anon, authenticated, service_role;
revoke execute on function public.my_session_status() from public, anon, authenticated, service_role;
revoke execute on function public.mark_password_changed() from public, anon, authenticated, service_role;
revoke execute on function public.issue_otp_challenge(uuid, uuid) from public, anon, authenticated, service_role;
revoke execute on function public.record_otp_delivery(uuid, boolean, text) from public, anon, authenticated, service_role;
revoke execute on function public.verify_otp(text) from public, anon, authenticated, service_role;

grant execute on function public.auth_lockout_until(text) to anon, authenticated;
grant execute on function public.auth_record_failure(text) to anon, authenticated;
grant execute on function public.auth_record_success() to authenticated;
grant execute on function public.my_session_status() to authenticated;
grant execute on function public.mark_password_changed() to authenticated;
grant execute on function public.verify_otp(text) to authenticated;
grant execute on function public.issue_otp_challenge(uuid, uuid) to service_role;
grant execute on function public.record_otp_delivery(uuid, boolean, text) to service_role;

insert into supabase_migrations.schema_migrations (version, name) values ('20261020090000', 'auth');

-- ================================ 20261020150000_access ================================
-- Phase 4 — Users, roles, permissions and teams (SDD §7, BRD §4, §6.2, D-22, D-29)
--
--  * roles / permissions / role_permissions: the permission matrix is DATA, editable by Super Admin
--    (roles.manage). Each grant has a data scope: own < team < city < all.
--  * user_roles: a user may hold several roles; the widest scope wins.
--  * teams / team_members: a Team Leader supervises the agents in the teams they lead (one team per agent).
--  * cities / branches (T-21): the 4 cities and 16 branches (BRD §6.2.1) are created here because every
--    user is assigned a city and branch; Phase 5 adds the screens to maintain them (and districts).
--  * app.has_permission() and app.in_scope() replace the Phase 2 deny-all stubs.
--  * All changes go through SECURITY DEFINER functions that check the caller's permission in the database;
--    every table records its before/after history (T-13); admin actions are logged in activity_log.

-- ---------------------------------------------------------------------------
-- Cities and branches (read-only reference data until Phase 5)
-- ---------------------------------------------------------------------------
create table public.cities (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique check (length(btrim(name)) between 2 and 60),
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create trigger cities_touch before update on public.cities for each row execute function app.touch_updated();

create table public.branches (
  id         uuid primary key default gen_random_uuid(),
  city_id    uuid not null references public.cities (id),
  name       text not null check (length(btrim(name)) between 2 and 80),
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  unique (city_id, name)
);
create trigger branches_touch before update on public.branches for each row execute function app.touch_updated();

insert into public.cities (name) values ('Hargeisa'), ('Burco'), ('Borama'), ('Berbera');
insert into public.branches (city_id, name)
select c.id, b.name
from (values
  ('Hargeisa', 'HQ'), ('Hargeisa', 'JJ Yar'), ('Hargeisa', 'Idaacadda'), ('Hargeisa', 'MSG'),
  ('Hargeisa', 'Boqol Jire'), ('Hargeisa', 'Xero-Awr'), ('Hargeisa', 'Guuled'), ('Hargeisa', 'Adna'),
  ('Hargeisa', 'Isha Borama'), ('Hargeisa', 'Star'), ('Hargeisa', 'New Hargeisa'),
  ('Burco', 'Burco Deero'), ('Burco', 'Burco Plaza'),
  ('Borama', 'Shacabka'), ('Borama', 'Suuqa'),
  ('Berbera', 'Xarunta Dhexe')
) as b (city, name)
join public.cities c on c.name = b.city;

-- ---------------------------------------------------------------------------
-- Roles, permissions and the matrix
-- ---------------------------------------------------------------------------
create table public.roles (
  key         text primary key check (key ~ '^[a-z][a-z_]{2,40}$'),
  name        text not null,
  description text not null default '',
  sort_order  int not null default 0,
  created_at  timestamptz not null default now()
);

create table public.permissions (
  key         text primary key check (key ~ '^[a-z]+(\.[a-z_]+)+$'),
  module      text not null,
  description text not null,
  sort_order  int not null default 0,
  created_at  timestamptz not null default now()
);

create table public.role_permissions (
  role_key       text not null references public.roles (key),
  permission_key text not null references public.permissions (key),
  scope          text not null check (scope in ('own', 'team', 'city', 'all')),
  created_at     timestamptz not null default now(),
  created_by     uuid,
  primary key (role_key, permission_key)
);

create table public.user_roles (
  user_id    uuid not null references public.user_profiles (id),
  role_key   text not null references public.roles (key),
  created_at timestamptz not null default now(),
  created_by uuid,
  primary key (user_id, role_key)
);
create index user_roles_role_idx on public.user_roles (role_key);

-- ---------------------------------------------------------------------------
-- Teams
-- ---------------------------------------------------------------------------
create table public.teams (
  id             uuid primary key default gen_random_uuid(),
  name           text not null unique check (length(btrim(name)) between 2 and 80),
  city_id        uuid not null references public.cities (id),
  team_leader_id uuid references public.user_profiles (id),
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  created_by     uuid,
  updated_at     timestamptz not null default now(),
  updated_by     uuid
);
create trigger teams_touch before update on public.teams for each row execute function app.touch_updated();
create index teams_leader_idx on public.teams (team_leader_id);

create table public.team_members (
  user_id    uuid primary key references public.user_profiles (id), -- one team per person (SDD §8.3)
  team_id    uuid not null references public.teams (id),
  created_at timestamptz not null default now(),
  created_by uuid
);
create index team_members_team_idx on public.team_members (team_id);

-- City and branch on every user (D-29).
alter table public.user_profiles
  add column city_id uuid references public.cities (id),
  add column branch_id uuid references public.branches (id);

-- ---------------------------------------------------------------------------
-- Seed: roles (BRD §4) and permissions (SDD §7.1)
-- ---------------------------------------------------------------------------
insert into public.roles (key, name, description, sort_order) values
  ('super_admin',   'Super Admin',            'Full administration; approves refunds and leave; manages users, settings and audit cases.', 1),
  ('team_leader',   'Team Leader / Supervisor','Approves Retention for their team; sees team performance.', 2),
  ('agent',         'Sales Agent',            'Registers sales and holds stock custody (temporary or permanent agent).', 3),
  ('follow_up',     'Follow-up Team',         'Records Active / Expire / Not Reached for customers due for follow-up.', 4),
  ('stock_officer', 'Stock Officer',          'Receives, transfers and returns stock.', 5),
  ('finance',       'Payroll / Finance',      'Calculates, reviews and finalizes payroll.', 6),
  ('auditor',       'Auditor / Management',   'Read-only reports and audit trail; manages audit cases assigned to them.', 7);

insert into public.permissions (key, module, description, sort_order) values
  ('dashboard.read',          'dashboard', 'View the dashboard', 10),
  ('performance.read',        'performance', 'View agent performance and recognition', 20),
  ('targets.read',            'targets', 'View targets and KPIs', 30),
  ('targets.manage',          'targets', 'Assign targets and KPIs', 31),
  ('sales.create',            'sales', 'Register sales', 40),
  ('sales.read',              'sales', 'View sales', 41),
  ('sales.override_city',     'sales', 'Change the city on a sale', 42),
  ('customers.read',          'customers', 'View customer phone and Index Number', 50),
  ('customers.change_identity','customers', 'Change a customer''s phone or Index Number', 51),
  ('retention.review',        'approvals', 'Approve or reject Retention sales', 60),
  ('switches.create',         'switches', 'Register product switches', 70),
  ('refunds.submit',          'refunds', 'Submit refund requests', 80),
  ('refunds.approve',         'refunds', 'Approve or reject refunds', 81),
  ('followup.read',           'followup', 'View the follow-up list', 90),
  ('followup.update',         'followup', 'Record follow-up outcomes', 91),
  ('stock.read',              'stock', 'View stock and custody', 100),
  ('stock.receive',           'stock', 'Record stock receipts', 101),
  ('stock.transfer',          'stock', 'Transfer stock', 102),
  ('stock.acknowledge',       'stock', 'Acknowledge stock transfers received', 103),
  ('stock.adjust.request',    'stock', 'Request stock adjustments', 104),
  ('stock.adjust.approve',    'stock', 'Approve stock adjustments', 105),
  ('audit.read',              'audit', 'View audit events, cases and change history', 110),
  ('audit.manage',            'audit', 'Manage audit cases', 111),
  ('reports.read',            'reports', 'View reports', 120),
  ('reports.export',          'reports', 'Export reports', 121),
  ('payroll.read',            'payroll', 'View payroll', 130),
  ('payroll.calculate',       'payroll', 'Calculate payroll', 131),
  ('payroll.finalize',        'payroll', 'Finalize payroll', 132),
  ('leave.request',           'leave', 'Request leave', 140),
  ('leave.review',            'leave', 'Approve or reject leave', 141),
  ('leave.assign',            'leave', 'Assign annual leave entitlement', 142),
  ('users.read',              'users', 'View users', 150),
  ('users.manage',            'users', 'Create and edit users, reset passwords', 151),
  ('users.disable',           'users', 'Deactivate and reactivate users', 152),
  ('teams.manage',            'users', 'Create teams and assign members', 153),
  ('roles.manage',            'users', 'Edit the role permission matrix', 154),
  ('settings.manage',         'settings', 'Manage settings and master data', 160),
  ('prices.manage',           'settings', 'Manage products and prices', 161),
  ('integrations.manage',     'settings', 'Manage integrations (KoboToolbox sync)', 162);

-- Default matrix (SDD §7.2, D-22). Super Admin: everything, all scopes.
insert into public.role_permissions (role_key, permission_key, scope)
select 'super_admin', key, 'all' from public.permissions;

insert into public.role_permissions (role_key, permission_key, scope) values
  -- Sales agent: own records only
  ('agent', 'dashboard.read', 'own'), ('agent', 'performance.read', 'own'), ('agent', 'targets.read', 'own'),
  ('agent', 'sales.create', 'own'), ('agent', 'sales.read', 'own'), ('agent', 'customers.read', 'own'),
  ('agent', 'switches.create', 'own'), ('agent', 'refunds.submit', 'own'), ('agent', 'stock.read', 'own'),
  ('agent', 'stock.acknowledge', 'own'), ('agent', 'payroll.read', 'own'), ('agent', 'leave.request', 'own'),
  -- Team Leader: own team (approval of own submissions is blocked separately in Phase 8)
  ('team_leader', 'dashboard.read', 'team'), ('team_leader', 'performance.read', 'team'), ('team_leader', 'targets.read', 'team'),
  ('team_leader', 'sales.create', 'own'), ('team_leader', 'sales.read', 'team'), ('team_leader', 'sales.override_city', 'team'),
  ('team_leader', 'customers.read', 'team'), ('team_leader', 'retention.review', 'team'), ('team_leader', 'switches.create', 'team'),
  ('team_leader', 'refunds.submit', 'team'), ('team_leader', 'stock.read', 'team'), ('team_leader', 'stock.acknowledge', 'own'),
  ('team_leader', 'reports.read', 'team'), ('team_leader', 'reports.export', 'team'), ('team_leader', 'users.read', 'team'),
  ('team_leader', 'leave.request', 'own'),
  -- Follow-up Team: the due list only (customer fields limited in Phase 13)
  ('follow_up', 'followup.read', 'all'), ('follow_up', 'followup.update', 'all'), ('follow_up', 'leave.request', 'own'),
  -- Stock Officer
  ('stock_officer', 'dashboard.read', 'all'), ('stock_officer', 'stock.read', 'all'), ('stock_officer', 'stock.receive', 'all'),
  ('stock_officer', 'stock.transfer', 'all'), ('stock_officer', 'stock.adjust.request', 'all'),
  ('stock_officer', 'reports.read', 'all'), ('stock_officer', 'reports.export', 'all'), ('stock_officer', 'leave.request', 'own'),
  -- Payroll / Finance
  ('finance', 'dashboard.read', 'all'), ('finance', 'sales.read', 'all'), ('finance', 'stock.read', 'all'),
  ('finance', 'payroll.read', 'all'), ('finance', 'payroll.calculate', 'all'), ('finance', 'payroll.finalize', 'all'),
  ('finance', 'reports.read', 'all'), ('finance', 'reports.export', 'all'), ('finance', 'leave.request', 'own'),
  -- Auditor / Management (audit.manage = cases assigned to them, Phase 9)
  ('auditor', 'dashboard.read', 'all'), ('auditor', 'performance.read', 'all'), ('auditor', 'targets.read', 'all'),
  ('auditor', 'sales.read', 'all'), ('auditor', 'customers.read', 'all'), ('auditor', 'stock.read', 'all'),
  ('auditor', 'audit.read', 'all'), ('auditor', 'audit.manage', 'own'), ('auditor', 'reports.read', 'all'),
  ('auditor', 'reports.export', 'all'), ('auditor', 'payroll.read', 'all'), ('auditor', 'users.read', 'all'),
  ('auditor', 'leave.request', 'own');

-- ---------------------------------------------------------------------------
-- Permission helpers — replace the Phase 2 stubs
-- ---------------------------------------------------------------------------
create or replace function app.scope_rank(p_scope text)
returns int
language sql
immutable
set search_path = ''
as $$
  select case p_scope when 'own' then 1 when 'team' then 2 when 'city' then 3 when 'all' then 4 else 0 end
$$;

-- Widest scope the caller holds for a permission (null = none). Inactive users hold nothing.
create or replace function app.permission_scope(p_permission text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case when app.is_active_user() then (
    select rp.scope
    from public.user_roles ur
    join public.role_permissions rp on rp.role_key = ur.role_key
    where ur.user_id = auth.uid() and rp.permission_key = p_permission
    order by app.scope_rank(rp.scope) desc
    limit 1)
  end
$$;

create or replace function app.has_permission(permission_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.permission_scope(permission_key) is not null
$$;
comment on function app.has_permission(text) is 'True when the active caller holds the permission at any scope (Phase 4).';

-- Is the record owned by p_owner inside the caller's scope for p_permission?
--   all: any record · city: owner in the caller's city · team: owner is the caller or in a team the caller leads
--   own: owner is the caller.
drop function if exists app.in_scope(uuid, uuid, uuid);
create or replace function app.in_scope(p_permission text, p_owner uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case app.permission_scope(p_permission)
    when 'all' then true
    when 'city' then p_owner = auth.uid() or exists (
      select 1 from public.user_profiles me, public.user_profiles o
      where me.id = auth.uid() and o.id = p_owner and me.city_id is not null and o.city_id = me.city_id)
    when 'team' then p_owner = auth.uid() or exists (
      select 1 from public.team_members tm join public.teams t on t.id = tm.team_id
      where tm.user_id = p_owner and t.team_leader_id = auth.uid() and t.is_active)
    when 'own' then p_owner = auth.uid()
    else false
  end
$$;
comment on function app.in_scope(text, uuid) is 'True when a record owned by p_owner is within the caller''s scope for the permission.';

create or replace function app.is_super_admin(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.user_roles where user_id = p_user and role_key = 'super_admin')
$$;

create or replace function app.active_super_admin_count()
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int
  from public.user_roles ur join public.user_profiles p on p.id = ur.user_id
  where ur.role_key = 'super_admin' and p.is_active
$$;

revoke execute on function app.scope_rank(text) from public;
revoke execute on function app.permission_scope(text) from public;
revoke execute on function app.in_scope(text, uuid) from public;
revoke execute on function app.is_super_admin(uuid) from public;
revoke execute on function app.active_super_admin_count() from public;
grant execute on function app.scope_rank(text), app.permission_scope(text), app.in_scope(text, uuid)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- RLS: reads
-- ---------------------------------------------------------------------------
alter table public.cities enable row level security;
alter table public.branches enable row level security;
alter table public.roles enable row level security;
alter table public.permissions enable row level security;
alter table public.role_permissions enable row level security;
alter table public.user_roles enable row level security;
alter table public.teams enable row level security;
alter table public.team_members enable row level security;

revoke all on public.cities, public.branches, public.roles, public.permissions, public.role_permissions,
  public.user_roles, public.teams, public.team_members from anon, authenticated;
grant select on public.cities, public.branches, public.roles, public.permissions, public.role_permissions,
  public.user_roles, public.teams, public.team_members to authenticated;

-- Reference data: every active user (forms need the lists).
create policy cities_read on public.cities for select to authenticated using (app.is_active_user());
create policy branches_read on public.branches for select to authenticated using (app.is_active_user());
create policy roles_read on public.roles for select to authenticated using (app.is_active_user());
create policy permissions_read on public.permissions for select to authenticated using (app.is_active_user());
create policy role_permissions_read on public.role_permissions for select to authenticated using (app.is_active_user());
create policy teams_read on public.teams for select to authenticated using (app.is_active_user());

-- Who has which role / team: yourself, or users within your users.read scope.
create policy user_roles_read on public.user_roles for select to authenticated
  using (user_id = auth.uid() or app.in_scope('users.read', user_id));
create policy team_members_read on public.team_members for select to authenticated
  using (user_id = auth.uid() or app.in_scope('users.read', user_id));

-- Profiles: replace "own only" with own + users.read scope.
drop policy user_profiles_read_own on public.user_profiles;
create policy user_profiles_read on public.user_profiles for select to authenticated
  using (id = auth.uid() or app.in_scope('users.read', id));

select app.enable_change_log('public.cities');
select app.enable_change_log('public.branches');
select app.enable_change_log('public.roles', 'key');
select app.enable_change_log('public.permissions', 'key');
select app.enable_change_log('public.role_permissions', 'role_key');
select app.enable_change_log('public.user_roles', 'user_id');
select app.enable_change_log('public.teams');
select app.enable_change_log('public.team_members', 'user_id');

-- ---------------------------------------------------------------------------
-- API functions (each checks the caller's permission inside the database)
-- ---------------------------------------------------------------------------

-- The caller's roles and permissions (for menus and screens; enforcement stays in the database).
create or replace function public.my_access()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'roles', coalesce((select jsonb_agg(ur.role_key order by r.sort_order)
                       from public.user_roles ur join public.roles r on r.key = ur.role_key
                       where ur.user_id = auth.uid() and app.is_active_user()), '[]'::jsonb),
    'permissions', coalesce((select jsonb_object_agg(p.key, app.permission_scope(p.key))
                             from public.permissions p
                             where app.permission_scope(p.key) is not null), '{}'::jsonb))
$$;

-- Server-side check helper.
create or replace function public.has_permission(p_permission text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.has_permission(p_permission)
$$;

-- Edit a user's name, city, branch, start date, roles and team (users.manage).
create or replace function public.admin_update_user(
  p_user uuid,
  p_full_name text,
  p_city uuid,
  p_branch uuid,
  p_start_date date,
  p_roles text[],
  p_team uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before jsonb;
begin
  if not app.has_permission('users.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.user_profiles where id = p_user) then
    raise exception 'USER_NOT_FOUND';
  end if;
  if p_branch is not null and not exists (select 1 from public.branches where id = p_branch and city_id = p_city) then
    raise exception 'BRANCH_NOT_IN_CITY';
  end if;
  if p_roles is null or cardinality(p_roles) = 0 then
    raise exception 'ROLE_REQUIRED';
  end if;
  if exists (select 1 from unnest(p_roles) r where r not in (select key from public.roles)) then
    raise exception 'UNKNOWN_ROLE';
  end if;
  -- Never leave the system without an active Super Admin, and never remove your own Super Admin role.
  if app.is_super_admin(p_user) and not ('super_admin' = any (p_roles)) then
    if p_user = auth.uid() then raise exception 'CANNOT_REMOVE_OWN_SUPER_ADMIN'; end if;
    if app.active_super_admin_count() <= 1 then raise exception 'LAST_SUPER_ADMIN'; end if;
  end if;

  v_before := jsonb_build_object('roles', (select coalesce(jsonb_agg(role_key order by role_key), '[]') from public.user_roles where user_id = p_user));

  update public.user_profiles
     set full_name = btrim(p_full_name), city_id = p_city, branch_id = p_branch,
         start_date = coalesce(p_start_date, start_date)
   where id = p_user;

  delete from public.user_roles where user_id = p_user and not (role_key = any (p_roles));
  insert into public.user_roles (user_id, role_key, created_by)
  select p_user, r, auth.uid() from unnest(p_roles) r
  on conflict do nothing;

  if p_team is null then
    delete from public.team_members where user_id = p_user;
  else
    insert into public.team_members (user_id, team_id, created_by) values (p_user, p_team, auth.uid())
    on conflict (user_id) do update set team_id = excluded.team_id, created_by = excluded.created_by, created_at = now();
  end if;

  perform app.log_activity('users.update', 'user_profiles', p_user,
    jsonb_build_object('roles_before', v_before -> 'roles', 'roles_after', to_jsonb(p_roles), 'team', p_team));
end;
$$;

-- Deactivate / reactivate (users.disable). The server also bans / unbans the Supabase Auth user.
create or replace function public.admin_set_user_active(p_user uuid, p_active boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.has_permission('users.disable') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_user = auth.uid() and not p_active then
    raise exception 'CANNOT_DEACTIVATE_SELF';
  end if;
  if not p_active and app.is_super_admin(p_user) and app.active_super_admin_count() <= 1 then
    raise exception 'LAST_SUPER_ADMIN';
  end if;
  update public.user_profiles
     set is_active = p_active,
         end_date = case when p_active then null else (now() at time zone 'Africa/Mogadishu')::date end
   where id = p_user;
  if not found then raise exception 'USER_NOT_FOUND'; end if;
  perform app.log_activity(case when p_active then 'users.reactivate' else 'users.deactivate' end, 'user_profiles', p_user);
end;
$$;

-- After a password reset by Super Admin: force a new password at next sign-in (users.manage).
create or replace function public.admin_require_password_change(p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.has_permission('users.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  update public.user_profiles set must_change_password = true where id = p_user;
  if not found then raise exception 'USER_NOT_FOUND'; end if;
  perform app.log_activity('users.password_reset', 'user_profiles', p_user);
end;
$$;

-- Create or update a team (teams.manage). The Team Leader must hold the team_leader role.
create or replace function public.admin_save_team(p_id uuid, p_name text, p_city uuid, p_leader uuid, p_active boolean default true)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not app.has_permission('teams.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_leader is not null and not exists (select 1 from public.user_roles where user_id = p_leader and role_key = 'team_leader') then
    raise exception 'LEADER_NEEDS_TEAM_LEADER_ROLE';
  end if;
  if p_id is null then
    insert into public.teams (name, city_id, team_leader_id, is_active, created_by)
    values (btrim(p_name), p_city, p_leader, coalesce(p_active, true), auth.uid())
    returning id into v_id;
    perform app.log_activity('teams.create', 'teams', v_id);
  else
    update public.teams set name = btrim(p_name), city_id = p_city, team_leader_id = p_leader, is_active = coalesce(p_active, true)
     where id = p_id returning id into v_id;
    if v_id is null then raise exception 'TEAM_NOT_FOUND'; end if;
    perform app.log_activity('teams.update', 'teams', v_id);
  end if;
  return v_id;
end;
$$;

-- Edit the permission matrix (roles.manage). p_scope null removes the grant. Super Admin's row is locked.
create or replace function public.admin_set_role_permission(p_role text, p_permission text, p_scope text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.has_permission('roles.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_role = 'super_admin' then
    raise exception 'SUPER_ADMIN_LOCKED';
  end if;
  if p_scope is null then
    delete from public.role_permissions where role_key = p_role and permission_key = p_permission;
  else
    insert into public.role_permissions (role_key, permission_key, scope, created_by)
    values (p_role, p_permission, p_scope, auth.uid())
    on conflict (role_key, permission_key) do update set scope = excluded.scope, created_by = excluded.created_by;
  end if;
  perform app.log_activity('roles.permission_set', null, null,
    jsonb_build_object('role', p_role, 'permission', p_permission, 'scope', p_scope));
end;
$$;

-- One-time bootstrap from the Supabase SQL Editor (table owner only): make the first Super Admin.
-- Refuses once any Super Admin exists. Not callable through the API.
create or replace function app.bootstrap_super_admin(p_email text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
begin
  if exists (select 1 from public.user_roles where role_key = 'super_admin') then
    raise exception 'A Super Admin already exists. Use the Users screen to grant the role.';
  end if;
  select id into v_user from public.user_profiles where email = lower(btrim(p_email)) and employment_type = 'permanent';
  if v_user is null then
    raise exception 'No permanent user with email %', p_email;
  end if;
  insert into public.user_roles (user_id, role_key) values (v_user, 'super_admin');
  perform app.log_security_event('users.bootstrap_super_admin', v_user);
  return 'Super Admin granted to ' || lower(btrim(p_email));
end;
$$;
revoke execute on function app.bootstrap_super_admin(text) from public, anon, authenticated, service_role;

revoke execute on function public.my_access() from public, anon, authenticated, service_role;
revoke execute on function public.has_permission(text) from public, anon, authenticated, service_role;
revoke execute on function public.admin_update_user(uuid, text, uuid, uuid, date, text[], uuid) from public, anon, authenticated, service_role;
revoke execute on function public.admin_set_user_active(uuid, boolean) from public, anon, authenticated, service_role;
revoke execute on function public.admin_require_password_change(uuid) from public, anon, authenticated, service_role;
revoke execute on function public.admin_save_team(uuid, text, uuid, uuid, boolean) from public, anon, authenticated, service_role;
revoke execute on function public.admin_set_role_permission(text, text, text) from public, anon, authenticated, service_role;

grant execute on function public.my_access() to authenticated;
grant execute on function public.has_permission(text) to authenticated;
grant execute on function public.admin_update_user(uuid, text, uuid, uuid, date, text[], uuid) to authenticated;
grant execute on function public.admin_set_user_active(uuid, boolean) to authenticated;
grant execute on function public.admin_require_password_change(uuid) to authenticated;
grant execute on function public.admin_save_team(uuid, text, uuid, uuid, boolean) to authenticated;
grant execute on function public.admin_set_role_permission(text, text, text) to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261020150000', 'access');

-- ================================ 20261020190000_users_no_branch ================================
-- Phase 4 correction (D-31, owner clarification 20 Oct 2026):
-- Outdoor agents belong to the Outdoor Department, not to a branch. Branches are where the money
-- collected from customers is handed in, chosen on each sale (Phase 7). So a user has a city and a
-- team, but no branch. Branch records themselves stay (they are used by sales).

drop function if exists public.admin_update_user(uuid, text, uuid, uuid, date, text[], uuid);

alter table public.user_profiles drop column if exists branch_id;

-- Edit a user's name, city, start date, roles and team (users.manage).
create or replace function public.admin_update_user(
  p_user uuid,
  p_full_name text,
  p_city uuid,
  p_start_date date,
  p_roles text[],
  p_team uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before jsonb;
begin
  if not app.has_permission('users.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.user_profiles where id = p_user) then
    raise exception 'USER_NOT_FOUND';
  end if;
  if p_team is not null and not exists (select 1 from public.teams where id = p_team and city_id = p_city) then
    raise exception 'TEAM_NOT_IN_CITY';
  end if;
  if p_roles is null or cardinality(p_roles) = 0 then
    raise exception 'ROLE_REQUIRED';
  end if;
  if exists (select 1 from unnest(p_roles) r where r not in (select key from public.roles)) then
    raise exception 'UNKNOWN_ROLE';
  end if;
  -- Never leave the system without an active Super Admin, and never remove your own Super Admin role.
  if app.is_super_admin(p_user) and not ('super_admin' = any (p_roles)) then
    if p_user = auth.uid() then raise exception 'CANNOT_REMOVE_OWN_SUPER_ADMIN'; end if;
    if app.active_super_admin_count() <= 1 then raise exception 'LAST_SUPER_ADMIN'; end if;
  end if;

  v_before := jsonb_build_object('roles', (select coalesce(jsonb_agg(role_key order by role_key), '[]') from public.user_roles where user_id = p_user));

  update public.user_profiles
     set full_name = btrim(p_full_name), city_id = p_city, start_date = coalesce(p_start_date, start_date)
   where id = p_user;

  delete from public.user_roles where user_id = p_user and not (role_key = any (p_roles));
  insert into public.user_roles (user_id, role_key, created_by)
  select p_user, r, auth.uid() from unnest(p_roles) r
  on conflict do nothing;

  if p_team is null then
    delete from public.team_members where user_id = p_user;
  else
    insert into public.team_members (user_id, team_id, created_by) values (p_user, p_team, auth.uid())
    on conflict (user_id) do update set team_id = excluded.team_id, created_by = excluded.created_by, created_at = now();
  end if;

  perform app.log_activity('users.update', 'user_profiles', p_user,
    jsonb_build_object('roles_before', v_before -> 'roles', 'roles_after', to_jsonb(p_roles), 'team', p_team));
end;
$$;

revoke execute on function public.admin_update_user(uuid, text, uuid, date, text[], uuid) from public, anon, authenticated, service_role;
grant execute on function public.admin_update_user(uuid, text, uuid, date, text[], uuid) to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261020190000', 'users_no_branch');

-- ================================ 20261021090000_otp_for_everyone ================================
-- Phase 4 addition (D-32, owner decision 21 Oct 2026): every user — temporary agents, permanent agents
-- and all staff — receives an SMS code at sign-in. Staff still sign in with email + password; the code
-- goes to the mobile number on their profile. Temporary agents keep signing in with their phone.
--
--  * user_profiles.login_phone_e164 is now "the user's mobile number": the sign-in identifier for
--    temporary agents, and the SMS number for everyone. Unique within each account type, so no two
--    agents share a sign-in number and no two staff share an SMS number.
--  * app.is_active_user() / my_session_status(): OTP for this session is required for everyone
--    (unless Super Admin turns OTP off, Phase 5 setting). A user without a mobile number cannot
--    finish sign-in until one is added.
--  * public.admin_set_user_phone: Users screen (users.manage). app.set_user_phone: SQL Editor only,
--    so the first Super Admin can add their own number once.

-- ---------------------------------------------------------------------------
-- Mobile number: unique per account type
-- ---------------------------------------------------------------------------
alter table public.user_profiles drop constraint if exists user_profiles_login_phone_e164_key;
create unique index user_profiles_phone_per_type on public.user_profiles (employment_type, login_phone_e164);
comment on column public.user_profiles.login_phone_e164 is
  'Mobile number (E.164). Temporary agents sign in with it; every user receives the sign-in SMS code on it (D-32).';

-- ---------------------------------------------------------------------------
-- The gate: OTP for every user
-- ---------------------------------------------------------------------------
create or replace function app.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.user_profiles p
    where p.id = auth.uid()
      and p.is_active
      and not p.must_change_password
      and (
        not app.otp_required()
        or exists (
          select 1 from public.otp_verified_sessions s
          where s.user_id = p.id
            and s.session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid
        )
      )
  )
$$;
comment on function app.is_active_user() is
  'True when the caller is signed in, active, has changed the first-login password and passed the SMS code for this session (D-32).';

create or replace function public.my_session_status()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select jsonb_build_object(
       'status', case
         when not p.is_active then 'inactive'
         when p.must_change_password then 'change_password'
         when app.otp_required() and not exists (
           select 1 from public.otp_verified_sessions s
           where s.user_id = p.id and s.session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid)
           then 'otp_required'
         else 'ok' end,
       'full_name', p.full_name,
       'employment_type', p.employment_type,
       'phone_hint', case when p.login_phone_e164 is not null then '••••' || right(p.login_phone_e164, 3) end)
     from public.user_profiles p where p.id = auth.uid()),
    jsonb_build_object('status', 'no_profile'))
$$;

-- Issue an OTP (SERVER ONLY, unchanged otherwise): now for any active user with a mobile number.
create or replace function public.issue_otp_challenge(p_user_id uuid, p_session_id uuid)
returns table (challenge_id uuid, code text, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.user_profiles;
  v_code text;
  v_id uuid := gen_random_uuid();
begin
  select * into v_profile from public.user_profiles where id = p_user_id;
  if not found or not v_profile.is_active then
    raise exception 'OTP_NOT_ALLOWED' using errcode = 'insufficient_privilege';
  end if;
  if v_profile.login_phone_e164 is null then
    raise exception 'NO_PHONE' using errcode = 'P0001';
  end if;
  if (select count(*) from public.otp_challenges c
       where c.user_id = p_user_id and c.created_at > now() - interval '15 minutes') >= 3 then
    perform app.log_security_event('auth.otp_rate_limited', p_user_id);
    raise exception 'OTP_RATE_LIMIT' using errcode = 'P0001';
  end if;

  -- 6 digits from cryptographically strong randomness (gen_random_uuid).
  v_code := lpad((abs(('x' || left(replace(gen_random_uuid()::text, '-', ''), 8))::bit(32)::bigint) % 1000000)::text, 6, '0');

  -- Older open challenges for this session stop working.
  update public.otp_challenges set consumed_at = now()
   where user_id = p_user_id and session_id = p_session_id and consumed_at is null;

  insert into public.otp_challenges (id, user_id, session_id, code_hash, expires_at)
  values (v_id, p_user_id, p_session_id, sha256(convert_to(v_id::text || ':' || v_code, 'UTF8')), now() + interval '5 minutes');

  perform app.log_security_event('auth.otp_issued', p_user_id);
  return query select v_id, v_code, now() + interval '5 minutes';
end;
$$;

comment on table public.otp_challenges is 'SMS one-time passwords for every user at sign-in (D-32). Codes are stored hashed only (FR-NOT-04).';

-- ---------------------------------------------------------------------------
-- Setting a user's mobile number
-- ---------------------------------------------------------------------------
-- "063 412 3456", "0634123456", "252634123456" or "+252634123456" → "+252634123456"; null if not valid.
create or replace function app.normalize_phone(p_input text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when v ~ '^\+252[1-9][0-9]{6,8}$' then v
    when v ~ '^00252[1-9][0-9]{6,8}$' then '+' || substr(v, 3)
    when v ~ '^252[1-9][0-9]{6,8}$' then '+' || v
    when v ~ '^0[1-9][0-9]{6,8}$' then '+252' || substr(v, 2)
    when v ~ '^[1-9][0-9]{6,8}$' then '+252' || v
  end
  from (select regexp_replace(coalesce(p_input, ''), '[\s\-().]', '', 'g') as v) s
$$;
revoke execute on function app.normalize_phone(text) from public;

-- Users screen (users.manage). Returns the previous number so the server can undo the database change
-- if updating a temporary agent's sign-in account fails. The number itself is never written to the
-- activity log.
create or replace function public.admin_set_user_phone(p_user uuid, p_phone text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text := app.normalize_phone(p_phone);
  v_old text;
  v_type text;
begin
  if not app.has_permission('users.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select login_phone_e164, employment_type into v_old, v_type from public.user_profiles where id = p_user;
  if not found then raise exception 'USER_NOT_FOUND'; end if;
  if v_phone is null then raise exception 'PHONE_REQUIRED'; end if;
  if v_phone is not distinct from v_old then return v_old; end if;
  if exists (select 1 from public.user_profiles where employment_type = v_type and login_phone_e164 = v_phone and id <> p_user) then
    raise exception 'PHONE_TAKEN';
  end if;
  update public.user_profiles set login_phone_e164 = v_phone where id = p_user;
  perform app.log_activity('users.phone_changed', 'user_profiles', p_user);
  return v_old;
end;
$$;

-- SQL Editor only (no API role may call it): add a staff member's mobile number by email — needed once
-- for the first Super Admin, who must receive a code before they can use the Users screen.
create or replace function app.set_user_phone(p_email text, p_phone text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_phone text := app.normalize_phone(p_phone);
begin
  select id into v_user from public.user_profiles where email = lower(btrim(p_email)) and employment_type = 'permanent';
  if v_user is null then
    raise exception 'No permanent user with email %', p_email;
  end if;
  if v_phone is null then
    raise exception 'Not a valid Somaliland mobile number. Example: 063 412 3456';
  end if;
  if exists (select 1 from public.user_profiles where employment_type = 'permanent' and login_phone_e164 = v_phone and id <> v_user) then
    raise exception 'Another staff member already has this mobile number';
  end if;
  update public.user_profiles set login_phone_e164 = v_phone where id = v_user;
  perform app.log_security_event('users.phone_changed', v_user);
  return 'Mobile number saved for ' || lower(btrim(p_email)) || ' (ends ' || right(v_phone, 3) || ')';
end;
$$;

revoke execute on function public.admin_set_user_phone(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.admin_set_user_phone(uuid, text) to authenticated;
revoke execute on function app.set_user_phone(text, text) from public, anon, authenticated, service_role;

insert into supabase_migrations.schema_migrations (version, name) values ('20261021090000', 'otp_for_everyone');

-- ================================ 20261022090000_master_data ================================
-- Phase 5 — Master data and settings (SDD §9, BRD §6.2 FR-USER-04, 09, 10; §6.3 FR-CONF-01, 03, 05, 07)
--
--  * Branches (seeded in Phase 4) become editable; districts per city (no seed; Area stays free text).
--  * Customer types New / Retention (fixed codes, editable names).
--  * Products FTTA, FTTH, FTTB, LTE seeded; prices entered by Super Admin (none seeded, D-04), with
--    effective dates and optional city; overlapping ranges for the same product and city are refused.
--    public.price_for() returns the price for a product, city and date (city price wins over "all cities").
--  * Stock items WiFi Router, PDCOM, CALIX (serialized; editable display names).
--  * app_settings values (SDD §8.3 list) with validation; public holidays.
--  * Every write goes through a SECURITY DEFINER function that checks settings.manage / prices.manage,
--    validates, and writes activity_log; change_log keeps before/after history (T-13).
--  * Deactivated values stay readable for history; later phases refuse them on new records.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.districts (
  id         uuid primary key default gen_random_uuid(),
  city_id    uuid not null references public.cities (id),
  name       text not null check (length(btrim(name)) between 2 and 80),
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create unique index districts_city_name on public.districts (city_id, lower(name));
create trigger districts_touch before update on public.districts for each row execute function app.touch_updated();
comment on table public.districts is 'Districts per city, entered by Super Admin (FR-USER-10). Area is free text on the sales form.';

create unique index branches_city_name_ci on public.branches (city_id, lower(name));

create table public.customer_types (
  code       text primary key check (code in ('new', 'retention')),
  name       text not null check (length(btrim(name)) between 2 and 40),
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create trigger customer_types_touch before update on public.customer_types for each row execute function app.touch_updated();
comment on table public.customer_types is 'New / Retention. Codes are fixed (business rules depend on them); names are editable (FR-USER-04).';
insert into public.customer_types (code, name, sort_order) values ('new', 'New', 1), ('retention', 'Retention', 2);

create table public.products (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique check (code ~ '^[A-Z][A-Z0-9_]{1,19}$'),
  name       text not null check (length(btrim(name)) between 2 and 60),
  is_active  boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create trigger products_touch before update on public.products for each row execute function app.touch_updated();
comment on table public.products is 'Products sold (FR-CONF-01, D-04). The code never changes after creation.';
insert into public.products (code, name, sort_order) values ('FTTA', 'FTTA', 1), ('FTTH', 'FTTH', 2), ('FTTB', 'FTTB', 3), ('LTE', 'LTE', 4);

create table public.product_prices (
  id             uuid primary key default gen_random_uuid(),
  product_id     uuid not null references public.products (id),
  city_id        uuid references public.cities (id), -- null = all cities
  monthly_price  numeric(10, 2) not null check (monthly_price > 0),
  effective_from date not null,
  effective_to   date,                               -- null = open-ended
  created_at     timestamptz not null default now(),
  created_by     uuid,
  updated_at     timestamptz not null default now(),
  updated_by     uuid,
  constraint price_dates_in_order check (effective_to is null or effective_to >= effective_from)
);
create index product_prices_lookup on public.product_prices (product_id, city_id, effective_from);
create trigger product_prices_touch before update on public.product_prices for each row execute function app.touch_updated();
comment on table public.product_prices is 'Monthly price per product (USD), optionally per city, with effective dates (FR-CONF-05). Sales keep a price snapshot (FR-CONF-03).';

-- No two prices for the same product and city may cover the same day (SDD §8.3).
create or replace function app.check_price_overlap()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtext('product_prices:' || new.product_id::text));
  if exists (
    select 1 from public.product_prices p
    where p.id <> new.id
      and p.product_id = new.product_id
      and p.city_id is not distinct from new.city_id
      and daterange(p.effective_from, p.effective_to, '[]') && daterange(new.effective_from, new.effective_to, '[]')
  ) then
    raise exception 'PRICE_OVERLAP' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function app.check_price_overlap() from public;
create trigger product_prices_no_overlap
  before insert or update on public.product_prices
  for each row execute function app.check_price_overlap();

create table public.stock_items (
  id            uuid primary key default gen_random_uuid(),
  code          text not null unique check (code ~ '^[A-Z][A-Z0-9_]{1,29}$'),
  display_name  text not null check (length(btrim(display_name)) between 2 and 60),
  is_serialized boolean not null default true,
  is_active     boolean not null default true,
  sort_order    int not null default 0,
  created_at    timestamptz not null default now(),
  created_by    uuid,
  updated_at    timestamptz not null default now(),
  updated_by    uuid
);
create trigger stock_items_touch before update on public.stock_items for each row execute function app.touch_updated();
comment on table public.stock_items is 'Equipment tracked by serial number (D-10: spelling PDCOM). Codes are fixed; display names are editable.';
insert into public.stock_items (code, display_name, sort_order) values ('WIFI_ROUTER', 'WiFi Router', 1), ('PDCOM', 'PDCOM', 2), ('CALIX', 'CALIX', 3);

create table public.public_holidays (
  id           uuid primary key default gen_random_uuid(),
  holiday_date date not null unique,
  name         text not null check (length(btrim(name)) between 2 and 80),
  created_at   timestamptz not null default now(),
  created_by   uuid,
  updated_at   timestamptz not null default now(),
  updated_by   uuid
);
create trigger public_holidays_touch before update on public.public_holidays for each row execute function app.touch_updated();
comment on table public.public_holidays is 'Public holidays excluded from leave working days (FR-LEAVE-07, D-18).';

-- ---------------------------------------------------------------------------
-- Settings values (SDD §8.3; D-08, D-18, D-33). Edited only through admin_set_setting (validated).
-- ---------------------------------------------------------------------------
insert into public.app_settings (key, value, description) values
  ('payroll_cutoff_day',         '3',                'Day of the following month after which the payroll month can be finalized'),
  ('incentive_threshold',        '15',               'Eligible units per month before the incentive starts'),
  ('incentive_rate',             '5',                'Incentive per eligible unit above the threshold (USD)'),
  ('temp_base_salary',           '100',              'Flat monthly base salary for temporary agents (USD, D-08)'),
  ('performance_target_units',   '20',               'Eligible units per month for "Target met"'),
  ('performance_baseline_units', '15',               'Eligible units per month for "Baseline" (below this = underperforming)'),
  ('free_month_amount',          '50',               'Free-month amount (USD)'),
  ('allowed_phone_prefixes',     '["63", "65"]',     'Customer mobile prefixes after +252 (D-33). Empty = any Somaliland mobile'),
  ('week_start_day',             '"saturday"',       'First day of the business week (D-33)'),
  ('weekend_days',               '["friday"]',       'Non-working days for leave (D-18)'),
  ('otp_enabled',                'true',             'SMS code at sign-in for every user (D-32)')
on conflict (key) do nothing;

create or replace function app.is_whole_number(p_value jsonb, p_min numeric, p_max numeric)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p_value) = 'number'
     and (p_value::text)::numeric = trunc((p_value::text)::numeric)
     and (p_value::text)::numeric between p_min and p_max
$$;

create or replace function app.is_amount(p_value jsonb, p_min numeric, p_max numeric)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p_value) = 'number'
     and (p_value::text)::numeric = round((p_value::text)::numeric, 2)
     and (p_value::text)::numeric between p_min and p_max
$$;
revoke execute on function app.is_whole_number(jsonb, numeric, numeric), app.is_amount(jsonb, numeric, numeric) from public;

-- Change one setting (settings.manage). Only known keys; each value is checked.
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
    when 'payroll_cutoff_day' then app.is_whole_number(p_value, 1, 28)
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
    else false
  end;
  if not coalesce(v_ok, false) then raise exception 'INVALID_SETTING'; end if;

  -- Bands must stay in order: baseline < target (FR-CONF-07).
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

-- ---------------------------------------------------------------------------
-- Save functions for the lists
-- ---------------------------------------------------------------------------
create or replace function public.admin_save_branch(p_id uuid, p_city uuid, p_name text, p_active boolean default true)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not app.has_permission('settings.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  begin
    if p_id is null then
      insert into public.branches (city_id, name, is_active, created_by)
      values (p_city, btrim(p_name), coalesce(p_active, true), auth.uid()) returning id into v_id;
      perform app.log_activity('branches.create', 'branches', v_id);
    else
      update public.branches set city_id = p_city, name = btrim(p_name), is_active = coalesce(p_active, true)
       where id = p_id returning id into v_id;
      if v_id is null then raise exception 'NOT_FOUND'; end if;
      perform app.log_activity('branches.update', 'branches', v_id);
    end if;
  exception when unique_violation then
    raise exception 'NAME_TAKEN';
  end;
  return v_id;
end;
$$;

create or replace function public.admin_save_district(p_id uuid, p_city uuid, p_name text, p_active boolean default true)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not app.has_permission('settings.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  begin
    if p_id is null then
      insert into public.districts (city_id, name, is_active, created_by)
      values (p_city, btrim(p_name), coalesce(p_active, true), auth.uid()) returning id into v_id;
      perform app.log_activity('districts.create', 'districts', v_id);
    else
      update public.districts set city_id = p_city, name = btrim(p_name), is_active = coalesce(p_active, true)
       where id = p_id returning id into v_id;
      if v_id is null then raise exception 'NOT_FOUND'; end if;
      perform app.log_activity('districts.update', 'districts', v_id);
    end if;
  exception when unique_violation then
    raise exception 'NAME_TAKEN';
  end;
  return v_id;
end;
$$;

create or replace function public.admin_rename_customer_type(p_code text, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.has_permission('settings.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  update public.customer_types set name = btrim(p_name) where code = p_code;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform app.log_activity('customer_types.update', 'customer_types', null, jsonb_build_object('code', p_code));
end;
$$;

-- Products (prices.manage). The code is set once on creation.
create or replace function public.admin_save_product(p_id uuid, p_code text, p_name text, p_active boolean default true)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not app.has_permission('prices.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  begin
    if p_id is null then
      insert into public.products (code, name, is_active, sort_order, created_by)
      values (upper(btrim(p_code)), btrim(p_name), coalesce(p_active, true),
              (select coalesce(max(sort_order), 0) + 1 from public.products), auth.uid())
      returning id into v_id;
      perform app.log_activity('products.create', 'products', v_id);
    else
      update public.products set name = btrim(p_name), is_active = coalesce(p_active, true)
       where id = p_id returning id into v_id;
      if v_id is null then raise exception 'NOT_FOUND'; end if;
      perform app.log_activity('products.update', 'products', v_id);
    end if;
  exception when unique_violation then
    raise exception 'NAME_TAKEN';
  end;
  return v_id;
end;
$$;

-- Prices (prices.manage). Refused when the product is inactive (new price) or the dates overlap.
create or replace function public.admin_save_price(
  p_id uuid,
  p_product uuid,
  p_city uuid,
  p_monthly_price numeric,
  p_effective_from date,
  p_effective_to date
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not app.has_permission('prices.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_id is null and not exists (select 1 from public.products where id = p_product and is_active) then
    raise exception 'PRODUCT_INACTIVE';
  end if;
  if p_city is not null and not exists (select 1 from public.cities where id = p_city and is_active) then
    raise exception 'NOT_FOUND';
  end if;
  if p_monthly_price is null or p_monthly_price <= 0 or p_monthly_price <> round(p_monthly_price, 2) then
    raise exception 'INVALID_PRICE';
  end if;
  if p_effective_from is null or (p_effective_to is not null and p_effective_to < p_effective_from) then
    raise exception 'INVALID_DATES';
  end if;
  if p_id is null then
    insert into public.product_prices (product_id, city_id, monthly_price, effective_from, effective_to, created_by)
    values (p_product, p_city, p_monthly_price, p_effective_from, p_effective_to, auth.uid())
    returning id into v_id;
    perform app.log_activity('prices.create', 'product_prices', v_id);
  else
    update public.product_prices
       set product_id = p_product, city_id = p_city, monthly_price = p_monthly_price,
           effective_from = p_effective_from, effective_to = p_effective_to
     where id = p_id returning id into v_id;
    if v_id is null then raise exception 'NOT_FOUND'; end if;
    perform app.log_activity('prices.update', 'product_prices', v_id);
  end if;
  return v_id;
end;
$$;

-- Stock items: display name and active flag only (codes are fixed; settings.manage).
create or replace function public.admin_save_stock_item(p_id uuid, p_display_name text, p_active boolean default true)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.has_permission('settings.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  update public.stock_items set display_name = btrim(p_display_name), is_active = coalesce(p_active, true) where id = p_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform app.log_activity('stock_items.update', 'stock_items', p_id);
end;
$$;

create or replace function public.admin_save_holiday(p_id uuid, p_date date, p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not app.has_permission('settings.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  begin
    if p_id is null then
      insert into public.public_holidays (holiday_date, name, created_by) values (p_date, btrim(p_name), auth.uid()) returning id into v_id;
      perform app.log_activity('holidays.create', 'public_holidays', v_id);
    else
      update public.public_holidays set holiday_date = p_date, name = btrim(p_name) where id = p_id returning id into v_id;
      if v_id is null then raise exception 'NOT_FOUND'; end if;
      perform app.log_activity('holidays.update', 'public_holidays', v_id);
    end if;
  exception when unique_violation then
    raise exception 'DATE_TAKEN';
  end;
  return v_id;
end;
$$;

create or replace function public.admin_delete_holiday(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.has_permission('settings.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  delete from public.public_holidays where id = p_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform app.log_activity('holidays.delete', 'public_holidays', p_id);
end;
$$;

-- Price for a product in a city on a date: the city's own price wins over the all-cities price.
-- SECURITY INVOKER: RLS on product_prices applies (active users only). Null when no price applies.
create or replace function public.price_for(p_product uuid, p_city uuid, p_on date default null)
returns numeric
language sql
stable
set search_path = ''
as $$
  select p.monthly_price
  from public.product_prices p
  where p.product_id = p_product
    and (p.city_id = p_city or p.city_id is null)
    and daterange(p.effective_from, p.effective_to, '[]') @> coalesce(p_on, (now() at time zone 'Africa/Mogadishu')::date)
  order by (p.city_id is null)
  limit 1
$$;

-- ---------------------------------------------------------------------------
-- RLS: every active user may read the lists (forms need them); writes only through the functions above.
-- ---------------------------------------------------------------------------
alter table public.districts enable row level security;
alter table public.customer_types enable row level security;
alter table public.products enable row level security;
alter table public.product_prices enable row level security;
alter table public.stock_items enable row level security;
alter table public.public_holidays enable row level security;

revoke all on public.districts, public.customer_types, public.products, public.product_prices,
  public.stock_items, public.public_holidays from anon, authenticated;
grant select on public.districts, public.customer_types, public.products, public.product_prices,
  public.stock_items, public.public_holidays to authenticated;

create policy districts_read on public.districts for select to authenticated using (app.is_active_user());
create policy customer_types_read on public.customer_types for select to authenticated using (app.is_active_user());
create policy products_read on public.products for select to authenticated using (app.is_active_user());
create policy product_prices_read on public.product_prices for select to authenticated using (app.is_active_user());
create policy stock_items_read on public.stock_items for select to authenticated using (app.is_active_user());
create policy public_holidays_read on public.public_holidays for select to authenticated using (app.is_active_user());

select app.enable_change_log('public.districts');
select app.enable_change_log('public.customer_types', 'code');
select app.enable_change_log('public.products');
select app.enable_change_log('public.product_prices');
select app.enable_change_log('public.stock_items');
select app.enable_change_log('public.public_holidays');

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke execute on function public.admin_set_setting(text, jsonb) from public, anon, authenticated, service_role;
revoke execute on function public.admin_save_branch(uuid, uuid, text, boolean) from public, anon, authenticated, service_role;
revoke execute on function public.admin_save_district(uuid, uuid, text, boolean) from public, anon, authenticated, service_role;
revoke execute on function public.admin_rename_customer_type(text, text) from public, anon, authenticated, service_role;
revoke execute on function public.admin_save_product(uuid, text, text, boolean) from public, anon, authenticated, service_role;
revoke execute on function public.admin_save_price(uuid, uuid, uuid, numeric, date, date) from public, anon, authenticated, service_role;
revoke execute on function public.admin_save_stock_item(uuid, text, boolean) from public, anon, authenticated, service_role;
revoke execute on function public.admin_save_holiday(uuid, date, text) from public, anon, authenticated, service_role;
revoke execute on function public.admin_delete_holiday(uuid) from public, anon, authenticated, service_role;
revoke execute on function public.price_for(uuid, uuid, date) from public, anon, authenticated, service_role;

grant execute on function public.admin_set_setting(text, jsonb) to authenticated;
grant execute on function public.admin_save_branch(uuid, uuid, text, boolean) to authenticated;
grant execute on function public.admin_save_district(uuid, uuid, text, boolean) to authenticated;
grant execute on function public.admin_rename_customer_type(text, text) to authenticated;
grant execute on function public.admin_save_product(uuid, text, text, boolean) to authenticated;
grant execute on function public.admin_save_price(uuid, uuid, uuid, numeric, date, date) to authenticated;
grant execute on function public.admin_save_stock_item(uuid, text, boolean) to authenticated;
grant execute on function public.admin_save_holiday(uuid, date, text) to authenticated;
grant execute on function public.admin_delete_holiday(uuid) to authenticated;
grant execute on function public.price_for(uuid, uuid, date) to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261022090000', 'master_data');

-- ================================ 20261022120000_plans ================================
-- Phase 5 addition (D-34, owner input 22 Oct 2026): each product (FTTA, FTTH, FTTB, LTE) has PLANS,
-- and the price belongs to the plan: monthly recharge + installation fee, with effective dates.
-- One price for all cities (owner). Replaces the product-level price list of 20261022090000_master_data
-- (no sale has used it yet). The 18 plans of the owner's price sheets are loaded, effective 22 Oct 2026.

-- ---------------------------------------------------------------------------
-- Remove the product-level price list
-- ---------------------------------------------------------------------------
drop function if exists public.price_for(uuid, uuid, date);
drop function if exists public.admin_save_price(uuid, uuid, uuid, numeric, date, date);
drop table if exists public.product_prices;
drop function if exists app.check_price_overlap();

-- ---------------------------------------------------------------------------
-- Plans
-- ---------------------------------------------------------------------------
create table public.plans (
  id             uuid primary key default gen_random_uuid(),
  product_id     uuid not null references public.products (id),
  name           text not null check (length(btrim(name)) between 2 and 60),
  download_mbps  int not null check (download_mbps between 1 and 100000),
  upload_mbps    int not null check (upload_mbps between 1 and 100000),
  data_allowance text not null default 'Unlimited' check (length(btrim(data_allowance)) between 1 and 40),
  is_active      boolean not null default true,
  sort_order     int not null default 0,
  created_at     timestamptz not null default now(),
  created_by     uuid,
  updated_at     timestamptz not null default now(),
  updated_by     uuid
);
create unique index plans_product_name on public.plans (product_id, lower(name));
create trigger plans_touch before update on public.plans for each row execute function app.touch_updated();
comment on table public.plans is 'Plans (packages) of each product, e.g. FTTH → SO-Home (D-34). A sale records product and plan.';

create table public.plan_prices (
  id                uuid primary key default gen_random_uuid(),
  plan_id           uuid not null references public.plans (id),
  recharge_amount   numeric(10, 2) not null check (recharge_amount > 0),
  installation_fee  numeric(10, 2) not null default 0 check (installation_fee >= 0),
  effective_from    date not null,
  effective_to      date,   -- null = open-ended
  created_at        timestamptz not null default now(),
  created_by        uuid,
  updated_at        timestamptz not null default now(),
  updated_by        uuid,
  constraint plan_price_dates_in_order check (effective_to is null or effective_to >= effective_from)
);
create index plan_prices_lookup on public.plan_prices (plan_id, effective_from);
create trigger plan_prices_touch before update on public.plan_prices for each row execute function app.touch_updated();
comment on table public.plan_prices is
  'Monthly recharge and installation fee per plan (USD), same in all cities, with effective dates (FR-CONF-05, D-34). Sales keep a snapshot (FR-CONF-03).';

-- No two prices for the same plan may cover the same day.
create or replace function app.check_plan_price_overlap()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtext('plan_prices:' || new.plan_id::text));
  if exists (
    select 1 from public.plan_prices p
    where p.id <> new.id
      and p.plan_id = new.plan_id
      and daterange(p.effective_from, p.effective_to, '[]') && daterange(new.effective_from, new.effective_to, '[]')
  ) then
    raise exception 'PRICE_OVERLAP' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function app.check_plan_price_overlap() from public;
create trigger plan_prices_no_overlap
  before insert or update on public.plan_prices
  for each row execute function app.check_plan_price_overlap();

-- ---------------------------------------------------------------------------
-- The owner's price sheets (22 Oct 2026). Names tidied with the owner's approval.
-- ---------------------------------------------------------------------------
with sheet (product, plan, recharge, download, upload, sort) as (
  values
    ('FTTA', 'SO-Premium',       150, 50, 50, 1),
    ('FTTA', 'SO-Seven Premium', 100, 40, 35, 2),
    ('FTTA', 'SO-Family',         60, 30, 30, 3),
    ('FTTA', 'SO-Lite',           35, 16, 16, 4),
    ('FTTA', 'SO-Ultra',          25,  9,  9, 5),
    ('FTTA', 'SO-Basic',          20,  6,  6, 6),
    ('FTTH', 'SO-Prime',          60, 40, 40, 1),
    ('FTTH', 'SO-Basic',          35, 35, 35, 2),
    ('FTTH', 'SO-Home',           25, 25, 25, 3),
    ('FTTH', 'SO-Home Basic',     20,  6,  6, 4),
    ('FTTB', 'FTTB-210',         210, 60, 60, 1),
    ('FTTB', 'FTTB-140',         140, 40, 40, 2),
    ('FTTB', 'FTTB-70',           70, 30, 30, 3),
    ('FTTB', 'FTTB-40',           40, 20, 20, 4),
    ('FTTB', 'FTTB-25',           25, 15, 15, 5),
    ('LTE',  'SO!-Premium',       40, 20, 20, 1),
    ('LTE',  'SO!-Family',        25, 15, 15, 2),
    ('LTE',  'SO!-Lite',          15,  8,  8, 3)
),
new_plans as (
  insert into public.plans (product_id, name, download_mbps, upload_mbps, sort_order)
  select p.id, s.plan, s.download, s.upload, s.sort
  from sheet s join public.products p on p.code = s.product
  returning id, product_id, name
)
insert into public.plan_prices (plan_id, recharge_amount, installation_fee, effective_from)
select n.id, s.recharge, 0, date '2026-10-22'
from new_plans n
join public.products p on p.id = n.product_id
join sheet s on s.product = p.code and s.plan = n.name;

-- ---------------------------------------------------------------------------
-- Functions (prices.manage)
-- ---------------------------------------------------------------------------
create or replace function public.admin_save_plan(
  p_id uuid,
  p_product uuid,
  p_name text,
  p_download_mbps int,
  p_upload_mbps int,
  p_data_allowance text,
  p_active boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not app.has_permission('prices.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_id is null and not exists (select 1 from public.products where id = p_product and is_active) then
    raise exception 'PRODUCT_INACTIVE';
  end if;
  begin
    if p_id is null then
      insert into public.plans (product_id, name, download_mbps, upload_mbps, data_allowance, is_active, sort_order, created_by)
      values (p_product, btrim(p_name), p_download_mbps, p_upload_mbps, coalesce(nullif(btrim(p_data_allowance), ''), 'Unlimited'),
              coalesce(p_active, true), (select coalesce(max(sort_order), 0) + 1 from public.plans where product_id = p_product), auth.uid())
      returning id into v_id;
      perform app.log_activity('plans.create', 'plans', v_id);
    else
      -- The product of an existing plan never changes (sales point to the plan).
      update public.plans
         set name = btrim(p_name), download_mbps = p_download_mbps, upload_mbps = p_upload_mbps,
             data_allowance = coalesce(nullif(btrim(p_data_allowance), ''), 'Unlimited'), is_active = coalesce(p_active, true)
       where id = p_id returning id into v_id;
      if v_id is null then raise exception 'NOT_FOUND'; end if;
      perform app.log_activity('plans.update', 'plans', v_id);
    end if;
  exception
    when unique_violation then raise exception 'NAME_TAKEN';
    when check_violation then raise exception 'INVALID_PLAN';
  end;
  return v_id;
end;
$$;

create or replace function public.admin_save_plan_price(
  p_id uuid,
  p_plan uuid,
  p_recharge numeric,
  p_installation numeric,
  p_effective_from date,
  p_effective_to date
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not app.has_permission('prices.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_id is null and not exists (
    select 1 from public.plans pl join public.products pr on pr.id = pl.product_id
    where pl.id = p_plan and pl.is_active and pr.is_active
  ) then
    raise exception 'PLAN_INACTIVE';
  end if;
  if p_recharge is null or p_recharge <= 0 or p_recharge <> round(p_recharge, 2)
     or p_installation is null or p_installation < 0 or p_installation <> round(p_installation, 2) then
    raise exception 'INVALID_PRICE';
  end if;
  if p_effective_from is null or (p_effective_to is not null and p_effective_to < p_effective_from) then
    raise exception 'INVALID_DATES';
  end if;
  if p_id is null then
    insert into public.plan_prices (plan_id, recharge_amount, installation_fee, effective_from, effective_to, created_by)
    values (p_plan, p_recharge, p_installation, p_effective_from, p_effective_to, auth.uid())
    returning id into v_id;
    perform app.log_activity('plan_prices.create', 'plan_prices', v_id);
  else
    update public.plan_prices
       set plan_id = p_plan, recharge_amount = p_recharge, installation_fee = p_installation,
           effective_from = p_effective_from, effective_to = p_effective_to
     where id = p_id returning id into v_id;
    if v_id is null then raise exception 'NOT_FOUND'; end if;
    perform app.log_activity('plan_prices.update', 'plan_prices', v_id);
  end if;
  return v_id;
end;
$$;

-- Price of a plan on a date (default: today in EAT). SECURITY INVOKER: RLS applies (active users only).
-- No row when no price applies. Used by sales in Phase 7 for the price snapshot.
create or replace function public.plan_price(p_plan uuid, p_on date default null)
returns table (recharge_amount numeric, installation_fee numeric)
language sql
stable
set search_path = ''
as $$
  select p.recharge_amount, p.installation_fee
  from public.plan_prices p
  where p.plan_id = p_plan
    and daterange(p.effective_from, p.effective_to, '[]') @> coalesce(p_on, (now() at time zone 'Africa/Mogadishu')::date)
  limit 1
$$;

-- ---------------------------------------------------------------------------
-- RLS, history, grants
-- ---------------------------------------------------------------------------
alter table public.plans enable row level security;
alter table public.plan_prices enable row level security;
revoke all on public.plans, public.plan_prices from anon, authenticated;
grant select on public.plans, public.plan_prices to authenticated;
create policy plans_read on public.plans for select to authenticated using (app.is_active_user());
create policy plan_prices_read on public.plan_prices for select to authenticated using (app.is_active_user());

select app.enable_change_log('public.plans');
select app.enable_change_log('public.plan_prices');

revoke execute on function public.admin_save_plan(uuid, uuid, text, int, int, text, boolean) from public, anon, authenticated, service_role;
revoke execute on function public.admin_save_plan_price(uuid, uuid, numeric, numeric, date, date) from public, anon, authenticated, service_role;
revoke execute on function public.plan_price(uuid, date) from public, anon, authenticated, service_role;
grant execute on function public.admin_save_plan(uuid, uuid, text, int, int, text, boolean) to authenticated;
grant execute on function public.admin_save_plan_price(uuid, uuid, numeric, numeric, date, date) to authenticated;
grant execute on function public.plan_price(uuid, date) to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261022120000', 'plans');

-- ================================ 20261022150000_stock ================================
-- Phase 6 — Stock ledger and team custody (SDD §12, BRD §6.12; owner decision D-35, 22 Oct 2026)
--
-- D-35 replaces serial tracking (D-12): stock is counted by QUANTITY per item (WiFi Router, PDCOM, CALIX).
--  * Locations: Central Store, Central Store — faulty, and one stock per TEAM (held by its Team Leader /
--    Supervisor). Agents hold no stock of their own; branches hold none (D-31).
--  * Receive (Stock Officer) → Central. Send (Stock Officer) Central → team: the stock is in transit until
--    the team's Team Leader / Supervisor (or Super Admin) accepts it.
--  * Each sale by a member of the team deducts the items the agent picked from the team's accepted stock
--    (app.issue_stock, called by sales in Phase 7). Never below zero.
--  * Returns are recorded by the Stock Officer only (team or customer → Central, or the faulty store).
--  * Adjustments: requested by the Stock Officer, approved by Super Admin (never by the requester).
--  * stock_movements is the append-only ledger; balances are always computed from it (no balance column).
--  * Every decrease takes a transaction lock on (location, item), so two deductions cannot overdraw.

update public.stock_items set is_serialized = false;
comment on column public.stock_items.is_serialized is 'Always false since D-35: stock is counted by quantity, no serial numbers.';

update public.permissions set description = 'Send stock to teams and record returns' where key = 'stock.transfer';
update public.permissions set description = 'Accept stock delivered to your team' where key = 'stock.acknowledge';

-- ---------------------------------------------------------------------------
-- Locations
-- ---------------------------------------------------------------------------
create table public.stock_locations (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null check (kind in ('central', 'faulty', 'team')),
  team_id    uuid unique references public.teams (id),
  created_at timestamptz not null default now(),
  constraint team_location_has_team check ((kind = 'team') = (team_id is not null))
);
create unique index stock_locations_one_central on public.stock_locations (kind) where kind in ('central', 'faulty');
comment on table public.stock_locations is 'Central Store, its faulty store, and one stock per team (D-35). Names come from the team.';

insert into public.stock_locations (kind) values ('central'), ('faulty');
insert into public.stock_locations (kind, team_id) select 'team', id from public.teams;

create or replace function app.create_team_stock_location()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.stock_locations (kind, team_id) values ('team', new.id) on conflict (team_id) do nothing;
  return new;
end;
$$;
revoke execute on function app.create_team_stock_location() from public;
create trigger teams_stock_location after insert on public.teams for each row execute function app.create_team_stock_location();

create or replace function app.location_of(p_kind text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from public.stock_locations where kind = p_kind and kind in ('central', 'faulty')
$$;

-- ---------------------------------------------------------------------------
-- The ledger (append-only)
-- ---------------------------------------------------------------------------
create table public.stock_movements (
  id               uuid primary key default gen_random_uuid(),
  movement_type    text not null check (movement_type in ('receipt', 'transfer_out', 'transfer_in', 'issue', 'return', 'adjustment')),
  item_id          uuid not null references public.stock_items (id),
  quantity         int not null check (quantity > 0),
  from_location_id uuid references public.stock_locations (id),
  to_location_id   uuid references public.stock_locations (id),
  ref_type         text check (ref_type in ('receipt', 'transfer', 'sale', 'switch', 'refund', 'return', 'adjustment')),
  ref_id           uuid,
  reason           text check (reason is null or length(reason) <= 500),
  actor_id         uuid,
  approved_by      uuid,
  occurred_at      timestamptz not null default now(),
  constraint movement_has_location check (from_location_id is not null or to_location_id is not null)
);
create index stock_movements_from_idx on public.stock_movements (from_location_id, item_id);
create index stock_movements_to_idx on public.stock_movements (to_location_id, item_id);
create index stock_movements_ref_idx on public.stock_movements (ref_type, ref_id);
create index stock_movements_time_idx on public.stock_movements (occurred_at);
comment on table public.stock_movements is
  'Append-only stock ledger (FR-STK-06). A transfer_out leaves the sender at once; the receiver counts it only at transfer_in (acceptance).';

create trigger stock_movements_append_only
  before update or delete on public.stock_movements
  for each row execute function app.prevent_change();

-- Quantity that counts at a location: in = receipt / transfer_in / return / adjustment (to);
-- out = transfer_out / issue / return / adjustment (from). transfer_out's destination is "in transit".
create or replace function app.location_balance(p_location uuid, p_item uuid)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(case
           when m.to_location_id = p_location and m.movement_type <> 'transfer_out' then m.quantity
           when m.from_location_id = p_location then -m.quantity
           else 0 end), 0)::int
  from public.stock_movements m
  where m.item_id = p_item and (m.to_location_id = p_location or m.from_location_id = p_location)
$$;

-- Write one movement. Decreases lock (location, item) for the rest of the transaction and refuse to go
-- below zero (FR-STK-05). Only the functions below call this.
create or replace function app.record_movement(
  p_type text, p_item uuid, p_quantity int, p_from uuid, p_to uuid,
  p_ref_type text, p_ref_id uuid, p_reason text default null, p_approved_by uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_quantity is null or p_quantity <= 0 then raise exception 'INVALID_QUANTITY'; end if;
  if not exists (select 1 from public.stock_items where id = p_item) then raise exception 'UNKNOWN_ITEM'; end if;
  if p_from is not null then
    perform pg_advisory_xact_lock(hashtext('stock:' || p_from::text || ':' || p_item::text));
    if app.location_balance(p_from, p_item) < p_quantity then
      raise exception 'INSUFFICIENT_STOCK' using errcode = 'P0001';
    end if;
  end if;
  insert into public.stock_movements (movement_type, item_id, quantity, from_location_id, to_location_id, ref_type, ref_id, reason, actor_id, approved_by)
  values (p_type, p_item, p_quantity, p_from, p_to, p_ref_type, p_ref_id, nullif(btrim(p_reason), ''), auth.uid(), p_approved_by)
  returning id into v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Deliveries to teams
-- ---------------------------------------------------------------------------
create table public.stock_transfers (
  id              uuid primary key default gen_random_uuid(),
  to_location_id  uuid not null references public.stock_locations (id),
  status          text not null default 'sent' check (status in ('sent', 'accepted', 'cancelled')),
  note            text check (note is null or length(note) <= 500),
  sent_by         uuid,
  sent_at         timestamptz not null default now(),
  decided_by      uuid,
  decided_at      timestamptz
);
create index stock_transfers_to_idx on public.stock_transfers (to_location_id, status);
comment on table public.stock_transfers is 'Stock sent from Central to a team; counts for the team only after acceptance (FR-STK-08, D-35).';

create table public.stock_transfer_lines (
  transfer_id uuid not null references public.stock_transfers (id),
  item_id     uuid not null references public.stock_items (id),
  quantity    int not null check (quantity > 0),
  primary key (transfer_id, item_id)
);
create trigger stock_transfer_lines_append_only
  before update or delete on public.stock_transfer_lines
  for each row execute function app.prevent_change();

-- ---------------------------------------------------------------------------
-- Adjustments (Stock Officer requests, Super Admin approves)
-- ---------------------------------------------------------------------------
create table public.stock_adjustments (
  id              uuid primary key default gen_random_uuid(),
  location_id     uuid not null references public.stock_locations (id),
  item_id         uuid not null references public.stock_items (id),
  quantity_change int not null check (quantity_change <> 0 and abs(quantity_change) <= 100000),
  reason          text not null check (length(btrim(reason)) between 3 and 500),
  status          text not null default 'requested' check (status in ('requested', 'approved', 'rejected')),
  requested_by    uuid,
  requested_at    timestamptz not null default now(),
  decided_by      uuid,
  decided_at      timestamptz,
  decision_note   text check (decision_note is null or length(decision_note) <= 500)
);
create index stock_adjustments_status_idx on public.stock_adjustments (status, requested_at);
comment on table public.stock_adjustments is 'Corrections such as lost or damaged stock: reason required, Super Admin approval (FR-STK-07).';

-- ---------------------------------------------------------------------------
-- Who may see a location (RLS helper)
--   stock.read at "all": every location · "city": teams of the caller's city · "team"/"own": the team the
--   caller leads or belongs to (agents see their team's stock, since their sales deduct from it).
-- ---------------------------------------------------------------------------
create or replace function app.can_read_location(p_location uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case app.permission_scope('stock.read')
    when 'all' then true
    when 'city' then exists (
      select 1 from public.stock_locations l join public.teams t on t.id = l.team_id
      join public.user_profiles me on me.id = auth.uid()
      where l.id = p_location and me.city_id is not null and t.city_id = me.city_id)
    when 'team' then exists (
      select 1 from public.stock_locations l join public.teams t on t.id = l.team_id
      where l.id = p_location
        and (t.team_leader_id = auth.uid() or exists (select 1 from public.team_members tm where tm.team_id = t.id and tm.user_id = auth.uid())))
    when 'own' then exists (
      select 1 from public.stock_locations l join public.teams t on t.id = l.team_id
      where l.id = p_location
        and (t.team_leader_id = auth.uid() or exists (select 1 from public.team_members tm where tm.team_id = t.id and tm.user_id = auth.uid())))
    else false
  end
$$;

-- The team stock a user's sales deduct from (their team, or the team they lead). Null when none.
create or replace function app.team_location_of(p_user uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select l.id
  from public.stock_locations l
  join public.teams t on t.id = l.team_id and t.is_active
  where t.id = coalesce(
    (select tm.team_id from public.team_members tm where tm.user_id = p_user),
    (select t2.id from public.teams t2 where t2.team_leader_id = p_user and t2.is_active order by t2.created_at limit 1))
$$;

-- ---------------------------------------------------------------------------
-- Operations (API). Each checks its permission, validates, writes the ledger and the activity log.
-- p_lines: [{"item_id": "...", "quantity": 3}, ...] — one line per item.
-- ---------------------------------------------------------------------------
create or replace function app.read_lines(p_lines jsonb)
returns table (item_id uuid, quantity int)
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 20 then
    raise exception 'INVALID_LINES';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_lines) e
    where jsonb_typeof(e -> 'quantity') <> 'number' or (e ->> 'quantity')::numeric <> trunc((e ->> 'quantity')::numeric)
       or (e ->> 'quantity')::numeric not between 1 and 100000 or (e ->> 'item_id') is null
  ) then
    raise exception 'INVALID_QUANTITY';
  end if;
  if (select count(distinct e ->> 'item_id') from jsonb_array_elements(p_lines) e) <> jsonb_array_length(p_lines) then
    raise exception 'DUPLICATE_ITEM';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_lines) e
    where not exists (select 1 from public.stock_items i where i.id::text = e ->> 'item_id' and i.is_active)
  ) then
    raise exception 'UNKNOWN_ITEM';
  end if;
  return query select (e ->> 'item_id')::uuid, (e ->> 'quantity')::int from jsonb_array_elements(p_lines) e;
end;
$$;

-- Receive into Central (stock.receive).
create or replace function public.stock_receive(p_lines jsonb, p_note text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ref uuid := gen_random_uuid();
  v_line record;
begin
  if not app.has_permission('stock.receive') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  for v_line in select * from app.read_lines(p_lines) loop
    perform app.record_movement('receipt', v_line.item_id, v_line.quantity, null, app.location_of('central'), 'receipt', v_ref, p_note);
  end loop;
  perform app.log_activity('stock.receive', 'stock_movements', v_ref, jsonb_build_object('lines', p_lines));
  return v_ref;
end;
$$;

-- Send from Central to a team (stock.transfer). Leaves Central at once; the team counts it on acceptance.
create or replace function public.stock_send(p_team uuid, p_lines jsonb, p_note text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_to uuid;
  v_id uuid;
  v_line record;
begin
  if not app.has_permission('stock.transfer') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select l.id into v_to from public.stock_locations l join public.teams t on t.id = l.team_id where t.id = p_team and t.is_active;
  if v_to is null then raise exception 'TEAM_NOT_FOUND'; end if;

  insert into public.stock_transfers (to_location_id, note, sent_by) values (v_to, nullif(btrim(p_note), ''), auth.uid())
  returning id into v_id;
  for v_line in select * from app.read_lines(p_lines) loop
    insert into public.stock_transfer_lines (transfer_id, item_id, quantity) values (v_id, v_line.item_id, v_line.quantity);
    perform app.record_movement('transfer_out', v_line.item_id, v_line.quantity, app.location_of('central'), v_to, 'transfer', v_id);
  end loop;
  perform app.log_activity('stock.send', 'stock_transfers', v_id);
  return v_id;
end;
$$;

-- Accept a delivery: the receiving team's Team Leader / Supervisor (stock.acknowledge), or Super Admin.
create or replace function public.stock_accept(p_transfer uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_transfer public.stock_transfers;
  v_line record;
begin
  select * into v_transfer from public.stock_transfers where id = p_transfer for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if not (
    (app.is_active_user() and app.is_super_admin(auth.uid()))
    or (app.has_permission('stock.acknowledge') and exists (
      select 1 from public.stock_locations l join public.teams t on t.id = l.team_id
      where l.id = v_transfer.to_location_id and t.team_leader_id = auth.uid()))
  ) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if v_transfer.status <> 'sent' then raise exception 'ALREADY_DECIDED'; end if;

  for v_line in select item_id, quantity from public.stock_transfer_lines where transfer_id = p_transfer loop
    perform app.record_movement('transfer_in', v_line.item_id, v_line.quantity, null, v_transfer.to_location_id, 'transfer', p_transfer);
  end loop;
  update public.stock_transfers set status = 'accepted', decided_by = auth.uid(), decided_at = now() where id = p_transfer;
  perform app.log_activity('stock.accept', 'stock_transfers', p_transfer);
end;
$$;

-- Cancel a delivery not yet accepted (stock.transfer): the stock goes back to Central.
create or replace function public.stock_cancel(p_transfer uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_transfer public.stock_transfers;
  v_line record;
begin
  if not app.has_permission('stock.transfer') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_reason is null or length(btrim(p_reason)) < 3 then raise exception 'REASON_REQUIRED'; end if;
  select * into v_transfer from public.stock_transfers where id = p_transfer for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_transfer.status <> 'sent' then raise exception 'ALREADY_DECIDED'; end if;

  for v_line in select item_id, quantity from public.stock_transfer_lines where transfer_id = p_transfer loop
    perform app.record_movement('transfer_in', v_line.item_id, v_line.quantity, null, app.location_of('central'), 'transfer', p_transfer, p_reason);
  end loop;
  update public.stock_transfers set status = 'cancelled', decided_by = auth.uid(), decided_at = now() where id = p_transfer;
  perform app.log_activity('stock.cancel', 'stock_transfers', p_transfer, jsonb_build_object('reason', p_reason));
end;
$$;

-- Return (Stock Officer only, stock.transfer): from a team, or from a customer (p_team null), to Central
-- or — when faulty — to the faulty store. Reason codes: faulty, refund, switch, retention_rejected, other.
create or replace function public.stock_return(
  p_team uuid, p_item uuid, p_quantity int, p_reason_code text, p_note text default null, p_faulty boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from uuid;
  v_ref uuid := gen_random_uuid();
begin
  if not app.has_permission('stock.transfer') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_reason_code is null or p_reason_code not in ('faulty', 'refund', 'switch', 'retention_rejected', 'other') then
    raise exception 'REASON_REQUIRED';
  end if;
  if p_reason_code = 'other' and (p_note is null or length(btrim(p_note)) < 3) then raise exception 'REASON_REQUIRED'; end if;
  if p_team is not null then
    select l.id into v_from from public.stock_locations l where l.team_id = p_team;
    if v_from is null then raise exception 'TEAM_NOT_FOUND'; end if;
  end if;
  perform app.record_movement('return', p_item, p_quantity, v_from,
    app.location_of(case when coalesce(p_faulty, false) or p_reason_code = 'faulty' then 'faulty' else 'central' end),
    'return', v_ref, p_reason_code || coalesce(': ' || nullif(btrim(p_note), ''), ''));
  perform app.log_activity('stock.return', 'stock_movements', v_ref, jsonb_build_object('reason', p_reason_code, 'from_team', p_team));
  return v_ref;
end;
$$;

create or replace function public.stock_request_adjustment(p_location uuid, p_item uuid, p_change int, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not app.has_permission('stock.adjust.request') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.stock_locations where id = p_location) then raise exception 'NOT_FOUND'; end if;
  if not exists (select 1 from public.stock_items where id = p_item) then raise exception 'UNKNOWN_ITEM'; end if;
  if p_change is null or p_change = 0 then raise exception 'INVALID_QUANTITY'; end if;
  if p_reason is null or length(btrim(p_reason)) < 3 then raise exception 'REASON_REQUIRED'; end if;
  insert into public.stock_adjustments (location_id, item_id, quantity_change, reason, requested_by)
  values (p_location, p_item, p_change, btrim(p_reason), auth.uid()) returning id into v_id;
  perform app.log_activity('stock.adjust_request', 'stock_adjustments', v_id);
  return v_id;
end;
$$;

-- Approve or reject (stock.adjust.approve). Nobody decides their own request.
create or replace function public.stock_decide_adjustment(p_id uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_adj public.stock_adjustments;
begin
  if not app.has_permission('stock.adjust.approve') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select * into v_adj from public.stock_adjustments where id = p_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_adj.status <> 'requested' then raise exception 'ALREADY_DECIDED'; end if;
  if v_adj.requested_by = auth.uid() then raise exception 'SELF_APPROVAL'; end if;
  if p_approve then
    if v_adj.quantity_change > 0 then
      perform app.record_movement('adjustment', v_adj.item_id, v_adj.quantity_change, null, v_adj.location_id, 'adjustment', p_id, v_adj.reason, auth.uid());
    else
      perform app.record_movement('adjustment', v_adj.item_id, -v_adj.quantity_change, v_adj.location_id, null, 'adjustment', p_id, v_adj.reason, auth.uid());
    end if;
  end if;
  update public.stock_adjustments
     set status = case when p_approve then 'approved' else 'rejected' end,
         decided_by = auth.uid(), decided_at = now(), decision_note = nullif(btrim(p_note), '')
   where id = p_id;
  perform app.log_activity(case when p_approve then 'stock.adjust_approve' else 'stock.adjust_reject' end, 'stock_adjustments', p_id);
end;
$$;

-- Issue to a customer (internal: called by the sale / switch functions of Phases 7–8, never by the API).
-- Deducts from the seller's team stock; refuses when the seller has no team or the stock is short.
create or replace function app.issue_stock(p_seller uuid, p_lines jsonb, p_ref_type text, p_ref_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from uuid := app.team_location_of(p_seller);
  v_line record;
begin
  if v_from is null then raise exception 'NO_TEAM_STOCK'; end if;
  for v_line in select * from app.read_lines(p_lines) loop
    perform app.record_movement('issue', v_line.item_id, v_line.quantity, v_from, null, p_ref_type, p_ref_id);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Report: per location and item, for a period (EAT dates): opening, in/out by type, closing; plus stock in
-- transit to the location. SECURITY INVOKER: RLS limits it to the locations the caller may see.
-- ---------------------------------------------------------------------------
create or replace function public.stock_report(p_from date, p_to date)
returns table (
  location_id uuid, item_id uuid,
  opening int, received int, transferred_in int, transferred_out int, issued int,
  returned_in int, returned_out int, adjusted int, closing int, in_transit int
)
language sql
stable
set search_path = ''
as $$
  with bounds as (
    select (p_from::timestamp at time zone 'Africa/Mogadishu') as t0,
           ((p_to + 1)::timestamp at time zone 'Africa/Mogadishu') as t1
  ),
  legs as (
    -- each movement seen from each location it touches; sign = effect on that location
    select m.to_location_id as loc, m.item_id, m.movement_type, m.quantity as qty, m.occurred_at
    from public.stock_movements m where m.to_location_id is not null and m.movement_type <> 'transfer_out'
    union all
    select m.from_location_id, m.item_id, m.movement_type, -m.quantity, m.occurred_at
    from public.stock_movements m where m.from_location_id is not null
  ),
  per as (
    select l.loc, l.item_id,
      coalesce(sum(l.qty) filter (where l.occurred_at < b.t0), 0) as opening,
      coalesce(sum(l.qty) filter (where l.occurred_at >= b.t0 and l.occurred_at < b.t1 and l.movement_type = 'receipt'), 0) as received,
      coalesce(sum(l.qty) filter (where l.occurred_at >= b.t0 and l.occurred_at < b.t1 and l.movement_type = 'transfer_in'), 0) as transferred_in,
      coalesce(-sum(l.qty) filter (where l.occurred_at >= b.t0 and l.occurred_at < b.t1 and l.movement_type = 'transfer_out'), 0) as transferred_out,
      coalesce(-sum(l.qty) filter (where l.occurred_at >= b.t0 and l.occurred_at < b.t1 and l.movement_type = 'issue'), 0) as issued,
      coalesce(sum(l.qty) filter (where l.occurred_at >= b.t0 and l.occurred_at < b.t1 and l.movement_type = 'return' and l.qty > 0), 0) as returned_in,
      coalesce(-sum(l.qty) filter (where l.occurred_at >= b.t0 and l.occurred_at < b.t1 and l.movement_type = 'return' and l.qty < 0), 0) as returned_out,
      coalesce(sum(l.qty) filter (where l.occurred_at >= b.t0 and l.occurred_at < b.t1 and l.movement_type = 'adjustment'), 0) as adjusted,
      coalesce(sum(l.qty) filter (where l.occurred_at < b.t1), 0) as closing
    from legs l cross join bounds b
    group by l.loc, l.item_id
  ),
  transit as (
    select t.to_location_id as loc, tl.item_id, sum(tl.quantity) as qty
    from public.stock_transfers t join public.stock_transfer_lines tl on tl.transfer_id = t.id
    where t.status = 'sent'
    group by t.to_location_id, tl.item_id
  )
  select coalesce(p.loc, tr.loc), coalesce(p.item_id, tr.item_id),
         coalesce(p.opening, 0)::int, coalesce(p.received, 0)::int, coalesce(p.transferred_in, 0)::int,
         coalesce(p.transferred_out, 0)::int, coalesce(p.issued, 0)::int, coalesce(p.returned_in, 0)::int,
         coalesce(p.returned_out, 0)::int, coalesce(p.adjusted, 0)::int, coalesce(p.closing, 0)::int,
         coalesce(tr.qty, 0)::int
  from per p full join transit tr on tr.loc = p.loc and tr.item_id = p.item_id
  where app.can_read_location(coalesce(p.loc, tr.loc))
$$;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.stock_locations enable row level security;
alter table public.stock_movements enable row level security;
alter table public.stock_transfers enable row level security;
alter table public.stock_transfer_lines enable row level security;
alter table public.stock_adjustments enable row level security;

revoke all on public.stock_locations, public.stock_movements, public.stock_transfers, public.stock_transfer_lines,
  public.stock_adjustments from anon, authenticated;
grant select on public.stock_locations, public.stock_movements, public.stock_transfers, public.stock_transfer_lines,
  public.stock_adjustments to authenticated;

create policy stock_locations_read on public.stock_locations for select to authenticated using (app.is_active_user());
create policy stock_movements_read on public.stock_movements for select to authenticated
  using (app.can_read_location(from_location_id) or app.can_read_location(to_location_id));
create policy stock_transfers_read on public.stock_transfers for select to authenticated
  using (app.can_read_location(to_location_id) or app.has_permission('stock.transfer'));
create policy stock_transfer_lines_read on public.stock_transfer_lines for select to authenticated
  using (exists (select 1 from public.stock_transfers t where t.id = transfer_id));
create policy stock_adjustments_read on public.stock_adjustments for select to authenticated
  using (app.can_read_location(location_id) or app.has_permission('stock.adjust.request') or app.has_permission('stock.adjust.approve'));

select app.enable_change_log('public.stock_locations');
select app.enable_change_log('public.stock_movements');
select app.enable_change_log('public.stock_transfers');
select app.enable_change_log('public.stock_transfer_lines', 'transfer_id');
select app.enable_change_log('public.stock_adjustments');

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke execute on function app.location_of(text), app.location_balance(uuid, uuid),
  app.record_movement(text, uuid, int, uuid, uuid, text, uuid, text, uuid), app.can_read_location(uuid),
  app.team_location_of(uuid), app.read_lines(jsonb), app.issue_stock(uuid, jsonb, text, uuid) from public;
grant execute on function app.can_read_location(uuid) to authenticated;

revoke execute on function public.stock_receive(jsonb, text) from public, anon, authenticated, service_role;
revoke execute on function public.stock_send(uuid, jsonb, text) from public, anon, authenticated, service_role;
revoke execute on function public.stock_accept(uuid) from public, anon, authenticated, service_role;
revoke execute on function public.stock_cancel(uuid, text) from public, anon, authenticated, service_role;
revoke execute on function public.stock_return(uuid, uuid, int, text, text, boolean) from public, anon, authenticated, service_role;
revoke execute on function public.stock_request_adjustment(uuid, uuid, int, text) from public, anon, authenticated, service_role;
revoke execute on function public.stock_decide_adjustment(uuid, boolean, text) from public, anon, authenticated, service_role;
revoke execute on function public.stock_report(date, date) from public, anon, authenticated, service_role;

grant execute on function public.stock_receive(jsonb, text) to authenticated;
grant execute on function public.stock_send(uuid, jsonb, text) to authenticated;
grant execute on function public.stock_accept(uuid) to authenticated;
grant execute on function public.stock_cancel(uuid, text) to authenticated;
grant execute on function public.stock_return(uuid, uuid, int, text, text, boolean) to authenticated;
grant execute on function public.stock_request_adjustment(uuid, uuid, int, text) to authenticated;
grant execute on function public.stock_decide_adjustment(uuid, boolean, text) to authenticated;
grant execute on function public.stock_report(date, date) to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261022150000', 'stock');

-- ================================ 20261022170000_stock_supervisors ================================
-- Phase 6 addition (owner, 22 Oct 2026): stock is issued to an Outdoor Supervisor (the Team Leader of a
-- team), not to "a team". The Stock Officer has no right to read the user list, so this function returns
-- only what stock work needs: each active team with its Supervisor's name.

create or replace function public.stock_supervisors()
returns table (team_id uuid, team_name text, location_id uuid, supervisor_id uuid, supervisor_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select t.id, t.name, l.id, t.team_leader_id, p.full_name
  from public.teams t
  join public.stock_locations l on l.team_id = t.id
  left join public.user_profiles p on p.id = t.team_leader_id
  where t.is_active
    -- Stock Officers see every Supervisor; others only the teams whose stock they may read.
    and (app.has_permission('stock.receive') or app.has_permission('stock.transfer') or app.can_read_location(l.id))
  order by p.full_name nulls last, t.name
$$;

revoke execute on function public.stock_supervisors() from public, anon, authenticated, service_role;
grant execute on function public.stock_supervisors() to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261022170000', 'stock_supervisors');

-- ================================ 20261024090000_sales ================================
-- Phase 7 — Sales registration (BRD §6.4, §6.11, §7, §8; SDD §10.1, 10.2, 10.6, 11.1; D-01, D-02, D-09, D-14,
-- D-30, D-31, D-34, D-35, D-36)
--
--  * customers + customer_identifiers: phone (E.164) and Index (8 digits) are each unique across ALL customers,
--    current and former values (BR-01). Changing one is a Super Admin action with a reason; the old value stays
--    reserved (FR-SALE-16).
--  * sales + sale_items: one row per sale (1 unit). Agent from the session; sale time and month from the database
--    clock in EAT (D-30); price from the plan's price in force (D-34); stock deducted from the seller's team in the
--    same transaction (D-35); idempotent on client_request_id (FR-SALE-15).
--  * public.create_sale is the only way to write a sale. Duplicates (DUP_PHONE, DUP_INDEX, IDENTITY_CONFLICT,
--    SAME_MONTH) record a durable audit event and RETURN a result instead of raising, so the event commits even
--    though no sale is created (SDD §11.1). Races are caught by unique indexes inside a sub-transaction.
--  * D-36 (owner, 24 Oct 2026): Retention names may differ slightly (close match); months paid 1–12;
--    amount = recharge × months + installation fee; free month = any plan, months fixed at 2, 2 × recharge must be
--    at least the free-month amount setting ($50).

-- ---------------------------------------------------------------------------
-- Name matching (D-36): ignore capitals, spaces and punctuation; allow small spelling differences.
-- ---------------------------------------------------------------------------
create or replace function app.normalize_name(p_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select btrim(regexp_replace(regexp_replace(lower(coalesce(p_name, '')), '[^[:alpha:]]+', ' ', 'g'), '\s+', ' ', 'g'))
$$;

create or replace function app.levenshtein(a text, b text)
returns int
language plpgsql
immutable
set search_path = ''
as $$
declare
  la int := length(a);
  lb int := length(b);
  prev int[];
  cur int[];
  i int;
  j int;
begin
  if la = 0 then return lb; end if;
  if lb = 0 then return la; end if;
  prev := array(select generate_series(0, lb));
  for i in 1..la loop
    cur := array[i];
    for j in 1..lb loop
      cur := cur || least(
        cur[j] + 1,
        prev[j + 1] + 1,
        prev[j] + case when substr(a, i, 1) = substr(b, j, 1) then 0 else 1 end);
    end loop;
    prev := cur;
  end loop;
  return prev[lb + 1];
end;
$$;

-- True when two names are the same person by D-36: equal after normalising, equal without spaces
-- ("Abdi Rahman" = "Abdirahman"), equal with words in any order, or within a small edit distance
-- (up to 1 change, or 1 per 5 letters: "Mohamed" ≈ "Mohammed"). Clearly different names do not match.
create or replace function app.names_match(a text, b text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  na text := app.normalize_name(a);
  nb text := app.normalize_name(b);
  ca text := replace(na, ' ', '');
  cb text := replace(nb, ' ', '');
  sa text := (select string_agg(w, '' order by w) from unnest(string_to_array(na, ' ')) w);
  sb text := (select string_agg(w, '' order by w) from unnest(string_to_array(nb, ' ')) w);
  allowed int := greatest(1, greatest(length(ca), length(cb)) / 5);
begin
  if ca = '' or cb = '' then return false; end if;
  if ca = cb or sa = sb then return true; end if;
  return app.levenshtein(ca, cb) <= allowed or app.levenshtein(sa, sb) <= allowed;
end;
$$;

-- ---------------------------------------------------------------------------
-- Customers
-- ---------------------------------------------------------------------------
create table public.customers (
  id          uuid primary key default gen_random_uuid(),
  full_name   text not null check (length(btrim(full_name)) between 2 and 120),
  city_id     uuid not null references public.cities (id),
  district_id uuid references public.districts (id),
  area_text   text check (area_text is null or length(area_text) <= 100),
  created_by  uuid not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid
);
create trigger customers_touch before update on public.customers for each row execute function app.touch_updated();
comment on table public.customers is 'One row per real customer (D-01). Identity = phone and Index in customer_identifiers.';

create table public.customer_identifiers (
  id           uuid primary key default gen_random_uuid(),
  customer_id  uuid not null references public.customers (id),
  kind         text not null check (kind in ('phone', 'index')),
  value        text not null,
  is_current   boolean not null default true,
  created_at   timestamptz not null default now(),
  created_by   uuid,
  replaced_at  timestamptz,
  replaced_by  uuid,
  replace_reason text check (replace_reason is null or length(replace_reason) <= 500),
  constraint identifier_format check (
    (kind = 'phone' and value ~ '^\+252[1-9][0-9]{6,8}$') or (kind = 'index' and value ~ '^[0-9]{8}$')),
  constraint identifier_unique unique (kind, value)
);
create unique index customer_identifiers_one_current on public.customer_identifiers (customer_id, kind) where is_current;
comment on table public.customer_identifiers is
  'Phones and Index Numbers, current and former. Each value is unique for ever (BR-01): an old value stays reserved.';

-- ---------------------------------------------------------------------------
-- Sales
-- ---------------------------------------------------------------------------
create table public.sales (
  id                uuid primary key default gen_random_uuid(),
  client_request_id uuid not null,
  customer_id       uuid not null references public.customers (id),
  customer_name     text not null,                       -- as typed on this sale (evidence)
  agent_id          uuid not null references public.user_profiles (id),
  team_id           uuid references public.teams (id),
  customer_type     text not null references public.customer_types (code),
  product_id        uuid not null references public.products (id),
  plan_id           uuid not null references public.plans (id),
  plan_price_id     uuid not null references public.plan_prices (id),
  unit_price        numeric(10, 2) not null check (unit_price > 0),       -- recharge snapshot (FR-CONF-03)
  installation_fee  numeric(10, 2) not null check (installation_fee >= 0),
  months_paid       int not null check (months_paid between 1 and 12),
  free_month        boolean not null default false,
  amount_collected  numeric(10, 2) not null check (amount_collected > 0),
  city_id           uuid not null references public.cities (id),
  district_id       uuid not null references public.districts (id),
  area_text         text not null check (length(btrim(area_text)) between 1 and 100),
  branch_id         uuid not null references public.branches (id),       -- where the money is handed in (D-31)
  status            text not null check (status in ('approved', 'pending_approval', 'rejected', 'reversed')),
  submitted_at      timestamptz not null default now(),                   -- database clock only (D-30)
  sale_month        date generated always as (app.business_month(submitted_at)) stored,
  approved_at       timestamptz,
  approved_by       uuid,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  updated_by        uuid,
  constraint sales_client_request_unique unique (client_request_id),
  constraint free_month_is_two_months check (not free_month or months_paid = 2),
  constraint amount_matches check (amount_collected = unit_price * months_paid + installation_fee)
);
-- One non-reversed (approved or pending) sale per customer per month (BR-15, FR-SALE-13).
create unique index sales_one_per_customer_month on public.sales (customer_id, sale_month)
  where status in ('approved', 'pending_approval');
create index sales_agent_month_idx on public.sales (agent_id, sale_month);
create index sales_team_month_idx on public.sales (team_id, sale_month);
create index sales_month_idx on public.sales (sale_month, status);
create trigger sales_touch before update on public.sales for each row execute function app.touch_updated();
comment on table public.sales is 'One sale = one unit (BR-16). Written only by public.create_sale; month from server time (D-30).';

create table public.sale_items (
  sale_id       uuid not null references public.sales (id),
  stock_item_id uuid not null references public.stock_items (id),
  quantity      int not null check (quantity between 1 and 100),
  primary key (sale_id, stock_item_id)
);
create trigger sale_items_append_only before update or delete on public.sale_items for each row execute function app.prevent_change();
comment on table public.sale_items is 'Equipment given on a sale (D-35: quantities); deducted from the team stock in the same transaction.';

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
-- Phone in E.164 if valid AND its prefix is allowed by the setting (empty list = any Somaliland mobile).
create or replace function app.customer_phone(p_input text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_phone text := app.normalize_phone(p_input);
  v_prefixes jsonb := (select value from public.app_settings where key = 'allowed_phone_prefixes');
begin
  if v_phone is null then raise exception 'INVALID_PHONE'; end if;
  if v_prefixes is not null and jsonb_array_length(v_prefixes) > 0
     and not exists (select 1 from jsonb_array_elements_text(v_prefixes) p where substr(v_phone, 5, 2) = p) then
    raise exception 'PHONE_PREFIX';
  end if;
  return v_phone;
end;
$$;

create or replace function app.current_identifier(p_customer uuid, p_kind text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select value from public.customer_identifiers where customer_id = p_customer and kind = p_kind and is_current
$$;

-- Write a duplicate-attempt audit event and build the result returned to the form.
create or replace function app.duplicate_result(p_rule text, p_field text, p_customer uuid, p_attempt jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.record_audit_event(p_rule, 'high', p_attempt, case when p_customer is null then null else 'customers' end, p_customer,
    jsonb_build_object('source', 'create_sale'));
  return jsonb_build_object('status', 'duplicate', 'rule', p_rule, 'field', p_field);
end;
$$;

-- ---------------------------------------------------------------------------
-- create_sale — the only way to register a sale (sales.create)
-- p: { client_request_id, customer_type: 'new'|'retention', full_name, phone, index, city_id?, district_id, area,
--      branch_id, plan_id, months_paid, free_month, items: [{item_id, quantity}] }
-- Any date or agent in p is ignored. Returns { status: 'ok', sale_id, sale_month, sale_status, existing }
-- or { status: 'duplicate', rule, field }. Invalid input raises an error code (nothing is written).
-- ---------------------------------------------------------------------------
create or replace function public.create_sale(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_request uuid;
  v_existing public.sales;
  v_type text := p ->> 'customer_type';
  v_name text := btrim(coalesce(p ->> 'full_name', ''));
  v_phone text;
  v_index text := btrim(coalesce(p ->> 'index', ''));
  v_my_city uuid;
  v_city uuid;
  v_district uuid;
  v_area text := btrim(coalesce(p ->> 'area', ''));
  v_branch uuid;
  v_plan public.plans;
  v_price record;
  v_months int;
  v_free boolean := coalesce((p ->> 'free_month')::boolean, false);
  v_items jsonb := coalesce(p -> 'items', '[]'::jsonb);
  v_team uuid;
  v_phone_owner uuid;
  v_index_owner uuid;
  v_customer uuid;
  v_sale uuid;
  v_month date := app.business_month(now());
  v_attempt jsonb;
  v_constraint text;
begin
  if not app.has_permission('sales.create') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;

  -- Idempotency: the same form submitted again returns the first result (FR-SALE-15).
  begin
    v_request := (p ->> 'client_request_id')::uuid;
  exception when others then
    raise exception 'INVALID_REQUEST';
  end;
  if v_request is null then raise exception 'INVALID_REQUEST'; end if;
  select * into v_existing from public.sales where client_request_id = v_request;
  if found then
    if v_existing.agent_id <> v_me then raise exception 'INVALID_REQUEST'; end if;
    return jsonb_build_object('status', 'ok', 'sale_id', v_existing.id, 'sale_month', v_existing.sale_month,
      'sale_status', v_existing.status, 'existing', true);
  end if;

  -- Validation (each failure raises a code; nothing is written).
  if v_type is null or v_type not in ('new', 'retention') then raise exception 'CUSTOMER_TYPE'; end if;
  if length(v_name) < 2 or length(v_name) > 120 or app.normalize_name(v_name) = '' then raise exception 'NAME_REQUIRED'; end if;
  v_phone := app.customer_phone(p ->> 'phone');
  if v_index !~ '^[0-9]{8}$' then raise exception 'INVALID_INDEX'; end if;

  select city_id into v_my_city from public.user_profiles where id = v_me;
  v_city := coalesce(nullif(p ->> 'city_id', '')::uuid, v_my_city);
  if v_city is null then raise exception 'CITY_REQUIRED'; end if;
  if v_city is distinct from v_my_city and not app.has_permission('sales.override_city') then
    raise exception 'CITY_OVERRIDE';
  end if;
  if not exists (select 1 from public.cities where id = v_city and is_active) then raise exception 'CITY_REQUIRED'; end if;

  v_district := nullif(p ->> 'district_id', '')::uuid;
  if v_district is null or not exists (select 1 from public.districts where id = v_district and city_id = v_city and is_active) then
    raise exception 'DISTRICT_REQUIRED';
  end if;
  if length(v_area) < 1 or length(v_area) > 100 then raise exception 'AREA_REQUIRED'; end if;
  v_branch := nullif(p ->> 'branch_id', '')::uuid;
  if v_branch is null or not exists (select 1 from public.branches where id = v_branch and is_active) then
    raise exception 'BRANCH_REQUIRED';
  end if;

  select pl.* into v_plan from public.plans pl join public.products pr on pr.id = pl.product_id
   where pl.id = nullif(p ->> 'plan_id', '')::uuid and pl.is_active and pr.is_active;
  if not found then raise exception 'PLAN_REQUIRED'; end if;
  select pp.id, pp.recharge_amount, pp.installation_fee into v_price
    from public.plan_prices pp
   where pp.plan_id = v_plan.id
     and daterange(pp.effective_from, pp.effective_to, '[]') @> (now() at time zone 'Africa/Mogadishu')::date;
  if not found then raise exception 'NO_PRICE'; end if;

  if v_free then
    v_months := 2;
    if 2 * v_price.recharge_amount < (select (value::text)::numeric from public.app_settings where key = 'free_month_amount') then
      raise exception 'FREE_MONTH_NOT_QUALIFIED';
    end if;
  else
    begin
      v_months := (p ->> 'months_paid')::int;
    exception when others then
      raise exception 'MONTHS_PAID';
    end;
    if v_months is null or v_months not between 1 and 12 then raise exception 'MONTHS_PAID'; end if;
  end if;
  if jsonb_typeof(v_items) <> 'array' then raise exception 'INVALID_LINES'; end if;

  v_team := (select coalesce(
    (select tm.team_id from public.team_members tm where tm.user_id = v_me),
    (select t.id from public.teams t where t.team_leader_id = v_me and t.is_active order by t.created_at limit 1)));

  v_attempt := jsonb_build_object('customer_type', v_type, 'full_name', v_name, 'phone', v_phone, 'index', v_index);

  -- Identity resolution (SDD §10.1, D-01, D-36).
  select customer_id into v_phone_owner from public.customer_identifiers where kind = 'phone' and value = v_phone;
  select customer_id into v_index_owner from public.customer_identifiers where kind = 'index' and value = v_index;

  if v_type = 'new' then
    if v_phone_owner is not null and v_index_owner is not null then
      perform app.duplicate_result('DUP_INDEX', 'index', v_index_owner, v_attempt);
      return app.duplicate_result('DUP_PHONE', 'phone_and_index', v_phone_owner, v_attempt);
    elsif v_phone_owner is not null then
      return app.duplicate_result('DUP_PHONE', 'phone', v_phone_owner, v_attempt);
    elsif v_index_owner is not null then
      return app.duplicate_result('DUP_INDEX', 'index', v_index_owner, v_attempt);
    end if;
  else
    if v_phone_owner is not null and v_index_owner is not null and v_phone_owner <> v_index_owner then
      return app.duplicate_result('IDENTITY_CONFLICT', 'phone_and_index', v_phone_owner, v_attempt || jsonb_build_object('other_customer', v_index_owner));
    end if;
    v_customer := coalesce(v_phone_owner, v_index_owner);
    if v_customer is not null then
      -- One number known: the customer's other number must be the one typed (or not yet recorded).
      if v_phone_owner is null and app.current_identifier(v_customer, 'phone') is not null then
        return app.duplicate_result('IDENTITY_CONFLICT', 'phone', v_customer, v_attempt);
      end if;
      if v_index_owner is null and app.current_identifier(v_customer, 'index') is not null then
        return app.duplicate_result('IDENTITY_CONFLICT', 'index', v_customer, v_attempt);
      end if;
      if not app.names_match(v_name, (select full_name from public.customers where id = v_customer)) then
        return app.duplicate_result('IDENTITY_CONFLICT', 'name', v_customer, v_attempt);
      end if;
      -- A former (replaced) number cannot be used for a sale.
      if (v_phone_owner is not null and app.current_identifier(v_customer, 'phone') <> v_phone)
         or (v_index_owner is not null and app.current_identifier(v_customer, 'index') <> v_index) then
        return app.duplicate_result('IDENTITY_CONFLICT', 'former_number', v_customer, v_attempt);
      end if;
    end if;
  end if;

  if v_customer is not null and exists (
    select 1 from public.sales where customer_id = v_customer and sale_month = v_month and status in ('approved', 'pending_approval')
  ) then
    return app.duplicate_result('SAME_MONTH', 'month', v_customer, v_attempt);
  end if;

  -- Write everything; a race on phone, Index, month or request id rolls back this block only.
  begin
    if v_customer is null then
      insert into public.customers (full_name, city_id, district_id, area_text, created_by)
      values (v_name, v_city, v_district, v_area, v_me) returning id into v_customer;
    end if;
    if app.current_identifier(v_customer, 'phone') is null then
      insert into public.customer_identifiers (customer_id, kind, value, created_by) values (v_customer, 'phone', v_phone, v_me);
    end if;
    if app.current_identifier(v_customer, 'index') is null then
      insert into public.customer_identifiers (customer_id, kind, value, created_by) values (v_customer, 'index', v_index, v_me);
    end if;

    insert into public.sales (
      client_request_id, customer_id, customer_name, agent_id, team_id, customer_type, product_id, plan_id, plan_price_id,
      unit_price, installation_fee, months_paid, free_month, amount_collected, city_id, district_id, area_text, branch_id,
      status, approved_at)
    values (
      v_request, v_customer, v_name, v_me, v_team, v_type, v_plan.product_id, v_plan.id, v_price.id,
      v_price.recharge_amount, v_price.installation_fee, v_months, v_free,
      v_price.recharge_amount * v_months + v_price.installation_fee, v_city, v_district, v_area, v_branch,
      case when v_type = 'new' then 'approved' else 'pending_approval' end,
      case when v_type = 'new' then now() end)
    returning id into v_sale;
  exception when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'sales_client_request_unique' then
      select * into v_existing from public.sales where client_request_id = v_request;
      return jsonb_build_object('status', 'ok', 'sale_id', v_existing.id, 'sale_month', v_existing.sale_month,
        'sale_status', v_existing.status, 'existing', true);
    elsif v_constraint = 'sales_one_per_customer_month' then
      return app.duplicate_result('SAME_MONTH', 'month', v_customer, v_attempt);
    else
      -- Another agent registered this phone or Index a moment ago.
      select customer_id into v_phone_owner from public.customer_identifiers where kind = 'phone' and value = v_phone;
      select customer_id into v_index_owner from public.customer_identifiers where kind = 'index' and value = v_index;
      if v_phone_owner is not null then
        return app.duplicate_result(case when v_type = 'new' then 'DUP_PHONE' else 'IDENTITY_CONFLICT' end, 'phone', v_phone_owner, v_attempt);
      end if;
      return app.duplicate_result(case when v_type = 'new' then 'DUP_INDEX' else 'IDENTITY_CONFLICT' end, 'index', v_index_owner, v_attempt);
    end if;
  end;

  -- Equipment from the team's accepted stock, in the same transaction (D-35); short stock aborts everything.
  if jsonb_array_length(v_items) > 0 then
    insert into public.sale_items (sale_id, stock_item_id, quantity)
    select v_sale, l.item_id, l.quantity from app.read_lines(v_items) l;
    perform app.issue_stock(v_me, v_items, 'sale', v_sale);
  end if;

  perform app.log_activity('sales.create', 'sales', v_sale, jsonb_build_object('customer_type', v_type, 'free_month', v_free));
  return jsonb_build_object('status', 'ok', 'sale_id', v_sale, 'sale_month', v_month,
    'sale_status', case when v_type = 'new' then 'approved' else 'pending_approval' end, 'existing', false);
end;
$$;

-- ---------------------------------------------------------------------------
-- Change a customer's phone or Index (customers.change_identity — Super Admin). The old value stays reserved.
-- ---------------------------------------------------------------------------
create or replace function public.change_customer_identifier(p_customer uuid, p_kind text, p_value text, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new text;
  v_old text;
begin
  if not app.has_permission('customers.change_identity') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_reason is null or length(btrim(p_reason)) < 3 then raise exception 'REASON_REQUIRED'; end if;
  if not exists (select 1 from public.customers where id = p_customer) then raise exception 'NOT_FOUND'; end if;
  if p_kind = 'phone' then
    v_new := app.customer_phone(p_value);
  elsif p_kind = 'index' then
    v_new := btrim(coalesce(p_value, ''));
    if v_new !~ '^[0-9]{8}$' then raise exception 'INVALID_INDEX'; end if;
  else
    raise exception 'NOT_FOUND';
  end if;
  v_old := app.current_identifier(p_customer, p_kind);
  if v_old = v_new then return; end if;
  if exists (select 1 from public.customer_identifiers where kind = p_kind and value = v_new) then
    raise exception 'IDENTIFIER_TAKEN';
  end if;
  update public.customer_identifiers
     set is_current = false, replaced_at = now(), replaced_by = auth.uid(), replace_reason = btrim(p_reason)
   where customer_id = p_customer and kind = p_kind and is_current;
  insert into public.customer_identifiers (customer_id, kind, value, created_by) values (p_customer, p_kind, v_new, auth.uid());
  perform app.log_activity('customers.change_identity', 'customers', p_customer,
    jsonb_build_object('kind', p_kind, 'reason', btrim(p_reason)));
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS — reads only; every write goes through the functions above.
--   sales: within the caller's sales.read scope (own / team / city / all).
--   customers + identifiers: customers.read at "all", or a customer with a sale inside the caller's
--   customers.read scope (agents: their own customers).
-- ---------------------------------------------------------------------------
create or replace function app.can_read_customer(p_customer uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.permission_scope('customers.read') = 'all'
      or exists (select 1 from public.sales s where s.customer_id = p_customer and app.in_scope('customers.read', s.agent_id))
$$;

alter table public.customers enable row level security;
alter table public.customer_identifiers enable row level security;
alter table public.sales enable row level security;
alter table public.sale_items enable row level security;

revoke all on public.customers, public.customer_identifiers, public.sales, public.sale_items from anon, authenticated;
grant select on public.customers, public.customer_identifiers, public.sales, public.sale_items to authenticated;

create policy customers_read on public.customers for select to authenticated using (app.can_read_customer(id));
create policy customer_identifiers_read on public.customer_identifiers for select to authenticated using (app.can_read_customer(customer_id));
create policy sales_read on public.sales for select to authenticated using (app.in_scope('sales.read', agent_id));
create policy sale_items_read on public.sale_items for select to authenticated
  using (exists (select 1 from public.sales s where s.id = sale_id));

select app.enable_change_log('public.customers');
select app.enable_change_log('public.customer_identifiers');
select app.enable_change_log('public.sales');
select app.enable_change_log('public.sale_items', 'sale_id');

revoke execute on function app.normalize_name(text), app.levenshtein(text, text), app.names_match(text, text),
  app.customer_phone(text), app.current_identifier(uuid, text), app.duplicate_result(text, text, uuid, jsonb),
  app.can_read_customer(uuid) from public;
grant execute on function app.can_read_customer(uuid) to authenticated;

revoke execute on function public.create_sale(jsonb) from public, anon, authenticated, service_role;
revoke execute on function public.change_customer_identifier(uuid, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.create_sale(jsonb) to authenticated;
grant execute on function public.change_customer_identifier(uuid, text, text, text) to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261024090000', 'sales');

-- ================================ 20261024120000_sales_all_need_approval ================================
-- Phase 7 change (D-37, owner decision 24 Oct 2026): EVERY sale — New and Retention — waits for approval by the
-- agent's Team Leader / Outdoor Supervisor (Super Admin as fallback; never by the seller), and the Supervisor
-- records the equipment given at approval (Phase 8), because the team's stock is in the Supervisor's hands (D-35).
--
--  * public.create_sale: every sale is saved as 'pending_approval' (approved_at empty); the form no longer sends
--    equipment — any "items" in the request are ignored; no stock moves at registration.
--  * Unchanged: identity checks, durable duplicate events, same-month rule (pending sales count), idempotency,
--    server time (D-30), price snapshot (D-34), months paid / free month (D-36).
--  * Phase 8 adds the approval screen: approve with equipment (stock deducted then, refused if short) or reject
--    with a reason; a rejected New sale releases the customer's phone and Index when the customer has no other
--    sale (D-37).

comment on table public.sale_items is 'Equipment given on a sale (D-35 quantities), recorded by the Supervisor at approval (D-37, Phase 8).';

create or replace function public.create_sale(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_request uuid;
  v_existing public.sales;
  v_type text := p ->> 'customer_type';
  v_name text := btrim(coalesce(p ->> 'full_name', ''));
  v_phone text;
  v_index text := btrim(coalesce(p ->> 'index', ''));
  v_my_city uuid;
  v_city uuid;
  v_district uuid;
  v_area text := btrim(coalesce(p ->> 'area', ''));
  v_branch uuid;
  v_plan public.plans;
  v_price record;
  v_months int;
  v_free boolean := coalesce((p ->> 'free_month')::boolean, false);
  v_team uuid;
  v_phone_owner uuid;
  v_index_owner uuid;
  v_customer uuid;
  v_sale uuid;
  v_month date := app.business_month(now());
  v_attempt jsonb;
  v_constraint text;
begin
  if not app.has_permission('sales.create') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;

  -- Idempotency: the same form submitted again returns the first result (FR-SALE-15).
  begin
    v_request := (p ->> 'client_request_id')::uuid;
  exception when others then
    raise exception 'INVALID_REQUEST';
  end;
  if v_request is null then raise exception 'INVALID_REQUEST'; end if;
  select * into v_existing from public.sales where client_request_id = v_request;
  if found then
    if v_existing.agent_id <> v_me then raise exception 'INVALID_REQUEST'; end if;
    return jsonb_build_object('status', 'ok', 'sale_id', v_existing.id, 'sale_month', v_existing.sale_month,
      'sale_status', v_existing.status, 'existing', true);
  end if;

  -- Validation (each failure raises a code; nothing is written).
  if v_type is null or v_type not in ('new', 'retention') then raise exception 'CUSTOMER_TYPE'; end if;
  if length(v_name) < 2 or length(v_name) > 120 or app.normalize_name(v_name) = '' then raise exception 'NAME_REQUIRED'; end if;
  v_phone := app.customer_phone(p ->> 'phone');
  if v_index !~ '^[0-9]{8}$' then raise exception 'INVALID_INDEX'; end if;

  select city_id into v_my_city from public.user_profiles where id = v_me;
  v_city := coalesce(nullif(p ->> 'city_id', '')::uuid, v_my_city);
  if v_city is null then raise exception 'CITY_REQUIRED'; end if;
  if v_city is distinct from v_my_city and not app.has_permission('sales.override_city') then
    raise exception 'CITY_OVERRIDE';
  end if;
  if not exists (select 1 from public.cities where id = v_city and is_active) then raise exception 'CITY_REQUIRED'; end if;

  v_district := nullif(p ->> 'district_id', '')::uuid;
  if v_district is null or not exists (select 1 from public.districts where id = v_district and city_id = v_city and is_active) then
    raise exception 'DISTRICT_REQUIRED';
  end if;
  if length(v_area) < 1 or length(v_area) > 100 then raise exception 'AREA_REQUIRED'; end if;
  v_branch := nullif(p ->> 'branch_id', '')::uuid;
  if v_branch is null or not exists (select 1 from public.branches where id = v_branch and is_active) then
    raise exception 'BRANCH_REQUIRED';
  end if;

  select pl.* into v_plan from public.plans pl join public.products pr on pr.id = pl.product_id
   where pl.id = nullif(p ->> 'plan_id', '')::uuid and pl.is_active and pr.is_active;
  if not found then raise exception 'PLAN_REQUIRED'; end if;
  select pp.id, pp.recharge_amount, pp.installation_fee into v_price
    from public.plan_prices pp
   where pp.plan_id = v_plan.id
     and daterange(pp.effective_from, pp.effective_to, '[]') @> (now() at time zone 'Africa/Mogadishu')::date;
  if not found then raise exception 'NO_PRICE'; end if;

  if v_free then
    v_months := 2;
    if 2 * v_price.recharge_amount < (select (value::text)::numeric from public.app_settings where key = 'free_month_amount') then
      raise exception 'FREE_MONTH_NOT_QUALIFIED';
    end if;
  else
    begin
      v_months := (p ->> 'months_paid')::int;
    exception when others then
      raise exception 'MONTHS_PAID';
    end;
    if v_months is null or v_months not between 1 and 12 then raise exception 'MONTHS_PAID'; end if;
  end if;

  v_team := (select coalesce(
    (select tm.team_id from public.team_members tm where tm.user_id = v_me),
    (select t.id from public.teams t where t.team_leader_id = v_me and t.is_active order by t.created_at limit 1)));

  v_attempt := jsonb_build_object('customer_type', v_type, 'full_name', v_name, 'phone', v_phone, 'index', v_index);

  -- Identity resolution (SDD §10.1, D-01, D-36).
  select customer_id into v_phone_owner from public.customer_identifiers where kind = 'phone' and value = v_phone;
  select customer_id into v_index_owner from public.customer_identifiers where kind = 'index' and value = v_index;

  if v_type = 'new' then
    if v_phone_owner is not null and v_index_owner is not null then
      perform app.duplicate_result('DUP_INDEX', 'index', v_index_owner, v_attempt);
      return app.duplicate_result('DUP_PHONE', 'phone_and_index', v_phone_owner, v_attempt);
    elsif v_phone_owner is not null then
      return app.duplicate_result('DUP_PHONE', 'phone', v_phone_owner, v_attempt);
    elsif v_index_owner is not null then
      return app.duplicate_result('DUP_INDEX', 'index', v_index_owner, v_attempt);
    end if;
  else
    if v_phone_owner is not null and v_index_owner is not null and v_phone_owner <> v_index_owner then
      return app.duplicate_result('IDENTITY_CONFLICT', 'phone_and_index', v_phone_owner, v_attempt || jsonb_build_object('other_customer', v_index_owner));
    end if;
    v_customer := coalesce(v_phone_owner, v_index_owner);
    if v_customer is not null then
      -- One number known: the customer's other number must be the one typed (or not yet recorded).
      if v_phone_owner is null and app.current_identifier(v_customer, 'phone') is not null then
        return app.duplicate_result('IDENTITY_CONFLICT', 'phone', v_customer, v_attempt);
      end if;
      if v_index_owner is null and app.current_identifier(v_customer, 'index') is not null then
        return app.duplicate_result('IDENTITY_CONFLICT', 'index', v_customer, v_attempt);
      end if;
      if not app.names_match(v_name, (select full_name from public.customers where id = v_customer)) then
        return app.duplicate_result('IDENTITY_CONFLICT', 'name', v_customer, v_attempt);
      end if;
      -- A former (replaced) number cannot be used for a sale.
      if (v_phone_owner is not null and app.current_identifier(v_customer, 'phone') <> v_phone)
         or (v_index_owner is not null and app.current_identifier(v_customer, 'index') <> v_index) then
        return app.duplicate_result('IDENTITY_CONFLICT', 'former_number', v_customer, v_attempt);
      end if;
    end if;
  end if;

  if v_customer is not null and exists (
    select 1 from public.sales where customer_id = v_customer and sale_month = v_month and status in ('approved', 'pending_approval')
  ) then
    return app.duplicate_result('SAME_MONTH', 'month', v_customer, v_attempt);
  end if;

  -- Write everything; a race on phone, Index, month or request id rolls back this block only.
  begin
    if v_customer is null then
      insert into public.customers (full_name, city_id, district_id, area_text, created_by)
      values (v_name, v_city, v_district, v_area, v_me) returning id into v_customer;
    end if;
    if app.current_identifier(v_customer, 'phone') is null then
      insert into public.customer_identifiers (customer_id, kind, value, created_by) values (v_customer, 'phone', v_phone, v_me);
    end if;
    if app.current_identifier(v_customer, 'index') is null then
      insert into public.customer_identifiers (customer_id, kind, value, created_by) values (v_customer, 'index', v_index, v_me);
    end if;

    insert into public.sales (
      client_request_id, customer_id, customer_name, agent_id, team_id, customer_type, product_id, plan_id, plan_price_id,
      unit_price, installation_fee, months_paid, free_month, amount_collected, city_id, district_id, area_text, branch_id,
      status, approved_at)
    values (
      v_request, v_customer, v_name, v_me, v_team, v_type, v_plan.product_id, v_plan.id, v_price.id,
      v_price.recharge_amount, v_price.installation_fee, v_months, v_free,
      v_price.recharge_amount * v_months + v_price.installation_fee, v_city, v_district, v_area, v_branch,
      'pending_approval',
      null)
    returning id into v_sale;
  exception when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'sales_client_request_unique' then
      select * into v_existing from public.sales where client_request_id = v_request;
      return jsonb_build_object('status', 'ok', 'sale_id', v_existing.id, 'sale_month', v_existing.sale_month,
        'sale_status', v_existing.status, 'existing', true);
    elsif v_constraint = 'sales_one_per_customer_month' then
      return app.duplicate_result('SAME_MONTH', 'month', v_customer, v_attempt);
    else
      -- Another agent registered this phone or Index a moment ago.
      select customer_id into v_phone_owner from public.customer_identifiers where kind = 'phone' and value = v_phone;
      select customer_id into v_index_owner from public.customer_identifiers where kind = 'index' and value = v_index;
      if v_phone_owner is not null then
        return app.duplicate_result(case when v_type = 'new' then 'DUP_PHONE' else 'IDENTITY_CONFLICT' end, 'phone', v_phone_owner, v_attempt);
      end if;
      return app.duplicate_result(case when v_type = 'new' then 'DUP_INDEX' else 'IDENTITY_CONFLICT' end, 'index', v_index_owner, v_attempt);
    end if;
  end;

  perform app.log_activity('sales.create', 'sales', v_sale, jsonb_build_object('customer_type', v_type, 'free_month', v_free));
  return jsonb_build_object('status', 'ok', 'sale_id', v_sale, 'sale_month', v_month,
    'sale_status', 'pending_approval', 'existing', false);
end;
$$;

insert into supabase_migrations.schema_migrations (version, name) values ('20261024120000', 'sales_all_need_approval');

-- ================================ 20261025090000_approvals_switches ================================
-- Phase 8 — Sale approval with equipment, product switch, in-app notifications
-- (BRD §6.4 FR-SALE-07/08, §6.10 FR-SW-01…06, §6.16 FR-NOT-03; SDD §10.3, §10.4, §18; D-14, D-16, D-35, D-37, D-38)
--
--  * Every sale waits for the agent's Team Leader / Outdoor Supervisor (D-37); Super Admin is the fallback and
--    decides the Team Leaders' own sales. Nobody approves their own sale. (A Super Admin may reject — cancel — a
--    sale of their own; approving one's own sale is always refused.)
--  * Approval records the equipment given; it is deducted from the SALE's team stock in the same transaction and
--    refused if short (FR-SALE-08, FR-STK-03). Approver can only approve or reject (with a reason).
--  * A rejected New sale releases the customer's phone and Index when the customer has no other sale (D-37).
--    Former numbers replaced by Super Admin stay reserved (BR-01); only released numbers can be used again.
--  * D-38 (owner, 25 Oct 2026): Super Admins do not register sales or switches; product switch FTTA ↔ FTTH goes
--    to the Supervisor like a sale (equipment at approval); the agent picks the new plan, no payment; "from"
--    product must be the customer's current product (latest approved sale or switch).
--  * A switch is never a sale, unit or revenue (D-16). Old equipment is returned via the Stock Officer (D-35).
--  * notifications: in-app messages (sale/switch awaiting decision, decided, stock to accept) — SDD §18.

-- ---------------------------------------------------------------------------
-- Releasable identifiers (D-37)
-- ---------------------------------------------------------------------------
alter table public.customer_identifiers
  add column released_at timestamptz,
  add column released_by uuid;
alter table public.customer_identifiers drop constraint identifier_unique;
create unique index customer_identifiers_unique_live on public.customer_identifiers (kind, value) where released_at is null;
comment on column public.customer_identifiers.released_at is
  'Set when a rejected New sale released the number (D-37); a released number may be registered again. Replaced numbers are never released (BR-01).';

-- Identity checks ignore released numbers; Super Admins do not sell (D-38).
create or replace function public.create_sale(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_request uuid;
  v_existing public.sales;
  v_type text := p ->> 'customer_type';
  v_name text := btrim(coalesce(p ->> 'full_name', ''));
  v_phone text;
  v_index text := btrim(coalesce(p ->> 'index', ''));
  v_my_city uuid;
  v_city uuid;
  v_district uuid;
  v_area text := btrim(coalesce(p ->> 'area', ''));
  v_branch uuid;
  v_plan public.plans;
  v_price record;
  v_months int;
  v_free boolean := coalesce((p ->> 'free_month')::boolean, false);
  v_team uuid;
  v_phone_owner uuid;
  v_index_owner uuid;
  v_customer uuid;
  v_sale uuid;
  v_month date := app.business_month(now());
  v_attempt jsonb;
  v_constraint text;
begin
  if not app.has_permission('sales.create') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  -- D-38: Super Admins do not register sales (nobody could approve them).
  if app.is_super_admin(v_me) then raise exception 'SUPER_ADMIN_NO_SALES'; end if;

  -- Idempotency: the same form submitted again returns the first result (FR-SALE-15).
  begin
    v_request := (p ->> 'client_request_id')::uuid;
  exception when others then
    raise exception 'INVALID_REQUEST';
  end;
  if v_request is null then raise exception 'INVALID_REQUEST'; end if;
  select * into v_existing from public.sales where client_request_id = v_request;
  if found then
    if v_existing.agent_id <> v_me then raise exception 'INVALID_REQUEST'; end if;
    return jsonb_build_object('status', 'ok', 'sale_id', v_existing.id, 'sale_month', v_existing.sale_month,
      'sale_status', v_existing.status, 'existing', true);
  end if;

  -- Validation (each failure raises a code; nothing is written).
  if v_type is null or v_type not in ('new', 'retention') then raise exception 'CUSTOMER_TYPE'; end if;
  if length(v_name) < 2 or length(v_name) > 120 or app.normalize_name(v_name) = '' then raise exception 'NAME_REQUIRED'; end if;
  v_phone := app.customer_phone(p ->> 'phone');
  if v_index !~ '^[0-9]{8}$' then raise exception 'INVALID_INDEX'; end if;

  select city_id into v_my_city from public.user_profiles where id = v_me;
  v_city := coalesce(nullif(p ->> 'city_id', '')::uuid, v_my_city);
  if v_city is null then raise exception 'CITY_REQUIRED'; end if;
  if v_city is distinct from v_my_city and not app.has_permission('sales.override_city') then
    raise exception 'CITY_OVERRIDE';
  end if;
  if not exists (select 1 from public.cities where id = v_city and is_active) then raise exception 'CITY_REQUIRED'; end if;

  v_district := nullif(p ->> 'district_id', '')::uuid;
  if v_district is null or not exists (select 1 from public.districts where id = v_district and city_id = v_city and is_active) then
    raise exception 'DISTRICT_REQUIRED';
  end if;
  if length(v_area) < 1 or length(v_area) > 100 then raise exception 'AREA_REQUIRED'; end if;
  v_branch := nullif(p ->> 'branch_id', '')::uuid;
  if v_branch is null or not exists (select 1 from public.branches where id = v_branch and is_active) then
    raise exception 'BRANCH_REQUIRED';
  end if;

  select pl.* into v_plan from public.plans pl join public.products pr on pr.id = pl.product_id
   where pl.id = nullif(p ->> 'plan_id', '')::uuid and pl.is_active and pr.is_active;
  if not found then raise exception 'PLAN_REQUIRED'; end if;
  select pp.id, pp.recharge_amount, pp.installation_fee into v_price
    from public.plan_prices pp
   where pp.plan_id = v_plan.id
     and daterange(pp.effective_from, pp.effective_to, '[]') @> (now() at time zone 'Africa/Mogadishu')::date;
  if not found then raise exception 'NO_PRICE'; end if;

  if v_free then
    v_months := 2;
    if 2 * v_price.recharge_amount < (select (value::text)::numeric from public.app_settings where key = 'free_month_amount') then
      raise exception 'FREE_MONTH_NOT_QUALIFIED';
    end if;
  else
    begin
      v_months := (p ->> 'months_paid')::int;
    exception when others then
      raise exception 'MONTHS_PAID';
    end;
    if v_months is null or v_months not between 1 and 12 then raise exception 'MONTHS_PAID'; end if;
  end if;

  v_team := (select coalesce(
    (select tm.team_id from public.team_members tm where tm.user_id = v_me),
    (select t.id from public.teams t where t.team_leader_id = v_me and t.is_active order by t.created_at limit 1)));

  v_attempt := jsonb_build_object('customer_type', v_type, 'full_name', v_name, 'phone', v_phone, 'index', v_index);

  -- Identity resolution (SDD §10.1, D-01, D-36).
  select customer_id into v_phone_owner from public.customer_identifiers where kind = 'phone' and value = v_phone and released_at is null;
  select customer_id into v_index_owner from public.customer_identifiers where kind = 'index' and value = v_index and released_at is null;

  if v_type = 'new' then
    if v_phone_owner is not null and v_index_owner is not null then
      perform app.duplicate_result('DUP_INDEX', 'index', v_index_owner, v_attempt);
      return app.duplicate_result('DUP_PHONE', 'phone_and_index', v_phone_owner, v_attempt);
    elsif v_phone_owner is not null then
      return app.duplicate_result('DUP_PHONE', 'phone', v_phone_owner, v_attempt);
    elsif v_index_owner is not null then
      return app.duplicate_result('DUP_INDEX', 'index', v_index_owner, v_attempt);
    end if;
  else
    if v_phone_owner is not null and v_index_owner is not null and v_phone_owner <> v_index_owner then
      return app.duplicate_result('IDENTITY_CONFLICT', 'phone_and_index', v_phone_owner, v_attempt || jsonb_build_object('other_customer', v_index_owner));
    end if;
    v_customer := coalesce(v_phone_owner, v_index_owner);
    if v_customer is not null then
      -- One number known: the customer's other number must be the one typed (or not yet recorded).
      if v_phone_owner is null and app.current_identifier(v_customer, 'phone') is not null then
        return app.duplicate_result('IDENTITY_CONFLICT', 'phone', v_customer, v_attempt);
      end if;
      if v_index_owner is null and app.current_identifier(v_customer, 'index') is not null then
        return app.duplicate_result('IDENTITY_CONFLICT', 'index', v_customer, v_attempt);
      end if;
      if not app.names_match(v_name, (select full_name from public.customers where id = v_customer)) then
        return app.duplicate_result('IDENTITY_CONFLICT', 'name', v_customer, v_attempt);
      end if;
      -- A former (replaced) number cannot be used for a sale.
      if (v_phone_owner is not null and app.current_identifier(v_customer, 'phone') <> v_phone)
         or (v_index_owner is not null and app.current_identifier(v_customer, 'index') <> v_index) then
        return app.duplicate_result('IDENTITY_CONFLICT', 'former_number', v_customer, v_attempt);
      end if;
    end if;
  end if;

  if v_customer is not null and exists (
    select 1 from public.sales where customer_id = v_customer and sale_month = v_month and status in ('approved', 'pending_approval')
  ) then
    return app.duplicate_result('SAME_MONTH', 'month', v_customer, v_attempt);
  end if;

  -- Write everything; a race on phone, Index, month or request id rolls back this block only.
  begin
    if v_customer is null then
      insert into public.customers (full_name, city_id, district_id, area_text, created_by)
      values (v_name, v_city, v_district, v_area, v_me) returning id into v_customer;
    end if;
    if app.current_identifier(v_customer, 'phone') is null then
      insert into public.customer_identifiers (customer_id, kind, value, created_by) values (v_customer, 'phone', v_phone, v_me);
    end if;
    if app.current_identifier(v_customer, 'index') is null then
      insert into public.customer_identifiers (customer_id, kind, value, created_by) values (v_customer, 'index', v_index, v_me);
    end if;

    insert into public.sales (
      client_request_id, customer_id, customer_name, agent_id, team_id, customer_type, product_id, plan_id, plan_price_id,
      unit_price, installation_fee, months_paid, free_month, amount_collected, city_id, district_id, area_text, branch_id,
      status, approved_at)
    values (
      v_request, v_customer, v_name, v_me, v_team, v_type, v_plan.product_id, v_plan.id, v_price.id,
      v_price.recharge_amount, v_price.installation_fee, v_months, v_free,
      v_price.recharge_amount * v_months + v_price.installation_fee, v_city, v_district, v_area, v_branch,
      'pending_approval',
      null)
    returning id into v_sale;
  exception when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'sales_client_request_unique' then
      select * into v_existing from public.sales where client_request_id = v_request;
      return jsonb_build_object('status', 'ok', 'sale_id', v_existing.id, 'sale_month', v_existing.sale_month,
        'sale_status', v_existing.status, 'existing', true);
    elsif v_constraint = 'sales_one_per_customer_month' then
      return app.duplicate_result('SAME_MONTH', 'month', v_customer, v_attempt);
    else
      -- Another agent registered this phone or Index a moment ago.
      select customer_id into v_phone_owner from public.customer_identifiers where kind = 'phone' and value = v_phone and released_at is null;
      select customer_id into v_index_owner from public.customer_identifiers where kind = 'index' and value = v_index and released_at is null;
      if v_phone_owner is not null then
        return app.duplicate_result(case when v_type = 'new' then 'DUP_PHONE' else 'IDENTITY_CONFLICT' end, 'phone', v_phone_owner, v_attempt);
      end if;
      return app.duplicate_result(case when v_type = 'new' then 'DUP_INDEX' else 'IDENTITY_CONFLICT' end, 'index', v_index_owner, v_attempt);
    end if;
  end;

  perform app.log_activity('sales.create', 'sales', v_sale, jsonb_build_object('customer_type', v_type, 'free_month', v_free));
  return jsonb_build_object('status', 'ok', 'sale_id', v_sale, 'sale_month', v_month,
    'sale_status', 'pending_approval', 'existing', false);
end;
$$;

create or replace function public.change_customer_identifier(p_customer uuid, p_kind text, p_value text, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new text;
  v_old text;
begin
  if not app.has_permission('customers.change_identity') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_reason is null or length(btrim(p_reason)) < 3 then raise exception 'REASON_REQUIRED'; end if;
  if not exists (select 1 from public.customers where id = p_customer) then raise exception 'NOT_FOUND'; end if;
  if p_kind = 'phone' then
    v_new := app.customer_phone(p_value);
  elsif p_kind = 'index' then
    v_new := btrim(coalesce(p_value, ''));
    if v_new !~ '^[0-9]{8}$' then raise exception 'INVALID_INDEX'; end if;
  else
    raise exception 'NOT_FOUND';
  end if;
  v_old := app.current_identifier(p_customer, p_kind);
  if v_old = v_new then return; end if;
  if exists (select 1 from public.customer_identifiers where kind = p_kind and value = v_new and released_at is null) then
    raise exception 'IDENTIFIER_TAKEN';
  end if;
  update public.customer_identifiers
     set is_current = false, replaced_at = now(), replaced_by = auth.uid(), replace_reason = btrim(p_reason)
   where customer_id = p_customer and kind = p_kind and is_current;
  insert into public.customer_identifiers (customer_id, kind, value, created_by) values (p_customer, p_kind, v_new, auth.uid());
  perform app.log_activity('customers.change_identity', 'customers', p_customer,
    jsonb_build_object('kind', p_kind, 'reason', btrim(p_reason)));
end;
$$;

update public.permissions set description = 'Approve or reject sales and product switches (own team; Super Admin: all)'
 where key = 'retention.review';

-- ---------------------------------------------------------------------------
-- Notifications (SDD §18)
-- ---------------------------------------------------------------------------
create table public.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.user_profiles (id),
  kind        text not null check (kind in ('sale_pending', 'sale_approved', 'sale_rejected', 'switch_pending',
                'switch_approved', 'switch_rejected', 'stock_to_accept')),
  entity_type text not null check (entity_type in ('sales', 'product_switches', 'stock_transfers')),
  entity_id   uuid not null,
  data        jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  created_at  timestamptz not null default now(),
  read_at     timestamptz
);
create index notifications_user_idx on public.notifications (user_id, read_at, created_at desc);
comment on table public.notifications is 'In-app notifications (SDD §18). No customer phone or Index in data.';

create or replace function app.notify(p_user uuid, p_kind text, p_entity_type text, p_entity_id uuid, p_data jsonb default '{}'::jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.notifications (user_id, kind, entity_type, entity_id, data)
  select p_user, p_kind, p_entity_type, p_entity_id, coalesce(p_data, '{}'::jsonb)
  where p_user is not null
$$;

-- Who decides a sale or switch of this agent: the active leader of its team (not the agent), else every active
-- Super Admin (fallback; also for Team Leaders' own sales).
create or replace function app.approvers_for(p_agent uuid, p_team uuid)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  with leader as (
    select t.team_leader_id as id
    from public.teams t join public.user_profiles p on p.id = t.team_leader_id
    where t.id = p_team and t.is_active and p.is_active and t.team_leader_id <> p_agent
  )
  select id from leader
  union all
  select ur.user_id from public.user_roles ur join public.user_profiles p on p.id = ur.user_id
  where ur.role_key = 'super_admin' and p.is_active and not exists (select 1 from leader) and ur.user_id <> p_agent
$$;

create or replace function app.agent_name(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select full_name from public.user_profiles where id = p_user
$$;

create or replace function app.notify_new_sale()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'pending_approval' then
    perform app.notify(a, 'sale_pending', 'sales', new.id,
      jsonb_build_object('customer', new.customer_name, 'agent', app.agent_name(new.agent_id)))
    from app.approvers_for(new.agent_id, new.team_id) a;
  end if;
  return new;
end;
$$;
create trigger sales_notify_approvers after insert on public.sales for each row execute function app.notify_new_sale();

create or replace function app.notify_stock_issue()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.notify(t.team_leader_id, 'stock_to_accept', 'stock_transfers', new.id, '{}'::jsonb)
  from public.stock_locations l join public.teams t on t.id = l.team_id
  where l.id = new.to_location_id;
  return new;
end;
$$;
create trigger stock_transfers_notify after insert on public.stock_transfers for each row execute function app.notify_stock_issue();

-- Mark the caller's notifications read (all, or the given ones).
create or replace function public.mark_notifications_read(p_ids uuid[] default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_active_user() then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  update public.notifications set read_at = now()
   where user_id = auth.uid() and read_at is null and (p_ids is null or id = any (p_ids));
end;
$$;

-- ---------------------------------------------------------------------------
-- Decisions (approval history, append-only)
-- ---------------------------------------------------------------------------
create table public.approvals (
  id          uuid primary key default gen_random_uuid(),
  entity_type text not null check (entity_type in ('sales', 'product_switches')),
  entity_id   uuid not null,
  decision    text not null check (decision in ('approved', 'rejected')),
  reason      text check (reason is null or length(reason) <= 500),
  items       jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  decided_by  uuid not null,
  decided_at  timestamptz not null default now()
);
create index approvals_entity_idx on public.approvals (entity_type, entity_id);
create trigger approvals_append_only before update or delete on public.approvals for each row execute function app.prevent_change();
comment on table public.approvals is 'Every approve / reject decision on a sale or switch, with the equipment recorded (FR-SALE-09).';

-- May the caller decide this agent's sale/switch? Approve: never one's own. Reject: a Super Admin may cancel
-- their own; nobody else may decide their own.
create or replace function app.check_decider(p_agent uuid, p_team uuid, p_approve boolean)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_sa boolean := app.is_super_admin(v_me);
begin
  if not app.has_permission('retention.review') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if v_me = p_agent and (p_approve or not v_sa) then
    raise exception 'SELF_APPROVAL';
  end if;
  if v_sa then return; end if;
  if not exists (select 1 from public.teams t where t.id = p_team and t.is_active and t.team_leader_id = v_me) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
end;
$$;

-- Equipment from a team's accepted stock (all lines or none; never below zero).
create or replace function app.issue_from_team(p_team uuid, p_lines jsonb, p_ref_type text, p_ref_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from uuid := (select id from public.stock_locations where team_id = p_team);
  v_line record;
begin
  if v_from is null then raise exception 'NO_TEAM_STOCK'; end if;
  for v_line in select * from app.read_lines(p_lines) loop
    perform app.record_movement('issue', v_line.item_id, v_line.quantity, v_from, null, p_ref_type, p_ref_id);
  end loop;
end;
$$;

-- Approve a sale and record the equipment given (FR-SALE-07/08, D-37).
create or replace function public.approve_sale(p_sale uuid, p_items jsonb default '[]'::jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale public.sales;
  v_items jsonb := coalesce(p_items, '[]'::jsonb);
begin
  select * into v_sale from public.sales where id = p_sale for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform app.check_decider(v_sale.agent_id, v_sale.team_id, true);
  if v_sale.status <> 'pending_approval' then raise exception 'ALREADY_DECIDED'; end if;
  if jsonb_typeof(v_items) <> 'array' then raise exception 'INVALID_LINES'; end if;

  if jsonb_array_length(v_items) > 0 then
    insert into public.sale_items (sale_id, stock_item_id, quantity)
    select p_sale, l.item_id, l.quantity from app.read_lines(v_items) l;
    perform app.issue_from_team(v_sale.team_id, v_items, 'sale', p_sale);
  end if;

  update public.sales set status = 'approved', approved_at = now(), approved_by = auth.uid() where id = p_sale;
  insert into public.approvals (entity_type, entity_id, decision, items, decided_by)
  values ('sales', p_sale, 'approved', v_items, auth.uid());
  perform app.notify(v_sale.agent_id, 'sale_approved', 'sales', p_sale, jsonb_build_object('customer', v_sale.customer_name));
  perform app.log_activity('sales.approve', 'sales', p_sale, jsonb_build_object('items', v_items));
end;
$$;

-- Reject a sale with a reason. A rejected New sale releases the customer's numbers if the customer has no other
-- sale (D-37).
create or replace function public.reject_sale(p_sale uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale public.sales;
  v_released boolean := false;
begin
  if p_reason is null or length(btrim(p_reason)) < 3 then raise exception 'REASON_REQUIRED'; end if;
  select * into v_sale from public.sales where id = p_sale for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform app.check_decider(v_sale.agent_id, v_sale.team_id, false);
  if v_sale.status <> 'pending_approval' then raise exception 'ALREADY_DECIDED'; end if;

  update public.sales set status = 'rejected' where id = p_sale;
  if v_sale.customer_type = 'new' and not exists (
    select 1 from public.sales s where s.customer_id = v_sale.customer_id and s.id <> p_sale and s.status <> 'rejected'
  ) and not exists (select 1 from public.product_switches w where w.customer_id = v_sale.customer_id) then
    update public.customer_identifiers
       set is_current = false, released_at = now(), released_by = auth.uid(), replace_reason = 'Released: New sale rejected'
     where customer_id = v_sale.customer_id and released_at is null;
    v_released := true;
  end if;
  insert into public.approvals (entity_type, entity_id, decision, reason, decided_by)
  values ('sales', p_sale, 'rejected', btrim(p_reason), auth.uid());
  perform app.notify(v_sale.agent_id, 'sale_rejected', 'sales', p_sale,
    jsonb_build_object('customer', v_sale.customer_name, 'reason', btrim(p_reason)));
  perform app.log_activity('sales.reject', 'sales', p_sale, jsonb_build_object('released_numbers', v_released));
end;
$$;

-- ---------------------------------------------------------------------------
-- Product switch (D-16, D-38)
-- ---------------------------------------------------------------------------
create table public.product_switches (
  id                uuid primary key default gen_random_uuid(),
  client_request_id uuid not null,
  customer_id       uuid not null references public.customers (id),
  customer_name     text not null,
  agent_id          uuid not null references public.user_profiles (id),
  team_id           uuid references public.teams (id),
  from_product_id   uuid not null references public.products (id),
  to_product_id     uuid not null references public.products (id),
  to_plan_id        uuid not null references public.plans (id),
  city_id           uuid not null references public.cities (id),
  branch_id         uuid not null references public.branches (id),
  status            text not null default 'pending_approval' check (status in ('pending_approval', 'approved', 'rejected')),
  submitted_at      timestamptz not null default now(),
  decided_by        uuid,
  decided_at        timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  updated_by        uuid,
  constraint switch_request_unique unique (client_request_id),
  constraint switch_changes_product check (from_product_id <> to_product_id)
);
create unique index product_switches_one_pending on public.product_switches (customer_id) where status = 'pending_approval';
create index product_switches_agent_idx on public.product_switches (agent_id, submitted_at desc);
create trigger product_switches_touch before update on public.product_switches for each row execute function app.touch_updated();
comment on table public.product_switches is 'FTTA ↔ FTTH product changes (D-16). Never a sale, unit or revenue.';

create table public.switch_items (
  switch_id     uuid not null references public.product_switches (id),
  stock_item_id uuid not null references public.stock_items (id),
  quantity      int not null check (quantity between 1 and 100),
  primary key (switch_id, stock_item_id)
);
create trigger switch_items_append_only before update or delete on public.switch_items for each row execute function app.prevent_change();

-- The customer's product now: the latest approved sale or approved switch.
create or replace function app.current_product(p_customer uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select product_id from (
    select s.product_id, coalesce(s.approved_at, s.submitted_at) as at
    from public.sales s where s.customer_id = p_customer and s.status = 'approved'
    union all
    select w.to_product_id, w.decided_at
    from public.product_switches w where w.customer_id = p_customer and w.status = 'approved'
  ) x
  order by at desc
  limit 1
$$;

create or replace function app.notify_new_switch()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.notify(a, 'switch_pending', 'product_switches', new.id,
    jsonb_build_object('customer', new.customer_name, 'agent', app.agent_name(new.agent_id)))
  from app.approvers_for(new.agent_id, new.team_id) a;
  return new;
end;
$$;
create trigger product_switches_notify after insert on public.product_switches for each row execute function app.notify_new_switch();

-- Register a switch (switches.create). p: { client_request_id, full_name, phone, index, from_product_id,
-- to_product_id, to_plan_id, city_id?, branch_id }. Returns { status: 'ok', switch_id, existing } or
-- { status: 'mismatch', field } (with a durable SWITCH_MISMATCH audit event, UAT-12).
create or replace function public.create_switch(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_request uuid;
  v_existing public.product_switches;
  v_name text := btrim(coalesce(p ->> 'full_name', ''));
  v_phone text;
  v_index text := btrim(coalesce(p ->> 'index', ''));
  v_phone_owner uuid;
  v_index_owner uuid;
  v_customer uuid;
  v_from public.products;
  v_to public.products;
  v_plan uuid;
  v_my_city uuid;
  v_city uuid;
  v_branch uuid;
  v_team uuid;
  v_id uuid;
  v_attempt jsonb;
begin
  if not app.has_permission('switches.create') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if app.is_super_admin(v_me) then raise exception 'SUPER_ADMIN_NO_SALES'; end if;

  begin
    v_request := (p ->> 'client_request_id')::uuid;
  exception when others then
    raise exception 'INVALID_REQUEST';
  end;
  if v_request is null then raise exception 'INVALID_REQUEST'; end if;
  select * into v_existing from public.product_switches where client_request_id = v_request;
  if found then
    if v_existing.agent_id <> v_me then raise exception 'INVALID_REQUEST'; end if;
    return jsonb_build_object('status', 'ok', 'switch_id', v_existing.id, 'existing', true);
  end if;

  if length(v_name) < 2 or length(v_name) > 120 or app.normalize_name(v_name) = '' then raise exception 'NAME_REQUIRED'; end if;
  v_phone := app.customer_phone(p ->> 'phone');
  if v_index !~ '^[0-9]{8}$' then raise exception 'INVALID_INDEX'; end if;

  select * into v_from from public.products where id = nullif(p ->> 'from_product_id', '')::uuid;
  select * into v_to from public.products where id = nullif(p ->> 'to_product_id', '')::uuid and is_active;
  if v_from.id is null or v_to.id is null or v_from.code not in ('FTTA', 'FTTH') or v_to.code not in ('FTTA', 'FTTH') then
    raise exception 'SWITCH_PRODUCTS';
  end if;
  if v_from.id = v_to.id then raise exception 'SAME_PRODUCT'; end if;
  v_plan := nullif(p ->> 'to_plan_id', '')::uuid;
  if v_plan is null or not exists (select 1 from public.plans where id = v_plan and product_id = v_to.id and is_active) then
    raise exception 'PLAN_REQUIRED';
  end if;

  select city_id into v_my_city from public.user_profiles where id = v_me;
  v_city := coalesce(nullif(p ->> 'city_id', '')::uuid, v_my_city);
  if v_city is null then raise exception 'CITY_REQUIRED'; end if;
  if v_city is distinct from v_my_city and not app.has_permission('sales.override_city') then raise exception 'CITY_OVERRIDE'; end if;
  if not exists (select 1 from public.cities where id = v_city and is_active) then raise exception 'CITY_REQUIRED'; end if;
  v_branch := nullif(p ->> 'branch_id', '')::uuid;
  if v_branch is null or not exists (select 1 from public.branches where id = v_branch and is_active) then raise exception 'BRANCH_REQUIRED'; end if;

  -- Identity must match one existing customer exactly (FR-SW-03): phone, Index and name.
  v_attempt := jsonb_build_object('full_name', v_name, 'phone', v_phone, 'index', v_index,
    'from_product', v_from.code, 'to_product', v_to.code);
  select customer_id into v_phone_owner from public.customer_identifiers where kind = 'phone' and value = v_phone and is_current and released_at is null;
  select customer_id into v_index_owner from public.customer_identifiers where kind = 'index' and value = v_index and is_current and released_at is null;
  if v_phone_owner is null or v_index_owner is null or v_phone_owner <> v_index_owner then
    perform app.record_audit_event('SWITCH_MISMATCH', 'medium', v_attempt, case when coalesce(v_phone_owner, v_index_owner) is null then null else 'customers' end,
      coalesce(v_phone_owner, v_index_owner), jsonb_build_object('source', 'create_switch', 'field', 'phone_or_index'));
    return jsonb_build_object('status', 'mismatch', 'field', 'phone_or_index');
  end if;
  v_customer := v_phone_owner;
  if not app.names_match(v_name, (select full_name from public.customers where id = v_customer)) then
    perform app.record_audit_event('SWITCH_MISMATCH', 'medium', v_attempt, 'customers', v_customer, jsonb_build_object('source', 'create_switch', 'field', 'name'));
    return jsonb_build_object('status', 'mismatch', 'field', 'name');
  end if;
  if app.current_product(v_customer) is distinct from v_from.id then
    perform app.record_audit_event('SWITCH_MISMATCH', 'medium', v_attempt, 'customers', v_customer, jsonb_build_object('source', 'create_switch', 'field', 'product'));
    return jsonb_build_object('status', 'mismatch', 'field', 'product');
  end if;
  if exists (select 1 from public.product_switches where customer_id = v_customer and status = 'pending_approval') then
    raise exception 'SWITCH_PENDING';
  end if;

  v_team := (select coalesce(
    (select tm.team_id from public.team_members tm where tm.user_id = v_me),
    (select t.id from public.teams t where t.team_leader_id = v_me and t.is_active order by t.created_at limit 1)));

  begin
    insert into public.product_switches (client_request_id, customer_id, customer_name, agent_id, team_id, from_product_id,
      to_product_id, to_plan_id, city_id, branch_id)
    values (v_request, v_customer, v_name, v_me, v_team, v_from.id, v_to.id, v_plan, v_city, v_branch)
    returning id into v_id;
  exception when unique_violation then
    select * into v_existing from public.product_switches where client_request_id = v_request;
    if found then return jsonb_build_object('status', 'ok', 'switch_id', v_existing.id, 'existing', true); end if;
    raise exception 'SWITCH_PENDING';
  end;
  perform app.log_activity('switches.create', 'product_switches', v_id, jsonb_build_object('from', v_from.code, 'to', v_to.code));
  return jsonb_build_object('status', 'ok', 'switch_id', v_id, 'existing', false);
end;
$$;

create or replace function public.approve_switch(p_switch uuid, p_items jsonb default '[]'::jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_switch public.product_switches;
  v_items jsonb := coalesce(p_items, '[]'::jsonb);
begin
  select * into v_switch from public.product_switches where id = p_switch for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform app.check_decider(v_switch.agent_id, v_switch.team_id, true);
  if v_switch.status <> 'pending_approval' then raise exception 'ALREADY_DECIDED'; end if;
  if jsonb_typeof(v_items) <> 'array' then raise exception 'INVALID_LINES'; end if;
  -- The customer's product may have changed since submission.
  if app.current_product(v_switch.customer_id) is distinct from v_switch.from_product_id then raise exception 'SWITCH_STALE'; end if;

  if jsonb_array_length(v_items) > 0 then
    insert into public.switch_items (switch_id, stock_item_id, quantity)
    select p_switch, l.item_id, l.quantity from app.read_lines(v_items) l;
    perform app.issue_from_team(v_switch.team_id, v_items, 'switch', p_switch);
  end if;
  update public.product_switches set status = 'approved', decided_at = now(), decided_by = auth.uid() where id = p_switch;
  insert into public.approvals (entity_type, entity_id, decision, items, decided_by)
  values ('product_switches', p_switch, 'approved', v_items, auth.uid());
  perform app.notify(v_switch.agent_id, 'switch_approved', 'product_switches', p_switch, jsonb_build_object('customer', v_switch.customer_name));
  perform app.log_activity('switches.approve', 'product_switches', p_switch, jsonb_build_object('items', v_items));
end;
$$;

create or replace function public.reject_switch(p_switch uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_switch public.product_switches;
begin
  if p_reason is null or length(btrim(p_reason)) < 3 then raise exception 'REASON_REQUIRED'; end if;
  select * into v_switch from public.product_switches where id = p_switch for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform app.check_decider(v_switch.agent_id, v_switch.team_id, false);
  if v_switch.status <> 'pending_approval' then raise exception 'ALREADY_DECIDED'; end if;
  update public.product_switches set status = 'rejected', decided_at = now(), decided_by = auth.uid() where id = p_switch;
  insert into public.approvals (entity_type, entity_id, decision, reason, decided_by)
  values ('product_switches', p_switch, 'rejected', btrim(p_reason), auth.uid());
  perform app.notify(v_switch.agent_id, 'switch_rejected', 'product_switches', p_switch,
    jsonb_build_object('customer', v_switch.customer_name, 'reason', btrim(p_reason)));
  perform app.log_activity('switches.reject', 'product_switches', p_switch);
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.notifications enable row level security;
alter table public.approvals enable row level security;
alter table public.product_switches enable row level security;
alter table public.switch_items enable row level security;

revoke all on public.notifications, public.approvals, public.product_switches, public.switch_items from anon, authenticated;
grant select on public.notifications, public.approvals, public.product_switches, public.switch_items to authenticated;

create policy notifications_read on public.notifications for select to authenticated
  using (user_id = auth.uid() and app.is_active_user());
create policy product_switches_read on public.product_switches for select to authenticated
  using (app.in_scope('sales.read', agent_id));
create policy switch_items_read on public.switch_items for select to authenticated
  using (exists (select 1 from public.product_switches w where w.id = switch_id));
create policy approvals_read on public.approvals for select to authenticated
  using ((entity_type = 'sales' and exists (select 1 from public.sales s where s.id = entity_id))
      or (entity_type = 'product_switches' and exists (select 1 from public.product_switches w where w.id = entity_id)));

select app.enable_change_log('public.notifications');
select app.enable_change_log('public.approvals');
select app.enable_change_log('public.product_switches');
select app.enable_change_log('public.switch_items', 'switch_id');

revoke execute on function app.notify(uuid, text, text, uuid, jsonb), app.approvers_for(uuid, uuid), app.agent_name(uuid),
  app.notify_new_sale(), app.notify_stock_issue(), app.notify_new_switch(), app.check_decider(uuid, uuid, boolean),
  app.issue_from_team(uuid, jsonb, text, uuid), app.current_product(uuid) from public;

revoke execute on function public.mark_notifications_read(uuid[]) from public, anon, authenticated, service_role;
revoke execute on function public.approve_sale(uuid, jsonb) from public, anon, authenticated, service_role;
revoke execute on function public.reject_sale(uuid, text) from public, anon, authenticated, service_role;
revoke execute on function public.create_switch(jsonb) from public, anon, authenticated, service_role;
revoke execute on function public.approve_switch(uuid, jsonb) from public, anon, authenticated, service_role;
revoke execute on function public.reject_switch(uuid, text) from public, anon, authenticated, service_role;

grant execute on function public.mark_notifications_read(uuid[]) to authenticated;
grant execute on function public.approve_sale(uuid, jsonb) to authenticated;
grant execute on function public.reject_sale(uuid, text) to authenticated;
grant execute on function public.create_switch(jsonb) to authenticated;
grant execute on function public.approve_switch(uuid, jsonb) to authenticated;
grant execute on function public.reject_switch(uuid, text) to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261025090000', 'approvals_switches');

-- ================================ 20261025120000_product_equipment ================================
-- Phase 8 change (D-39, owner decision 25 Oct 2026): the equipment given at approval depends on the product.
--   FTTA          → exactly 1 WiFi Router
--   FTTH, FTTB    → exactly 1 PDCOM or 1 CALIX
--   LTE           → no equipment from stock
-- Product switches follow the product switched TO. The rule is data (product_equipment), checked in
-- approve_sale / approve_switch before any stock moves.

create table public.product_equipment (
  product_id    uuid not null references public.products (id),
  stock_item_id uuid not null references public.stock_items (id),
  created_at    timestamptz not null default now(),
  created_by    uuid,
  primary key (product_id, stock_item_id)
);
comment on table public.product_equipment is
  'Equipment allowed per product (D-39). A product with rows needs exactly one of them at approval; a product without rows takes none.';

insert into public.product_equipment (product_id, stock_item_id)
select p.id, i.id
from (values ('FTTA', 'WIFI_ROUTER'), ('FTTH', 'PDCOM'), ('FTTH', 'CALIX'), ('FTTB', 'PDCOM'), ('FTTB', 'CALIX')) as r (product, item)
join public.products p on p.code = r.product
join public.stock_items i on i.code = r.item;

alter table public.product_equipment enable row level security;
revoke all on public.product_equipment from anon, authenticated;
grant select on public.product_equipment to authenticated;
create policy product_equipment_read on public.product_equipment for select to authenticated using (app.is_active_user());
select app.enable_change_log('public.product_equipment', 'product_id');

-- Exactly one allowed device when the product has a rule; none when it has none.
create or replace function app.check_equipment(p_product uuid, p_items jsonb)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_needs boolean := exists (select 1 from public.product_equipment where product_id = p_product);
  v_count int := jsonb_array_length(coalesce(p_items, '[]'::jsonb));
begin
  if not v_needs then
    if v_count > 0 then raise exception 'EQUIPMENT_NOT_ALLOWED'; end if;
    return;
  end if;
  if v_count = 0 then raise exception 'EQUIPMENT_REQUIRED'; end if;
  if v_count > 1 or (p_items -> 0 ->> 'quantity') is distinct from '1' then raise exception 'EQUIPMENT_ONE'; end if;
  if not exists (
    select 1 from public.product_equipment
    where product_id = p_product and stock_item_id::text = (p_items -> 0 ->> 'item_id')
  ) then
    raise exception 'EQUIPMENT_NOT_ALLOWED';
  end if;
end;
$$;
revoke execute on function app.check_equipment(uuid, jsonb) from public;

create or replace function public.approve_sale(p_sale uuid, p_items jsonb default '[]'::jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale public.sales;
  v_items jsonb := coalesce(p_items, '[]'::jsonb);
begin
  select * into v_sale from public.sales where id = p_sale for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform app.check_decider(v_sale.agent_id, v_sale.team_id, true);
  if v_sale.status <> 'pending_approval' then raise exception 'ALREADY_DECIDED'; end if;
  if jsonb_typeof(v_items) <> 'array' then raise exception 'INVALID_LINES'; end if;
  perform app.check_equipment(v_sale.product_id, v_items); -- D-39

  if jsonb_array_length(v_items) > 0 then
    insert into public.sale_items (sale_id, stock_item_id, quantity)
    select p_sale, l.item_id, l.quantity from app.read_lines(v_items) l;
    perform app.issue_from_team(v_sale.team_id, v_items, 'sale', p_sale);
  end if;

  update public.sales set status = 'approved', approved_at = now(), approved_by = auth.uid() where id = p_sale;
  insert into public.approvals (entity_type, entity_id, decision, items, decided_by)
  values ('sales', p_sale, 'approved', v_items, auth.uid());
  perform app.notify(v_sale.agent_id, 'sale_approved', 'sales', p_sale, jsonb_build_object('customer', v_sale.customer_name));
  perform app.log_activity('sales.approve', 'sales', p_sale, jsonb_build_object('items', v_items));
end;
$$;

create or replace function public.approve_switch(p_switch uuid, p_items jsonb default '[]'::jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_switch public.product_switches;
  v_items jsonb := coalesce(p_items, '[]'::jsonb);
begin
  select * into v_switch from public.product_switches where id = p_switch for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform app.check_decider(v_switch.agent_id, v_switch.team_id, true);
  if v_switch.status <> 'pending_approval' then raise exception 'ALREADY_DECIDED'; end if;
  if jsonb_typeof(v_items) <> 'array' then raise exception 'INVALID_LINES'; end if;
  perform app.check_equipment(v_switch.to_product_id, v_items); -- D-39
  -- The customer's product may have changed since submission.
  if app.current_product(v_switch.customer_id) is distinct from v_switch.from_product_id then raise exception 'SWITCH_STALE'; end if;

  if jsonb_array_length(v_items) > 0 then
    insert into public.switch_items (switch_id, stock_item_id, quantity)
    select p_switch, l.item_id, l.quantity from app.read_lines(v_items) l;
    perform app.issue_from_team(v_switch.team_id, v_items, 'switch', p_switch);
  end if;
  update public.product_switches set status = 'approved', decided_at = now(), decided_by = auth.uid() where id = p_switch;
  insert into public.approvals (entity_type, entity_id, decision, items, decided_by)
  values ('product_switches', p_switch, 'approved', v_items, auth.uid());
  perform app.notify(v_switch.agent_id, 'switch_approved', 'product_switches', p_switch, jsonb_build_object('customer', v_switch.customer_name));
  perform app.log_activity('switches.approve', 'product_switches', p_switch, jsonb_build_object('items', v_items));
end;
$$;

insert into supabase_migrations.schema_migrations (version, name) values ('20261025120000', 'product_equipment');

-- ================================ 20261025150000_team_leader_self_approval ================================
-- Phase 8 change (D-40, owner decision 25 Oct 2026): a Team Leader / Outdoor Supervisor may approve their OWN sales
-- and give the device from their own team's stock — no Super Admin step. Their own product SWITCHES (and, from Phase 12,
-- refunds) still need Super Admin. Agents still never approve;
-- Super Admins still do not sell (D-38). Every decision stays recorded in `approvals` (who decided, and that it was
-- their own), so self-approved sales can be reviewed (audit rule in Phase 9).

-- Who may decide: retention.review AND (Super Admin, or the leader of the sale's team — now including their own).
-- A Super Admin's own item can only be rejected (cancelled), never approved.
create or replace function app.check_decider(p_agent uuid, p_team uuid, p_approve boolean)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_sa boolean := app.is_super_admin(v_me);
  v_leads boolean := exists (select 1 from public.teams t where t.id = p_team and t.is_active and t.team_leader_id = v_me);
begin
  if not app.has_permission('retention.review') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if v_me = p_agent then
    if v_leads then return; end if;                 -- D-40: Team Leader decides own sale for their team
    if v_sa and not p_approve then return; end if;  -- Super Admin may cancel their own
    raise exception 'SELF_APPROVAL';
  end if;
  if v_sa or v_leads then return; end if;
  raise exception 'not allowed' using errcode = 'insufficient_privilege';
end;
$$;

-- Who is notified of a new SALE: the active leader of its team (also when it is the leader's own sale),
-- else every active Super Admin.
create or replace function app.approvers_for(p_agent uuid, p_team uuid)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  with leader as (
    select t.team_leader_id as id
    from public.teams t join public.user_profiles p on p.id = t.team_leader_id
    where t.id = p_team and t.is_active and p.is_active
  )
  select id from leader
  union all
  select ur.user_id from public.user_roles ur join public.user_profiles p on p.id = ur.user_id
  where ur.role_key = 'super_admin' and p.is_active and not exists (select 1 from leader) and ur.user_id <> p_agent
$$;


-- Switches keep the D-38 rule: nobody decides their own switch (a Team Leader's own goes to Super Admin; a Super
-- Admin may only cancel their own).
create or replace function app.check_switch_decider(p_agent uuid, p_team uuid, p_approve boolean)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_sa boolean := app.is_super_admin(v_me);
begin
  if not app.has_permission('retention.review') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if v_me = p_agent and (p_approve or not v_sa) then
    raise exception 'SELF_APPROVAL';
  end if;
  if v_sa then return; end if;
  if not exists (select 1 from public.teams t where t.id = p_team and t.is_active and t.team_leader_id = v_me) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
end;
$$;

-- Who is notified of a new SWITCH: the team's leader unless it is the leader's own, else every active Super Admin.
create or replace function app.switch_approvers_for(p_agent uuid, p_team uuid)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  with leader as (
    select t.team_leader_id as id
    from public.teams t join public.user_profiles p on p.id = t.team_leader_id
    where t.id = p_team and t.is_active and p.is_active and t.team_leader_id <> p_agent
  )
  select id from leader
  union all
  select ur.user_id from public.user_roles ur join public.user_profiles p on p.id = ur.user_id
  where ur.role_key = 'super_admin' and p.is_active and not exists (select 1 from leader) and ur.user_id <> p_agent
$$;

create or replace function app.notify_new_switch()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.notify(a, 'switch_pending', 'product_switches', new.id,
    jsonb_build_object('customer', new.customer_name, 'agent', app.agent_name(new.agent_id)))
  from app.switch_approvers_for(new.agent_id, new.team_id) a;
  return new;
end;
$$;

create or replace function public.approve_switch(p_switch uuid, p_items jsonb default '[]'::jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_switch public.product_switches;
  v_items jsonb := coalesce(p_items, '[]'::jsonb);
begin
  select * into v_switch from public.product_switches where id = p_switch for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform app.check_switch_decider(v_switch.agent_id, v_switch.team_id, true);
  if v_switch.status <> 'pending_approval' then raise exception 'ALREADY_DECIDED'; end if;
  if jsonb_typeof(v_items) <> 'array' then raise exception 'INVALID_LINES'; end if;
  perform app.check_equipment(v_switch.to_product_id, v_items); -- D-39
  -- The customer's product may have changed since submission.
  if app.current_product(v_switch.customer_id) is distinct from v_switch.from_product_id then raise exception 'SWITCH_STALE'; end if;

  if jsonb_array_length(v_items) > 0 then
    insert into public.switch_items (switch_id, stock_item_id, quantity)
    select p_switch, l.item_id, l.quantity from app.read_lines(v_items) l;
    perform app.issue_from_team(v_switch.team_id, v_items, 'switch', p_switch);
  end if;
  update public.product_switches set status = 'approved', decided_at = now(), decided_by = auth.uid() where id = p_switch;
  insert into public.approvals (entity_type, entity_id, decision, items, decided_by)
  values ('product_switches', p_switch, 'approved', v_items, auth.uid());
  perform app.notify(v_switch.agent_id, 'switch_approved', 'product_switches', p_switch, jsonb_build_object('customer', v_switch.customer_name));
  perform app.log_activity('switches.approve', 'product_switches', p_switch, jsonb_build_object('items', v_items));
end;
$$;

create or replace function public.reject_switch(p_switch uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_switch public.product_switches;
begin
  if p_reason is null or length(btrim(p_reason)) < 3 then raise exception 'REASON_REQUIRED'; end if;
  select * into v_switch from public.product_switches where id = p_switch for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform app.check_switch_decider(v_switch.agent_id, v_switch.team_id, false);
  if v_switch.status <> 'pending_approval' then raise exception 'ALREADY_DECIDED'; end if;
  update public.product_switches set status = 'rejected', decided_at = now(), decided_by = auth.uid() where id = p_switch;
  insert into public.approvals (entity_type, entity_id, decision, reason, decided_by)
  values ('product_switches', p_switch, 'rejected', btrim(p_reason), auth.uid());
  perform app.notify(v_switch.agent_id, 'switch_rejected', 'product_switches', p_switch,
    jsonb_build_object('customer', v_switch.customer_name, 'reason', btrim(p_reason)));
  perform app.log_activity('switches.reject', 'product_switches', p_switch);
end;
$$;

revoke execute on function app.check_decider(uuid, uuid, boolean), app.approvers_for(uuid, uuid),
  app.check_switch_decider(uuid, uuid, boolean), app.switch_approvers_for(uuid, uuid), app.notify_new_switch() from public;

insert into supabase_migrations.schema_migrations (version, name) values ('20261025150000', 'team_leader_self_approval');

-- ================================ 20261026090000_audit_cases ================================
-- =============================================================================
-- Phase 9 — Duplicate detection, audit cases and alerts (SDD §11, §18; FR-AUD-01…08; D-13, D-23, D-41)
--
-- audit_rules        : every rule with its enable flag and thresholds (Super Admin changes them, logged).
-- audit_cases        : investigations. Open → Under Review → Confirmed Issue / False Positive → Resolved.
-- audit_case_links   : what a case is about (events, sales, customers, agents). Append-only.
-- audit_case_history : every state change, assignment and note. Append-only.
-- email_outbox       : email copies of audit alerts, sent by the server (no phone or Index in any email).
--
-- Events are grouped into a case automatically (same customer — or, without a customer, same agent — within
-- 30 days) or a case is opened by hand. Only Super Admin or the assigned Auditor changes a case (FR-AUD-07);
-- nobody edits or deletes events, cases' identity, links or history (FR-AUD-05).
-- Effects (FR-AUD-08): Open / Under Review → linked agents on hold; Confirmed Issue → linked sales ineligible;
-- False Positive → none. Exposed to the eligibility service (Phase 10) as app.agent_audit_hold() and
-- app.sale_audit_state().
--
-- Owner choices (26 Oct 2026, D-41): MULTI_AGENT_ATTEMPT and POST_APPROVAL_EDIT on; BURST off; Team Leaders'
-- self-approved sales (D-40) recorded as SELF_APPROVED events only (no case, no hold). Refined the same day:
-- MULTI_AGENT_ATTEMPT counts New sales and blocked attempts only (a Retention by another agent is normal) and
-- holds only the agent who made the attempt; Super Admin corrections of a customer's phone / Index / name are
-- IDENTITY_CORRECTED events only (no case, no hold); events for the same customer / agent are serialised with
-- an advisory lock so concurrent events join one case.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Rules
-- ---------------------------------------------------------------------------
create table public.audit_rules (
  code        text primary key check (code ~ '^[A-Z][A-Z0-9_]{2,62}$'),
  name        text not null check (length(btrim(name)) between 3 and 80),
  description text not null check (length(btrim(description)) between 3 and 300),
  severity    text not null check (severity in ('info', 'low', 'medium', 'high')),
  enabled     boolean not null,
  can_disable boolean not null default true,       -- false = core rule required by the BRD (always on)
  opens_case  boolean not null,                    -- false = event only (no case, no hold)
  threshold   jsonb not null default '{}'::jsonb check (jsonb_typeof(threshold) = 'object'),
  sort_order  int not null default 0,
  updated_at  timestamptz not null default now(),
  updated_by  uuid,
  constraint audit_rules_core_on check (can_disable or enabled)
);
create trigger audit_rules_touch before update on public.audit_rules for each row execute function app.touch_updated();
comment on table public.audit_rules is 'Audit rules with enable flags and thresholds (SDD §11.2). Changed only through public.audit_rule_update.';

insert into public.audit_rules (code, name, description, severity, enabled, can_disable, opens_case, threshold, sort_order) values
  ('DUP_PHONE', 'Duplicate phone number', 'A New sale used a phone number that already belongs to a customer. The sale was blocked.', 'high', true, false, true, '{}', 10),
  ('DUP_INDEX', 'Duplicate Index Number', 'A New sale used an Index Number that already belongs to a customer. The sale was blocked.', 'high', true, false, true, '{}', 20),
  ('IDENTITY_CONFLICT', 'Identity conflict', 'A Retention sale used a phone and Index of different customers, or a name that does not match. The sale was blocked.', 'high', true, false, true, '{}', 30),
  ('SAME_MONTH', 'Second sale in the same month', 'A sale was attempted for a customer who already has a sale this month. The sale was blocked.', 'high', true, false, true, '{}', 40),
  ('SWITCH_MISMATCH', 'Product switch mismatch', 'A product switch used details that do not match one existing customer and product. The switch was blocked.', 'medium', true, false, true, '{}', 50),
  ('MULTI_AGENT_ATTEMPT', 'Several agents, same customer', 'A customer registered as New by one agent was attempted again by a different agent within a short period. Normal Retention sales are not counted.', 'medium', true, true, true, '{"agents": 2, "days": 30}', 60),
  ('BURST', 'Too many sales too fast', 'One agent registered many sales within a few minutes.', 'medium', false, true, true, '{"sales": 5, "minutes": 30}', 70),
  ('POST_APPROVAL_EDIT', 'Edit after approval', 'An approved sale itself was changed after approval.', 'medium', true, true, true, '{}', 80),
  ('IDENTITY_CORRECTED', 'Customer details corrected', 'Super Admin corrected the phone, Index or name of a customer with an approved sale, with a reason. Recorded for review only; no case, no hold.', 'low', true, true, false, '{}', 85),
  ('SELF_APPROVED', 'Self-approved sale', 'A Team Leader approved their own sale (allowed by D-40). Recorded for review only; no case, no hold.', 'low', true, true, false, '{}', 90);

-- ---------------------------------------------------------------------------
-- Cases, links, history
-- ---------------------------------------------------------------------------
create table public.audit_cases (
  id            uuid primary key default gen_random_uuid(),
  case_no       bigint generated always as identity unique,
  title         text not null check (length(btrim(title)) between 3 and 200),
  rule_code     text references public.audit_rules (code),   -- null = opened by hand
  group_key     text,                                         -- 'customer:<id>' / 'agent:<id>'; null = manual
  status        text not null default 'open'
                  check (status in ('open', 'under_review', 'confirmed_issue', 'false_positive', 'resolved')),
  outcome       text check (outcome in ('confirmed_issue', 'false_positive')),
  assigned_to   uuid references public.user_profiles (id),
  opened_by     uuid,                                         -- null = opened automatically
  opened_at     timestamptz not null default now(),
  last_event_at timestamptz not null default now(),
  resolved_at   timestamptz,
  updated_at    timestamptz not null default now(),
  constraint audit_cases_outcome check (case status
    when 'open' then outcome is null
    when 'under_review' then outcome is null
    when 'resolved' then outcome is not null
    else outcome = status end)
);
create index audit_cases_group_idx on public.audit_cases (group_key, status);
create index audit_cases_status_idx on public.audit_cases (status, last_event_at desc);
create index audit_cases_assigned_idx on public.audit_cases (assigned_to, status);
comment on table public.audit_cases is
  'Audit investigations (SDD §11.3, D-13). Changed only through the audit_case_* functions; never deleted.';

-- A case's identity never changes; only state, outcome, assignment and timestamps move (FR-AUD-05).
create or replace function app.audit_case_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id <> old.id or new.case_no <> old.case_no or new.title <> old.title
     or new.rule_code is distinct from old.rule_code or new.group_key is distinct from old.group_key
     or new.opened_by is distinct from old.opened_by or new.opened_at <> old.opened_at then
    raise exception 'AUDIT_CASE_IMMUTABLE' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
create trigger audit_cases_guard before update on public.audit_cases for each row execute function app.audit_case_guard();
create trigger audit_cases_no_delete before delete on public.audit_cases for each row execute function app.prevent_change();
create trigger audit_cases_no_truncate before truncate on public.audit_cases for each statement execute function app.prevent_change();

create table public.audit_case_links (
  case_id     uuid not null references public.audit_cases (id),
  entity_type text not null check (entity_type in ('audit_events', 'sales', 'customers', 'user_profiles', 'product_switches')),
  entity_id   uuid not null,
  added_at    timestamptz not null default now(),
  added_by    uuid,
  primary key (case_id, entity_type, entity_id)
);
create index audit_case_links_entity_idx on public.audit_case_links (entity_type, entity_id);
create trigger audit_case_links_append_only before update or delete on public.audit_case_links for each row execute function app.prevent_change();
create trigger audit_case_links_no_truncate before truncate on public.audit_case_links for each statement execute function app.prevent_change();
comment on table public.audit_case_links is 'What a case is about: events, sales, customers, agents (user_profiles). Append-only.';

create table public.audit_case_history (
  id          uuid primary key default gen_random_uuid(),
  case_id     uuid not null references public.audit_cases (id),
  at          timestamptz not null default now(),
  actor_id    uuid,                                         -- null = the system
  action      text not null check (action in ('opened', 'status', 'assigned', 'note', 'linked')),
  from_status text,
  to_status   text,
  assigned_to uuid,
  note        text not null check (length(btrim(note)) between 1 and 1000)
);
create index audit_case_history_case_idx on public.audit_case_history (case_id, at);
create trigger audit_case_history_append_only before update or delete on public.audit_case_history for each row execute function app.prevent_change();
create trigger audit_case_history_no_truncate before truncate on public.audit_case_history for each statement execute function app.prevent_change();
comment on table public.audit_case_history is 'Every state change, assignment and note on a case, with who and when. Append-only.';

-- ---------------------------------------------------------------------------
-- Notifications: audit kinds (SDD §18) + email outbox
-- ---------------------------------------------------------------------------
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in ('sale_pending', 'sale_approved',
  'sale_rejected', 'switch_pending', 'switch_approved', 'switch_rejected', 'stock_to_accept', 'audit_alert', 'audit_case_assigned'));
alter table public.notifications drop constraint notifications_entity_type_check;
alter table public.notifications add constraint notifications_entity_type_check
  check (entity_type in ('sales', 'product_switches', 'stock_transfers', 'audit_cases'));

create table public.email_outbox (
  id              uuid primary key default gen_random_uuid(),
  notification_id uuid references public.notifications (id),
  user_id         uuid not null references public.user_profiles (id),
  to_email        text,
  subject         text not null check (length(subject) <= 200),
  body            text not null check (length(body) <= 2000),
  link_path       text not null check (link_path ~ '^/[a-z0-9/_-]*$'),
  status          text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed', 'skipped')),
  attempts        int not null default 0 check (attempts between 0 and 20),
  last_error      text check (last_error is null or length(last_error) <= 300),
  created_at      timestamptz not null default now(),
  sent_at         timestamptz
);
create index email_outbox_status_idx on public.email_outbox (status, created_at);
comment on table public.email_outbox is
  'Email copies of audit alerts (D-23). Sent by the server with the secret key (T-25). No phone or Index in any email.';

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function app.super_admins()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select ur.user_id from public.user_roles ur join public.user_profiles p on p.id = ur.user_id
  where ur.role_key = 'super_admin' and p.is_active
$$;

create or replace function app.rule_enabled(p_code text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select enabled from public.audit_rules where code = p_code), false)
$$;

-- Record a rule hit from inside the system (triggers, checks). Skipped when the rule is switched off.
-- The actor is the session user (may be null for maintenance run in the SQL Editor).
create or replace function app.rule_event(p_rule text, p_attempted jsonb, p_matched_type text, p_matched_id uuid, p_context jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not app.rule_enabled(p_rule) then return null; end if;
  insert into public.audit_events (rule_code, severity, actor_id, attempted_values, matched_entity_type, matched_entity_id, context)
  select p_rule, r.severity, auth.uid(), coalesce(p_attempted, '{}'::jsonb), p_matched_type, p_matched_id, coalesce(p_context, '{}'::jsonb)
  from public.audit_rules r where r.code = p_rule
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function app.case_link(p_case uuid, p_type text, p_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.audit_case_links (case_id, entity_type, entity_id, added_by)
  select p_case, p_type, p_id, auth.uid() where p_id is not null
  on conflict do nothing
$$;

-- Link a sale with its agent and customer.
create or replace function app.case_link_sale(p_case uuid, p_sale uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale record;
begin
  select agent_id, customer_id into v_sale from public.sales where id = p_sale;
  if not found then return; end if;
  perform app.case_link(p_case, 'sales', p_sale);
  perform app.case_link(p_case, 'user_profiles', v_sale.agent_id);
  perform app.case_link(p_case, 'customers', v_sale.customer_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Automatic grouping of events into cases + Super Admin alert (FR-AUD-02, SDD §11.3)
-- ---------------------------------------------------------------------------
create or replace function app.on_audit_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.audit_rules;
  v_customer uuid;
  v_agent uuid;
  v_key text;
  v_case uuid;
  v_no bigint;
  v_new boolean := false;
begin
  select * into r from public.audit_rules where code = new.rule_code;
  if not found or not r.opens_case then return null; end if;

  v_customer := case when new.matched_entity_type = 'customers' then new.matched_entity_id end;
  v_agent := coalesce(nullif(new.context ->> 'agent_id', '')::uuid, new.actor_id);
  v_key := coalesce('customer:' || v_customer, 'agent:' || v_agent, 'event:' || new.id);
  -- Two events for the same customer / agent at the same moment wait for each other, so they join one case.
  perform pg_advisory_xact_lock(hashtext('audit_case:' || v_key));

  select id, case_no into v_case, v_no from public.audit_cases
   where group_key = v_key and status in ('open', 'under_review') and last_event_at >= new.occurred_at - interval '30 days'
   order by opened_at desc limit 1
   for update;

  if v_case is null then
    insert into public.audit_cases (title, rule_code, group_key, last_event_at)
    values (r.name, r.code, v_key, new.occurred_at)
    returning id, case_no into v_case, v_no;
    insert into public.audit_case_history (case_id, action, to_status, note)
    values (v_case, 'opened', 'open', 'Opened automatically: ' || r.name);
    v_new := true;
  else
    update public.audit_cases set last_event_at = greatest(last_event_at, new.occurred_at), updated_at = now() where id = v_case;
    insert into public.audit_case_history (case_id, action, note) values (v_case, 'linked', 'New event added: ' || r.name);
  end if;

  perform app.case_link(v_case, 'audit_events', new.id);
  perform app.case_link(v_case, 'customers', v_customer);
  if v_agent is not null and exists (select 1 from public.user_profiles where id = v_agent) then
    perform app.case_link(v_case, 'user_profiles', v_agent);
  end if;
  if nullif(new.context ->> 'sale_id', '') is not null then
    perform app.case_link_sale(v_case, (new.context ->> 'sale_id')::uuid);
  end if;
  if new.matched_entity_type = 'sales' then perform app.case_link_sale(v_case, new.matched_entity_id); end if;

  -- In-app (and email) alert to every active Super Admin and the assigned Auditor. No phone or Index.
  perform app.notify(u.id, 'audit_alert', 'audit_cases', v_case,
    jsonb_build_object('rule', r.code, 'rule_name', r.name, 'case_no', v_no::text, 'new_case', v_new::text))
  from (select app.super_admins() as id
        union
        select assigned_to from public.audit_cases where id = v_case and assigned_to is not null) u;
  return null;
end;
$$;
create trigger audit_events_case after insert on public.audit_events for each row execute function app.on_audit_event();

-- Email copy of audit notifications (subject + body without phone or Index; the link is added at send time).
create or replace function app.queue_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
  v_subject text;
  v_body text;
begin
  if new.kind not in ('audit_alert', 'audit_case_assigned') then return null; end if;
  select email into v_email from auth.users where id = new.user_id;
  if new.kind = 'audit_alert' then
    v_subject := 'Audit alert: ' || coalesce(new.data ->> 'rule_name', 'rule') || ' (case #' || coalesce(new.data ->> 'case_no', '?') || ')';
    v_body := 'A new audit alert needs review in Sogasho Outdoor.' || chr(10) || 'Rule: ' || coalesce(new.data ->> 'rule_name', '-')
      || chr(10) || 'Case: #' || coalesce(new.data ->> 'case_no', '?')
      || chr(10) || 'A duplicate attempt is a risk indicator, not proof of fraud. Open the case to review it.';
  else
    v_subject := 'Audit case #' || coalesce(new.data ->> 'case_no', '?') || ' assigned to you';
    v_body := 'An audit case was assigned to you in Sogasho Outdoor.' || chr(10) || 'Case: #' || coalesce(new.data ->> 'case_no', '?')
      || ' - ' || coalesce(new.data ->> 'title', '');
  end if;
  insert into public.email_outbox (notification_id, user_id, to_email, subject, body, link_path, status)
  values (new.id, new.user_id, v_email, left(v_subject, 200), left(v_body, 2000), '/audit/cases/' || new.entity_id,
    -- Agents' internal sign-in addresses (T-16) cannot receive email.
    case when v_email is null or v_email ilike '%@phone.%' then 'skipped' else 'pending' end);
  return null;
end;
$$;
create trigger notifications_email after insert on public.notifications for each row execute function app.queue_email();

-- ---------------------------------------------------------------------------
-- Additional rules (SDD §11.2)
-- ---------------------------------------------------------------------------
-- MULTI_AGENT_ATTEMPT: a customer's New sale and blocked attempts (duplicates, conflicts, mismatches) come from
-- ≥ N different agents within D days. Retention sales are NOT counted (a renewal with another agent is normal).
-- Checked when an attempt is blocked; one event per customer per window; only the attempting agent is linked
-- (put on hold) — the others are listed in the event.
create or replace function app.check_multi_agent(p_customer uuid, p_agent uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t jsonb;
  v_days int;
  v_min int;
  v_agents uuid[];
begin
  if p_customer is null or not app.rule_enabled('MULTI_AGENT_ATTEMPT') then return; end if;
  select threshold into v_t from public.audit_rules where code = 'MULTI_AGENT_ATTEMPT';
  v_days := coalesce((v_t ->> 'days')::int, 30);
  v_min := coalesce((v_t ->> 'agents')::int, 2);
  if exists (select 1 from public.audit_events where rule_code = 'MULTI_AGENT_ATTEMPT' and matched_entity_type = 'customers'
             and matched_entity_id = p_customer and occurred_at >= now() - make_interval(days => v_days)) then
    return;
  end if;
  select array_agg(distinct a) into v_agents from (
    select agent_id as a from public.sales
     where customer_id = p_customer and customer_type = 'new' and submitted_at >= now() - make_interval(days => v_days)
    union all
    select actor_id from public.audit_events
     where matched_entity_type = 'customers' and matched_entity_id = p_customer and actor_id is not null
       and rule_code in ('DUP_PHONE', 'DUP_INDEX', 'IDENTITY_CONFLICT', 'SAME_MONTH', 'SWITCH_MISMATCH')
       and occurred_at >= now() - make_interval(days => v_days)
  ) x where a is not null;
  if coalesce(cardinality(v_agents), 0) < v_min then return; end if;
  perform app.rule_event('MULTI_AGENT_ATTEMPT',
    jsonb_build_object('agents', cardinality(v_agents), 'days', v_days,
      'agent_names', (select jsonb_agg(full_name order by full_name) from public.user_profiles where id = any (v_agents))),
    'customers', p_customer, jsonb_build_object('source', 'check_multi_agent', 'agent_id', p_agent));
end;
$$;

-- BURST: ≥ N sales by one agent within M minutes. One event per agent per window.
create or replace function app.check_burst(p_agent uuid, p_sale uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t jsonb;
  v_n int;
  v_m int;
  v_count int;
begin
  if not app.rule_enabled('BURST') then return; end if;
  select threshold into v_t from public.audit_rules where code = 'BURST';
  v_n := coalesce((v_t ->> 'sales')::int, 5);
  v_m := coalesce((v_t ->> 'minutes')::int, 30);
  select count(*) into v_count from public.sales where agent_id = p_agent and submitted_at >= now() - make_interval(mins => v_m);
  if v_count < v_n then return; end if;
  if exists (select 1 from public.audit_events where rule_code = 'BURST' and context ->> 'agent_id' = p_agent::text
             and occurred_at >= now() - make_interval(mins => v_m)) then
    return;
  end if;
  perform app.rule_event('BURST', jsonb_build_object('sales', v_count, 'minutes', v_m), null, null,
    jsonb_build_object('source', 'check_burst', 'agent_id', p_agent, 'sale_id', p_sale));
end;
$$;

create or replace function app.on_sale_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.check_burst(new.agent_id, new.id);
  return null;
end;
$$;
create trigger sales_audit_rules after insert on public.sales for each row execute function app.on_sale_insert();

create or replace function app.on_attempt_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.rule_code in ('DUP_PHONE', 'DUP_INDEX', 'IDENTITY_CONFLICT', 'SAME_MONTH', 'SWITCH_MISMATCH')
     and new.matched_entity_type = 'customers' then
    perform app.check_multi_agent(new.matched_entity_id, new.actor_id);
  end if;
  return null;
end;
$$;
create trigger audit_events_multi_agent after insert on public.audit_events for each row execute function app.on_attempt_event();

-- IDENTITY_CORRECTED: a customer's phone / Index / name corrected (Super Admin, with a reason) after one of
-- their sales was approved. Event only — no case, no hold (D-41).
create or replace function app.identity_corrected(p_customer uuid, p_attempted jsonb, p_source text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale record;
begin
  select id, agent_id into v_sale from public.sales where customer_id = p_customer and status = 'approved'
   order by approved_at desc nulls last limit 1;
  if not found then return; end if;
  perform app.rule_event('IDENTITY_CORRECTED', p_attempted, 'customers', p_customer,
    jsonb_build_object('source', p_source, 'agent_id', v_sale.agent_id, 'sale_id', v_sale.id));
end;
$$;

create or replace function app.on_identifier_replaced()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.is_current and not new.is_current and new.replaced_at is not null then
    perform app.identity_corrected(new.customer_id,
      jsonb_build_object('field', new.kind, 'old_value', old.value, 'reason', new.replace_reason), 'change_customer_identifier');
  end if;
  return null;
end;
$$;
create trigger customer_identifiers_post_approval after update on public.customer_identifiers
  for each row execute function app.on_identifier_replaced();

create or replace function app.on_customer_renamed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.full_name is distinct from old.full_name then
    perform app.identity_corrected(new.id, jsonb_build_object('field', 'name', 'old_value', old.full_name, 'new_value', new.full_name), 'customers');
  end if;
  return null;
end;
$$;
create trigger customers_post_approval after update on public.customers for each row execute function app.on_customer_renamed();

-- POST_APPROVAL_EDIT: an approved sale itself changed (the system never does this) → case + hold.
create or replace function app.on_approved_sale_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_changed text[];
begin
  if old.status <> 'approved' or new.status <> 'approved' then return null; end if;
  select array_agg(n.key order by n.key) into v_changed
  from jsonb_each(to_jsonb(new) - 'updated_at' - 'updated_by') n
  where n.value is distinct from (to_jsonb(old) -> n.key);
  if v_changed is null then return null; end if;
  perform app.rule_event('POST_APPROVAL_EDIT', jsonb_build_object('field', 'sale', 'changed', to_jsonb(v_changed)), 'customers', new.customer_id,
    jsonb_build_object('source', 'sales', 'agent_id', new.agent_id, 'sale_id', new.id));
  return null;
end;
$$;
create trigger sales_post_approval after update on public.sales for each row execute function app.on_approved_sale_changed();

-- SELF_APPROVED: a Team Leader approved their own sale (D-40). Event only.
create or replace function app.on_sale_decision()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale record;
begin
  if new.entity_type <> 'sales' or new.decision <> 'approved' then return null; end if;
  select agent_id, customer_id into v_sale from public.sales where id = new.entity_id;
  if v_sale.agent_id = new.decided_by then
    perform app.rule_event('SELF_APPROVED', jsonb_build_object('items', new.items), 'sales', new.entity_id,
      jsonb_build_object('source', 'approve_sale', 'agent_id', v_sale.agent_id, 'customer_id', v_sale.customer_id));
  end if;
  return null;
end;
$$;
create trigger approvals_self_approved after insert on public.approvals for each row execute function app.on_sale_decision();

-- ---------------------------------------------------------------------------
-- Effects for the eligibility service (Phase 10) and payroll (Phase 16) — FR-AUD-08
-- ---------------------------------------------------------------------------
create or replace function app.agent_audit_hold(p_agent uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.audit_case_links l join public.audit_cases c on c.id = l.case_id
    where l.entity_type = 'user_profiles' and l.entity_id = p_agent and c.status in ('open', 'under_review'))
$$;
comment on function app.agent_audit_hold(uuid) is 'True while the agent is linked to an Open or Under Review case (payroll line on hold).';

-- 'confirmed_issue' (ineligible) / 'on_hold' / null.
create or replace function app.sale_audit_state(p_sale uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when exists (select 1 from public.audit_case_links l join public.audit_cases c on c.id = l.case_id
                 where l.entity_type = 'sales' and l.entity_id = p_sale and c.outcome = 'confirmed_issue') then 'confirmed_issue'
    when exists (select 1 from public.audit_case_links l join public.audit_cases c on c.id = l.case_id
                 where l.entity_type = 'sales' and l.entity_id = p_sale and c.status in ('open', 'under_review'))
      or app.agent_audit_hold((select agent_id from public.sales where id = p_sale)) then 'on_hold'
  end
$$;
comment on function app.sale_audit_state(uuid) is 'Audit effect on a sale: confirmed_issue = ineligible, on_hold = payroll hold, null = none.';

-- ---------------------------------------------------------------------------
-- Case management — Super Admin, or the Auditor assigned to the case (FR-AUD-07)
-- ---------------------------------------------------------------------------
create or replace function app.can_manage_case(p_assigned uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_active_user() and coalesce(app.in_scope('audit.manage', p_assigned), false)
$$;

create or replace function app.case_note(p_note text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_note is null or length(btrim(p_note)) < 3 then raise exception 'NOTE_REQUIRED'; end if;
  return left(btrim(p_note), 1000);
end;
$$;

create or replace function public.audit_case_set_status(p_case uuid, p_status text, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.audit_cases;
  v_note text;
begin
  select * into v_case from public.audit_cases where id = p_case for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if not app.can_manage_case(v_case.assigned_to) then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  v_note := app.case_note(p_note);
  if not ((v_case.status = 'open' and p_status = 'under_review')
       or (v_case.status = 'under_review' and p_status in ('confirmed_issue', 'false_positive'))
       or (v_case.status in ('confirmed_issue', 'false_positive') and p_status = 'resolved')) then
    raise exception 'INVALID_TRANSITION';
  end if;
  update public.audit_cases
     set status = p_status,
         outcome = case when p_status in ('confirmed_issue', 'false_positive') then p_status else outcome end,
         resolved_at = case when p_status = 'resolved' then now() else resolved_at end,
         updated_at = now()
   where id = p_case;
  insert into public.audit_case_history (case_id, actor_id, action, from_status, to_status, note)
  values (p_case, auth.uid(), 'status', v_case.status, p_status, v_note);
  perform app.log_activity('audit.case_status', 'audit_cases', p_case, jsonb_build_object('from', v_case.status, 'to', p_status));
end;
$$;

create or replace function public.audit_case_add_note(p_case uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_assigned uuid;
begin
  select assigned_to into v_assigned from public.audit_cases where id = p_case;
  if not found then raise exception 'NOT_FOUND'; end if;
  if not app.can_manage_case(v_assigned) then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  insert into public.audit_case_history (case_id, actor_id, action, note) values (p_case, auth.uid(), 'note', app.case_note(p_note));
end;
$$;

-- Super Admin assigns (or unassigns, p_user null) a case to an active Auditor or Super Admin.
create or replace function public.audit_case_assign(p_case uuid, p_user uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.audit_cases;
  v_name text;
begin
  if not app.is_active_user() or app.permission_scope('audit.manage') is distinct from 'all' then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select * into v_case from public.audit_cases where id = p_case for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_case.status = 'resolved' then raise exception 'CASE_RESOLVED'; end if;
  if p_user is not null and not exists (
    select 1 from public.user_profiles p join public.user_roles ur on ur.user_id = p.id
    where p.id = p_user and p.is_active and ur.role_key in ('auditor', 'super_admin')) then
    raise exception 'ASSIGNEE_INVALID';
  end if;
  if p_user is not distinct from v_case.assigned_to then return; end if;
  update public.audit_cases set assigned_to = p_user, updated_at = now() where id = p_case;
  select full_name into v_name from public.user_profiles where id = p_user;
  insert into public.audit_case_history (case_id, actor_id, action, assigned_to, note)
  values (p_case, auth.uid(), 'assigned', p_user,
    coalesce(nullif(left(btrim(coalesce(p_note, '')), 1000), ''), case when p_user is null then 'Unassigned' else 'Assigned to ' || v_name end));
  if p_user is not null and p_user <> auth.uid() then
    perform app.notify(p_user, 'audit_case_assigned', 'audit_cases', p_case,
      jsonb_build_object('case_no', v_case.case_no::text, 'title', v_case.title));
  end if;
  perform app.log_activity('audit.case_assign', 'audit_cases', p_case, jsonb_build_object('assigned_to', p_user));
end;
$$;

-- Manual case (Super Admin), optionally about one sale (its agent and customer are linked too).
create or replace function public.audit_case_create(p_title text, p_note text, p_sale uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case uuid;
  v_title text := btrim(coalesce(p_title, ''));
begin
  if not app.is_active_user() or app.permission_scope('audit.manage') is distinct from 'all' then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if length(v_title) < 3 or length(v_title) > 200 then raise exception 'TITLE_REQUIRED'; end if;
  if p_sale is not null and not exists (select 1 from public.sales where id = p_sale) then raise exception 'NOT_FOUND'; end if;
  insert into public.audit_cases (title, opened_by) values (v_title, auth.uid()) returning id into v_case;
  insert into public.audit_case_history (case_id, actor_id, action, to_status, note)
  values (v_case, auth.uid(), 'opened', 'open', app.case_note(p_note));
  if p_sale is not null then perform app.case_link_sale(v_case, p_sale); end if;
  perform app.log_activity('audit.case_create', 'audit_cases', v_case, jsonb_build_object('sale', p_sale));
  return v_case;
end;
$$;

-- Rules: enable / disable and thresholds (Super Admin, settings.manage; logged). Core rules stay on.
create or replace function public.audit_rule_update(p_code text, p_enabled boolean, p_threshold jsonb default '{}'::jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.audit_rules;
  v_t jsonb := '{}'::jsonb;
  v_a int;
  v_b int;
begin
  if not app.is_active_user() or not app.has_permission('settings.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select * into r from public.audit_rules where code = p_code for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if not r.can_disable and not coalesce(p_enabled, false) then raise exception 'RULE_REQUIRED'; end if;
  begin
    if p_code = 'MULTI_AGENT_ATTEMPT' then
      v_a := (p_threshold ->> 'agents')::int; v_b := (p_threshold ->> 'days')::int;
      if v_a is null or v_a not between 2 and 10 or v_b is null or v_b not between 1 and 90 then raise exception 'THRESHOLD_INVALID'; end if;
      v_t := jsonb_build_object('agents', v_a, 'days', v_b);
    elsif p_code = 'BURST' then
      v_a := (p_threshold ->> 'sales')::int; v_b := (p_threshold ->> 'minutes')::int;
      if v_a is null or v_a not between 2 and 50 or v_b is null or v_b not between 5 and 1440 then raise exception 'THRESHOLD_INVALID'; end if;
      v_t := jsonb_build_object('sales', v_a, 'minutes', v_b);
    end if;
  exception when invalid_text_representation or numeric_value_out_of_range then
    raise exception 'THRESHOLD_INVALID';
  end;
  update public.audit_rules set enabled = coalesce(p_enabled, false), threshold = v_t, updated_by = auth.uid() where code = p_code;
  perform app.log_activity('audit.rule_update', 'audit_rules', null,
    jsonb_build_object('code', p_code, 'enabled', coalesce(p_enabled, false), 'threshold', v_t));
end;
$$;

-- Email queue status for the audit screen (counts only).
create or replace function public.email_outbox_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_active_user() or app.permission_scope('audit.manage') is distinct from 'all' then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return (select jsonb_build_object(
    'pending', count(*) filter (where status in ('pending', 'sending')),
    'failed', count(*) filter (where status = 'failed'),
    'sent', count(*) filter (where status = 'sent'))
    from public.email_outbox);
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS — reads only; every write goes through the functions and triggers above.
-- ---------------------------------------------------------------------------
alter table public.audit_rules enable row level security;
alter table public.audit_cases enable row level security;
alter table public.audit_case_links enable row level security;
alter table public.audit_case_history enable row level security;
alter table public.email_outbox enable row level security;
revoke all on public.audit_rules, public.audit_cases, public.audit_case_links, public.audit_case_history, public.email_outbox
  from anon, authenticated, service_role;
grant select on public.audit_rules, public.audit_cases, public.audit_case_links, public.audit_case_history to authenticated, service_role;
-- The server's email sender (secret key, T-25) reads the queue and records the result.
grant select, update on public.email_outbox to service_role;

create policy audit_rules_read on public.audit_rules for select to authenticated
  using (app.is_active_user() and (app.has_permission('audit.read') or app.has_permission('settings.manage')));
create policy audit_cases_read on public.audit_cases for select to authenticated
  using (app.is_active_user() and app.has_permission('audit.read'));
create policy audit_case_links_read on public.audit_case_links for select to authenticated
  using (app.is_active_user() and app.has_permission('audit.read'));
create policy audit_case_history_read on public.audit_case_history for select to authenticated
  using (app.is_active_user() and app.has_permission('audit.read'));
-- email_outbox: no policy for authenticated — nobody reads it through the API except the server.

select app.enable_change_log('public.audit_rules', 'code');
select app.enable_change_log('public.audit_cases');
select app.enable_change_log('public.audit_case_links', 'case_id');
select app.enable_change_log('public.audit_case_history');
select app.enable_change_log('public.email_outbox', 'id', 'to_email');

revoke execute on function app.audit_case_guard(), app.super_admins(), app.rule_enabled(text),
  app.rule_event(text, jsonb, text, uuid, jsonb), app.case_link(uuid, text, uuid), app.case_link_sale(uuid, uuid),
  app.on_audit_event(), app.queue_email(), app.check_multi_agent(uuid, uuid), app.check_burst(uuid, uuid),
  app.on_sale_insert(), app.on_attempt_event(), app.identity_corrected(uuid, jsonb, text), app.on_identifier_replaced(),
  app.on_customer_renamed(), app.on_approved_sale_changed(), app.on_sale_decision(), app.agent_audit_hold(uuid),
  app.sale_audit_state(uuid), app.can_manage_case(uuid), app.case_note(text) from public;

revoke execute on function public.audit_case_set_status(uuid, text, text), public.audit_case_add_note(uuid, text),
  public.audit_case_assign(uuid, uuid, text), public.audit_case_create(text, text, uuid),
  public.audit_rule_update(text, boolean, jsonb), public.email_outbox_summary() from public, anon, authenticated, service_role;
grant execute on function public.audit_case_set_status(uuid, text, text), public.audit_case_add_note(uuid, text),
  public.audit_case_assign(uuid, uuid, text), public.audit_case_create(text, text, uuid),
  public.audit_rule_update(text, boolean, jsonb), public.email_outbox_summary() to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261026090000', 'audit_cases');

-- ================================ 20261103090000_dashboard ================================
-- Phase 10 — Operational dashboard (Roadmap Phase 10; BRD §8.2, §9.1, §9.3; SDD §14.1–14.2; D-42)
--
--  * app.eligible_sale_facts() / app.eligible_sales(month): the ONE eligible-sale definition (D-06), used by
--    the dashboard now and by targets, payroll and rankings later. A sale is eligible when it is approved,
--    not reversed, not linked to a Confirmed-issue audit case and is a sale (switches live in their own table).
--    Counting month = sale month if approved by the payroll cutoff (day N of the next month, end of day EAT),
--    otherwise the business month of approval. on_hold = linked to an open case (Phase 9), still counted.
--  * Dashboard read functions (SECURITY DEFINER, scope from dashboard.read: own / team / all). Aggregation
--    happens here, on the server (SDD §14.2); nothing is stored.
--  * City target (D-42) = active Sales Agents + active Team Leaders of the city × performance_target_units
--    (Settings) until Phase 14 adds individual agent targets. No city or branch target table.
--  * Owner decisions (D-42): Team Leaders may no longer sell in another city (sales.override_city removed);
--    Stock Officers see only the stock part (dashboard.read removed; stock cards use stock.read).

-- ---------------------------------------------------------------------------
-- Permission changes (D-42)
-- ---------------------------------------------------------------------------
delete from public.role_permissions where role_key = 'team_leader' and permission_key = 'sales.override_city';
delete from public.role_permissions where role_key = 'stock_officer' and permission_key = 'dashboard.read';

create index if not exists sales_status_month_idx on public.sales (status, sale_month);

-- ---------------------------------------------------------------------------
-- Reporting period (EAT). basis 'month' = counting months from_month..to_month (eligible rule);
-- basis 'date' = approved sales by submission date from_date..to_date (today, this week, custom range).
-- ---------------------------------------------------------------------------
create or replace function app.dashboard_period(p jsonb)
returns table (basis text, from_date date, to_date date, from_month date, to_month date)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
  v_month date := date_trunc('month', v_today)::date;
  v_prev date := (date_trunc('month', v_today) - interval '1 month')::date;
  v_start text;
  v_from date;
  v_to date;
begin
  case coalesce(p ->> 'period', 'month')
    when 'month' then
      return query select 'month'::text, v_month, v_today, v_month, v_month;
    when 'prev_month' then
      return query select 'month'::text, v_prev, v_month - 1, v_prev, v_prev;
    when 'ytd' then
      return query select 'month'::text, date_trunc('year', v_today)::date, v_today, date_trunc('year', v_today)::date, v_month;
    when 'today' then
      return query select 'date'::text, v_today, v_today, null::date, null::date;
    when 'week' then
      select value #>> '{}' into v_start from public.app_settings where key = 'week_start_day';
      v_from := v_today - ((extract(dow from v_today)::int
        - (array_position(array['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'], coalesce(v_start, 'saturday')) - 1)
        + 7) % 7);
      return query select 'date'::text, v_from, v_today, null::date, null::date;
    when 'custom' then
      begin
        v_from := (p ->> 'from')::date;
        v_to := (p ->> 'to')::date;
      exception when others then
        raise exception 'PERIOD_INVALID';
      end;
      if v_from is null or v_to is null or v_from > v_to or v_to > v_today or v_to - v_from > 366 then
        raise exception 'PERIOD_INVALID';
      end if;
      return query select 'date'::text, v_from, v_to, null::date, null::date;
    else
      raise exception 'PERIOD_INVALID';
  end case;
end;
$$;

-- ---------------------------------------------------------------------------
-- The eligible-sale definition (BRD §8.2, SDD §14.1, D-06)
-- ---------------------------------------------------------------------------
create or replace function app.eligible_sale_facts()
returns table (
  sale_id uuid, agent_id uuid, team_id uuid, city_id uuid, branch_id uuid, product_id uuid, customer_type text,
  amount numeric, sale_month date, submitted_on date, approved_at timestamptz, counting_month date, on_hold boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with cutoff as (
    select coalesce((select (value #>> '{}')::int from public.app_settings where key = 'payroll_cutoff_day'), 3) as days
  ),
  case_sales as (
    select l.entity_id,
           bool_or(c.outcome = 'confirmed_issue') as confirmed,
           bool_or(c.status in ('open', 'under_review')) as open
    from public.audit_case_links l join public.audit_cases c on c.id = l.case_id
    where l.entity_type = 'sales'
    group by l.entity_id
  ),
  held_agents as (
    select distinct l.entity_id
    from public.audit_case_links l join public.audit_cases c on c.id = l.case_id
    where l.entity_type = 'user_profiles' and c.status in ('open', 'under_review')
  )
  select s.id, s.agent_id, s.team_id, s.city_id, s.branch_id, s.product_id, s.customer_type, s.amount_collected,
         s.sale_month, (s.submitted_at at time zone 'Africa/Mogadishu')::date, s.approved_at,
         case when s.approved_at < ((s.sale_month + interval '1 month' + make_interval(days => cutoff.days))::timestamp
                                    at time zone 'Africa/Mogadishu')
              then s.sale_month
              else app.business_month(s.approved_at) end,
         coalesce(cs.open, false) or exists (select 1 from held_agents h where h.entity_id = s.agent_id)
  from public.sales s
  cross join cutoff
  left join case_sales cs on cs.entity_id = s.id
  where s.status = 'approved'
    and s.approved_at is not null
    and not coalesce(cs.confirmed, false)
$$;
comment on function app.eligible_sale_facts() is
  'Every eligible sale with its counting month (BRD §8.2): approved, not reversed, not Confirmed issue; payroll cutoff applied. on_hold = open audit case.';

create or replace function app.eligible_sales(p_month date)
returns table (
  sale_id uuid, agent_id uuid, team_id uuid, city_id uuid, branch_id uuid, product_id uuid, customer_type text,
  amount numeric, sale_month date, submitted_on date, approved_at timestamptz, counting_month date, on_hold boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select * from app.eligible_sale_facts() f where f.counting_month = date_trunc('month', p_month)::date
$$;
comment on function app.eligible_sales(date) is
  'Eligible sales counted in one month — the shared definition for dashboard, targets, payroll and rankings (D-06).';

-- ---------------------------------------------------------------------------
-- Scope: the users whose records the caller may see for a permission (same rules as app.in_scope)
-- ---------------------------------------------------------------------------
create or replace function app.scope_users(p_permission text)
returns table (user_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_scope text := app.permission_scope(p_permission);
  v_me uuid := auth.uid();
begin
  if v_scope = 'all' then
    return query select u.id from public.user_profiles u;
  elsif v_scope = 'city' then
    return query select u.id from public.user_profiles u
      where u.id = v_me or u.city_id = (select me.city_id from public.user_profiles me where me.id = v_me);
  elsif v_scope = 'team' then
    return query select v_me
      union select tm.user_id from public.team_members tm join public.teams t on t.id = tm.team_id
            where t.team_leader_id = v_me and t.is_active;
  elsif v_scope = 'own' then
    return query select v_me;
  end if;
end;
$$;

-- Dimension filters from the request: city_id, branch_id, agent_id, product_id (null / '' = all).
create or replace function app.dashboard_filter(p jsonb, p_key text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
begin
  return nullif(p ->> p_key, '')::uuid;
exception when others then
  raise exception 'FILTER_INVALID';
end;
$$;

-- Eligible sales the caller may see, with the dimension filters applied (no period).
create or replace function app.dashboard_facts(p jsonb)
returns table (
  sale_id uuid, agent_id uuid, team_id uuid, city_id uuid, branch_id uuid, product_id uuid, customer_type text,
  amount numeric, sale_month date, submitted_on date, approved_at timestamptz, counting_month date, on_hold boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select f.* from app.eligible_sale_facts() f
  where f.agent_id in (select su.user_id from app.scope_users('dashboard.read') su)
    and (app.dashboard_filter(p, 'city_id') is null or f.city_id = app.dashboard_filter(p, 'city_id'))
    and (app.dashboard_filter(p, 'branch_id') is null or f.branch_id = app.dashboard_filter(p, 'branch_id'))
    and (app.dashboard_filter(p, 'agent_id') is null or f.agent_id = app.dashboard_filter(p, 'agent_id'))
    and (app.dashboard_filter(p, 'product_id') is null or f.product_id = app.dashboard_filter(p, 'product_id'))
$$;

-- Submitted sales (everything not rejected or reversed: approved + waiting for approval) the caller may see.
create or replace function app.dashboard_submitted(p jsonb)
returns table (
  sale_id uuid, agent_id uuid, city_id uuid, branch_id uuid, product_id uuid, customer_type text, amount numeric,
  status text, sale_month date, submitted_on date
)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.agent_id, s.city_id, s.branch_id, s.product_id, s.customer_type, s.amount_collected, s.status, s.sale_month,
         (s.submitted_at at time zone 'Africa/Mogadishu')::date
  from public.sales s
  where s.status in ('approved', 'pending_approval')
    and s.agent_id in (select su.user_id from app.scope_users('dashboard.read') su)
    and (app.dashboard_filter(p, 'city_id') is null or s.city_id = app.dashboard_filter(p, 'city_id'))
    and (app.dashboard_filter(p, 'branch_id') is null or s.branch_id = app.dashboard_filter(p, 'branch_id'))
    and (app.dashboard_filter(p, 'agent_id') is null or s.agent_id = app.dashboard_filter(p, 'agent_id'))
    and (app.dashboard_filter(p, 'product_id') is null or s.product_id = app.dashboard_filter(p, 'product_id'))
$$;

-- Buckets (one sale can be in several):
--   overall · month (this counting month) · last_month · period (selected period, see app.dashboard_period)
--   submitted_month (submitted this month, approved or waiting) · submitted_period · pending (waiting now).
create or replace function app.dashboard_tagged(p jsonb)
returns table (
  bucket text, sale_id uuid, agent_id uuid, city_id uuid, branch_id uuid, product_id uuid, customer_type text,
  amount numeric, counting_month date, on_hold boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with r as (select * from app.dashboard_period(p)),
  m as (select app.business_month(now()) as cur),
  f as (select * from app.dashboard_facts(p)),
  s as (select * from app.dashboard_submitted(p))
  select 'overall', f.sale_id, f.agent_id, f.city_id, f.branch_id, f.product_id, f.customer_type, f.amount, f.counting_month, f.on_hold from f
  union all
  select 'month', f.sale_id, f.agent_id, f.city_id, f.branch_id, f.product_id, f.customer_type, f.amount, f.counting_month, f.on_hold
    from f, m where f.counting_month = m.cur
  union all
  select 'last_month', f.sale_id, f.agent_id, f.city_id, f.branch_id, f.product_id, f.customer_type, f.amount, f.counting_month, f.on_hold
    from f, m where f.counting_month = (m.cur - interval '1 month')::date
  union all
  select 'period', f.sale_id, f.agent_id, f.city_id, f.branch_id, f.product_id, f.customer_type, f.amount, f.counting_month, f.on_hold
    from f, r
    where (r.basis = 'month' and f.counting_month between r.from_month and r.to_month)
       or (r.basis = 'date' and f.submitted_on between r.from_date and r.to_date)
  union all
  select 'submitted_month', s.sale_id, s.agent_id, s.city_id, s.branch_id, s.product_id, s.customer_type, s.amount, null::date, false
    from s, m where s.sale_month = m.cur
  union all
  select 'submitted_period', s.sale_id, s.agent_id, s.city_id, s.branch_id, s.product_id, s.customer_type, s.amount, null::date, false
    from s, r
    where (r.basis = 'month' and s.sale_month between r.from_month and r.to_month)
       or (r.basis = 'date' and s.submitted_on between r.from_date and r.to_date)
  union all
  select 'pending', s.sale_id, s.agent_id, s.city_id, s.branch_id, s.product_id, s.customer_type, s.amount, null::date, false
    from s where s.status = 'pending_approval'
$$;

create or replace function app.require_permission(p_permission text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.has_permission(p_permission) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Public read functions (dashboard.read)
-- ---------------------------------------------------------------------------

-- Period, settings and freshness for the screen.
create or replace function public.dashboard_context(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
begin
  if not app.is_active_user() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  select * into r from app.dashboard_period(p);
  return jsonb_build_object(
    'basis', r.basis, 'from_date', r.from_date, 'to_date', r.to_date, 'from_month', r.from_month, 'to_month', r.to_month,
    'current_month', app.business_month(now()),
    'today', (now() at time zone 'Africa/Mogadishu')::date,
    'cutoff_day', coalesce((select (value #>> '{}')::int from public.app_settings where key = 'payroll_cutoff_day'), 3),
    'target_units', coalesce((select (value #>> '{}')::int from public.app_settings where key = 'performance_target_units'), 20),
    'baseline_units', coalesce((select (value #>> '{}')::int from public.app_settings where key = 'performance_baseline_units'), 15),
    'scope', app.permission_scope('dashboard.read'),
    'generated_at', now());
end;
$$;

-- Units, revenue, New and Retention per bucket, overall and by city / branch / product / agent.
create or replace function public.dashboard_figures(p jsonb)
returns table (
  bucket text, dim text, key uuid, label text, parent uuid,
  units int, revenue numeric, new_units int, retention_units int, on_hold_units int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_permission('dashboard.read');
  return query
  with g as (
    select t.bucket as b,
           case when grouping(t.city_id) = 0 then 'city' when grouping(t.branch_id) = 0 then 'branch'
                when grouping(t.product_id) = 0 then 'product' when grouping(t.agent_id) = 0 then 'agent' else 'total' end as d,
           coalesce(case when grouping(t.city_id) = 0 then t.city_id end, case when grouping(t.branch_id) = 0 then t.branch_id end,
                    case when grouping(t.product_id) = 0 then t.product_id end, case when grouping(t.agent_id) = 0 then t.agent_id end) as k,
           count(*)::int as u, coalesce(sum(t.amount), 0)::numeric as rev,
           (count(*) filter (where t.customer_type = 'new'))::int as nu,
           (count(*) filter (where t.customer_type = 'retention'))::int as ru,
           (count(*) filter (where t.on_hold))::int as hu
    from app.dashboard_tagged(p) t
    group by grouping sets ((t.bucket), (t.bucket, t.city_id), (t.bucket, t.branch_id), (t.bucket, t.product_id), (t.bucket, t.agent_id))
  )
  select g.b, g.d, g.k,
         case g.d when 'city' then c.name when 'branch' then br.name when 'product' then pr.code when 'agent' then up.full_name end,
         case g.d when 'branch' then br.city_id end,
         g.u, g.rev, g.nu, g.ru, g.hu
  from g
  left join public.cities c on g.d = 'city' and c.id = g.k
  left join public.branches br on g.d = 'branch' and br.id = g.k
  left join public.products pr on g.d = 'product' and pr.id = g.k
  left join public.user_profiles up on g.d = 'agent' and up.id = g.k;
end;
$$;

-- Monthly trend (counting months), overall and by product and city, for the last p_months months.
create or replace function public.dashboard_trend(p jsonb, p_months int default 12)
returns table (month date, dim text, key uuid, label text, units int, revenue numeric, new_units int, retention_units int)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_to date := app.business_month(now());
  v_from date := (app.business_month(now()) - make_interval(months => least(greatest(coalesce(p_months, 12), 1), 36) - 1))::date;
begin
  perform app.require_permission('dashboard.read');
  return query
  with g as (
    select f.counting_month as m,
           case when grouping(f.product_id) = 0 then 'product' when grouping(f.city_id) = 0 then 'city' else 'total' end as d,
           coalesce(case when grouping(f.product_id) = 0 then f.product_id end, case when grouping(f.city_id) = 0 then f.city_id end) as k,
           count(*)::int as u, coalesce(sum(f.amount), 0)::numeric as rev,
           (count(*) filter (where f.customer_type = 'new'))::int as nu,
           (count(*) filter (where f.customer_type = 'retention'))::int as ru
    from app.dashboard_facts(p) f
    where f.counting_month between v_from and v_to
    group by grouping sets ((f.counting_month), (f.counting_month, f.product_id), (f.counting_month, f.city_id))
  )
  select g.m, g.d, g.k, case g.d when 'product' then pr.code when 'city' then c.name end, g.u, g.rev, g.nu, g.ru
  from g
  left join public.products pr on g.d = 'product' and pr.id = g.k
  left join public.cities c on g.d = 'city' and c.id = g.k;
end;
$$;

-- People who carry a target (D-42): active Sales Agents and Team Leaders the caller may see, in their city.
create or replace function public.dashboard_people(p jsonb)
returns table (user_id uuid, full_name text, city_id uuid, team_name text, is_team_leader boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_permission('dashboard.read');
  return query
  select u.id, u.full_name, u.city_id,
         coalesce((select t.name from public.teams t where t.team_leader_id = u.id and t.is_active order by t.name limit 1),
                  (select t.name from public.team_members tm join public.teams t on t.id = tm.team_id where tm.user_id = u.id order by t.name limit 1)),
         exists (select 1 from public.user_roles ur where ur.user_id = u.id and ur.role_key = 'team_leader')
  from public.user_profiles u
  where u.is_active
    and exists (select 1 from public.user_roles ur where ur.user_id = u.id and ur.role_key in ('agent', 'team_leader'))
    and u.id in (select su.user_id from app.scope_users('dashboard.read') su)
    and (app.dashboard_filter(p, 'city_id') is null or u.city_id = app.dashboard_filter(p, 'city_id'))
    and (app.dashboard_filter(p, 'agent_id') is null or u.id = app.dashboard_filter(p, 'agent_id'));
end;
$$;

-- Sellers for the agent filter: people the caller may see who sell or have sold.
create or replace function public.dashboard_agents()
returns table (user_id uuid, full_name text, city_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_permission('dashboard.read');
  return query
  select u.id, u.full_name, u.city_id
  from public.user_profiles u
  where u.id in (select su.user_id from app.scope_users('dashboard.read') su)
    and (exists (select 1 from public.user_roles ur where ur.user_id = u.id and ur.role_key in ('agent', 'team_leader'))
         or exists (select 1 from public.sales s where s.agent_id = u.id))
  order by u.full_name;
end;
$$;

-- The sales behind a figure (BRD §9.3 drill-down): same buckets and filters as dashboard_figures.
create or replace function public.dashboard_sales_list(p jsonb, p_bucket text)
returns table (
  sale_id uuid, submitted_at timestamptz, approved_at timestamptz, counting_month date, status text, agent_name text,
  customer_name text, product_code text, customer_type text, amount numeric, city_name text, branch_name text, on_hold boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_permission('dashboard.read');
  if p_bucket not in ('overall', 'month', 'last_month', 'period', 'submitted_month', 'submitted_period', 'pending') then
    raise exception 'BUCKET_INVALID';
  end if;
  return query
  select s.id, s.submitted_at, s.approved_at, t.counting_month, s.status, up.full_name, s.customer_name, pr.code, s.customer_type,
         s.amount_collected, c.name, br.name, t.on_hold
  from app.dashboard_tagged(p) t
  join public.sales s on s.id = t.sale_id
  join public.user_profiles up on up.id = s.agent_id
  join public.products pr on pr.id = s.product_id
  join public.cities c on c.id = s.city_id
  join public.branches br on br.id = s.branch_id
  where t.bucket = p_bucket
  order by s.submitted_at desc
  limit 500;
end;
$$;

-- Stock received (Central Store, company-wide) and issued to customers, per item, in the period's dates.
-- Received only for stock.read 'all'; issued follows the caller's stock locations and the city / branch /
-- agent / product filters (through the sale or switch it was issued for). Agents (stock.read own) get nothing.
create or replace function public.dashboard_stock(p jsonb)
returns table (item_id uuid, code text, name text, received int, issued int)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_scope text := app.permission_scope('stock.read');
  r record;
  v_t0 timestamptz;
  v_t1 timestamptz;
begin
  if v_scope is null or v_scope = 'own' then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select * into r from app.dashboard_period(p);
  v_t0 := r.from_date::timestamp at time zone 'Africa/Mogadishu';
  v_t1 := (r.to_date + 1)::timestamp at time zone 'Africa/Mogadishu';
  return query
  with issues as (
    select m.item_id, m.quantity
    from public.stock_movements m
    left join public.sales s on m.ref_type = 'sale' and s.id = m.ref_id
    left join public.product_switches w on m.ref_type = 'switch' and w.id = m.ref_id
    where m.movement_type = 'issue' and m.occurred_at >= v_t0 and m.occurred_at < v_t1
      and app.can_read_location(m.from_location_id)
      and (app.dashboard_filter(p, 'city_id') is null or coalesce(s.city_id, w.city_id) = app.dashboard_filter(p, 'city_id'))
      and (app.dashboard_filter(p, 'branch_id') is null or coalesce(s.branch_id, w.branch_id) = app.dashboard_filter(p, 'branch_id'))
      and (app.dashboard_filter(p, 'agent_id') is null or coalesce(s.agent_id, w.agent_id) = app.dashboard_filter(p, 'agent_id'))
      and (app.dashboard_filter(p, 'product_id') is null or coalesce(s.product_id, w.to_product_id) = app.dashboard_filter(p, 'product_id'))
  ),
  receipts as (
    select m.item_id, m.quantity
    from public.stock_movements m join public.stock_locations l on l.id = m.to_location_id and l.kind = 'central'
    where m.movement_type = 'receipt' and m.occurred_at >= v_t0 and m.occurred_at < v_t1
  )
  select i.id, i.code, i.display_name,
         case when v_scope = 'all' then coalesce((select sum(x.quantity) from receipts x where x.item_id = i.id), 0)::int end,
         coalesce((select sum(x.quantity) from issues x where x.item_id = i.id), 0)::int
  from public.stock_items i
  where i.is_active
  order by i.sort_order, i.code;
end;
$$;

-- Audit figures (audit.read): duplicate attempts in the period, open cases, cases open longer than 7 days.
create or replace function public.dashboard_audit(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
begin
  perform app.require_permission('audit.read');
  select * into r from app.dashboard_period(p);
  return jsonb_build_object(
    'duplicate_attempts', (select count(*) from public.audit_events e
      where e.rule_code in ('DUP_PHONE', 'DUP_INDEX')
        and e.occurred_at >= (r.from_date::timestamp at time zone 'Africa/Mogadishu')
        and e.occurred_at < ((r.to_date + 1)::timestamp at time zone 'Africa/Mogadishu')),
    'open_cases', (select count(*) from public.audit_cases c where c.status in ('open', 'under_review')),
    'older_than_7_days', (select count(*) from public.audit_cases c
      where c.status in ('open', 'under_review') and c.opened_at < now() - interval '7 days'));
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke execute on function app.dashboard_period(jsonb), app.eligible_sale_facts(), app.eligible_sales(date),
  app.scope_users(text), app.dashboard_filter(jsonb, text), app.dashboard_facts(jsonb), app.dashboard_submitted(jsonb),
  app.dashboard_tagged(jsonb), app.require_permission(text) from public;

revoke execute on function public.dashboard_context(jsonb), public.dashboard_figures(jsonb), public.dashboard_trend(jsonb, int),
  public.dashboard_people(jsonb), public.dashboard_agents(), public.dashboard_sales_list(jsonb, text),
  public.dashboard_stock(jsonb), public.dashboard_audit(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.dashboard_context(jsonb), public.dashboard_figures(jsonb), public.dashboard_trend(jsonb, int),
  public.dashboard_people(jsonb), public.dashboard_agents(), public.dashboard_sales_list(jsonb, text),
  public.dashboard_stock(jsonb), public.dashboard_audit(jsonb) to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261103090000', 'dashboard');

-- ================================ 20261104090000_readiness ================================
-- Phase 11 — Pilot readiness (Roadmap Phase 11; SDD §19, §26.3; R-10, R-11)
--
--  * app.readiness_report(city): the automated go-live checks for a pilot city — every active product priced,
--    districts, agents with city / team / team stock, teams with an active leader and stock, Settings values,
--    Super Admin and Stock Officer accounts, opening stock received and accepted, SMS code on, no test data.
--  * app.opening_stock_summary(): per item, what was received and where it is now; `difference` must be 0
--    (received + adjustments = held + in transit + issued + removed). The Stock Officer compares `received`
--    with the physical count (R-11).
--  * Public wrappers for the Settings → Pilot readiness page (settings.manage; opening stock also anyone with stock.read all:
--    Stock Officer, Finance, Auditor).
--    The app functions can also be run directly in the SQL Editor (supabase/checks/readiness.sql).

-- ---------------------------------------------------------------------------
-- Readiness checks
-- ---------------------------------------------------------------------------
create or replace function app.readiness_report(p_city uuid)
returns table (check_key text, required boolean, ok boolean, n int, detail jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
  v_names jsonb;
  v_count int;
begin
  if not exists (select 1 from public.cities where id = p_city) then raise exception 'NOT_FOUND'; end if;

  -- Every active product has at least one active plan with a price in force today (FR-CONF-01, D-34).
  select coalesce(jsonb_agg(p.code order by p.sort_order), '[]'::jsonb), count(*) into v_names, v_count
  from public.products p
  where p.is_active and not exists (
    select 1 from public.plans pl join public.plan_prices pp on pp.plan_id = pl.id
    where pl.product_id = p.id and pl.is_active and pp.effective_from <= v_today
      and (pp.effective_to is null or pp.effective_to >= v_today));
  return query select 'products_priced'::text, true, v_count = 0, v_count, v_names;

  -- Districts for the city (FR-USER-10).
  select count(*) into v_count from public.districts d where d.city_id = p_city and d.is_active;
  return query select 'city_districts'::text, true, v_count > 0, v_count, '[]'::jsonb;

  -- Teams of the city: at least one, each with an active Team Leader and a team stock (D-35).
  select count(*) into v_count from public.teams t where t.city_id = p_city and t.is_active;
  return query select 'city_teams'::text, true, v_count > 0, v_count, '[]'::jsonb;

  select coalesce(jsonb_agg(t.name order by t.name), '[]'::jsonb), count(*) into v_names, v_count
  from public.teams t
  where t.city_id = p_city and t.is_active
    and (not exists (select 1 from public.user_profiles u join public.user_roles ur on ur.user_id = u.id
                     where u.id = t.team_leader_id and u.is_active and ur.role_key = 'team_leader')
         or not exists (select 1 from public.stock_locations l where l.team_id = t.id));
  return query select 'teams_ready'::text, true, v_count = 0, v_count, v_names;

  -- Active Sales Agents of the city (or with no city): city set, in one active team of that city with stock.
  select coalesce(jsonb_agg(u.full_name order by u.full_name), '[]'::jsonb), count(*) into v_names, v_count
  from public.user_profiles u
  where u.is_active
    and exists (select 1 from public.user_roles ur where ur.user_id = u.id and ur.role_key = 'agent')
    and (u.city_id = p_city or u.city_id is null)
    and (u.city_id is null or not exists (
      select 1 from public.team_members tm join public.teams t on t.id = tm.team_id
      join public.stock_locations l on l.team_id = t.id
      where tm.user_id = u.id and t.is_active and t.city_id = u.city_id));
  return query select 'agents_ready'::text, true, v_count = 0, v_count, v_names;

  select count(*) into v_count from public.user_profiles u
  where u.is_active and u.city_id = p_city
    and exists (select 1 from public.user_roles ur where ur.user_id = u.id and ur.role_key = 'agent');
  return query select 'city_agents'::text, true, v_count > 0, v_count, '[]'::jsonb;

  -- Settings that payroll and performance depend on (SDD §8.3).
  select coalesce(jsonb_agg(k order by k), '[]'::jsonb), count(*) into v_names, v_count
  from unnest(array['temp_base_salary', 'incentive_threshold', 'incentive_rate', 'payroll_cutoff_day',
                    'performance_target_units', 'performance_baseline_units', 'free_month_amount', 'week_start_day']) k
  where not exists (select 1 from public.app_settings s where s.key = k and s.value is not null and s.value <> 'null'::jsonb);
  if v_count = 0 and (
       (select (value #>> '{}')::numeric from public.app_settings where key = 'temp_base_salary') <= 0
    or (select (value #>> '{}')::numeric from public.app_settings where key = 'performance_baseline_units')
       >= (select (value #>> '{}')::numeric from public.app_settings where key = 'performance_target_units')) then
    v_names := '["values"]'::jsonb;
    v_count := 1;
  end if;
  return query select 'settings'::text, true, v_count = 0, v_count, v_names;

  select count(*) into v_count from public.app_settings where key = 'otp_enabled' and value = 'true'::jsonb;
  return query select 'otp_enabled'::text, true, v_count = 1, v_count, '[]'::jsonb;

  -- People: Super Admins (two recommended, so one can stand in) and a Stock Officer.
  select count(*) into v_count from public.user_profiles u join public.user_roles ur on ur.user_id = u.id
  where u.is_active and ur.role_key = 'super_admin';
  return query select 'super_admins'::text, false, v_count >= 2, v_count, '[]'::jsonb;

  select count(*) into v_count from public.user_profiles u join public.user_roles ur on ur.user_id = u.id
  where u.is_active and ur.role_key = 'stock_officer';
  return query select 'stock_officer'::text, true, v_count > 0, v_count, '[]'::jsonb;

  -- Opening stock: every active item received into the Central Store; nothing waiting for acceptance (R-11).
  select coalesce(jsonb_agg(i.display_name order by i.sort_order), '[]'::jsonb), count(*) into v_names, v_count
  from public.stock_items i
  where i.is_active and not exists (select 1 from public.stock_movements m where m.item_id = i.id and m.movement_type = 'receipt');
  return query select 'opening_stock_received'::text, true, v_count = 0, v_count, v_names;

  select count(*) into v_count from public.stock_transfers t where t.status = 'sent';
  return query select 'deliveries_accepted'::text, true, v_count = 0, v_count, '[]'::jsonb;

  select coalesce(jsonb_agg(t.name order by t.name), '[]'::jsonb), count(*) into v_names, v_count
  from public.teams t join public.stock_locations l on l.team_id = t.id
  where t.city_id = p_city and t.is_active
    and not exists (select 1 from public.stock_items i where i.is_active and app.location_balance(l.id, i.id) > 0);
  return query select 'teams_have_stock'::text, false, v_count = 0, v_count, v_names;

  -- No test data in production: test-looking accounts or customers (names only, never phones).
  select coalesce(jsonb_agg(x.name order by x.name), '[]'::jsonb), count(*) into v_names, v_count
  from (
    select u.full_name as name from public.user_profiles u left join auth.users a on a.id = u.id
    where u.full_name ~* '\mtest\M' or a.email ~* '(@|\.)example\.|\.test$|\.invalid$'
    union all
    select c.full_name from public.customers c where c.full_name ~* '\mtest\M'
  ) x;
  return query select 'no_test_data'::text, true, v_count = 0, v_count, v_names;
end;
$$;
comment on function app.readiness_report(uuid) is
  'Pilot go-live checks for one city (Roadmap Phase 11). required = must pass before go-live; the rest are advice.';

-- ---------------------------------------------------------------------------
-- Opening stock reconciliation (R-11): per item, received vs where it is now
-- ---------------------------------------------------------------------------
create or replace function app.opening_stock_summary()
returns table (
  item_id uuid, code text, name text, received int, adjusted int, central int, faulty int, teams int,
  in_transit int, issued int, removed int, difference int
)
language sql
stable
security definer
set search_path = ''
as $$
  with mv as (
    select m.item_id,
      coalesce(sum(m.quantity) filter (where m.movement_type = 'receipt'), 0) as received,
      coalesce(sum(m.quantity) filter (where m.movement_type = 'adjustment' and m.to_location_id is not null), 0)
        - coalesce(sum(m.quantity) filter (where m.movement_type = 'adjustment' and m.from_location_id is not null), 0) as adjusted,
      coalesce(sum(m.quantity) filter (where m.movement_type = 'issue'), 0) as issued,
      coalesce(sum(m.quantity) filter (where m.to_location_id is null and m.movement_type not in ('issue', 'adjustment')), 0) as removed
    from public.stock_movements m
    group by m.item_id
  ),
  held as (
    select i.id as item_id,
      coalesce(sum(app.location_balance(l.id, i.id)) filter (where l.kind = 'central'), 0) as central,
      coalesce(sum(app.location_balance(l.id, i.id)) filter (where l.kind = 'faulty'), 0) as faulty,
      coalesce(sum(app.location_balance(l.id, i.id)) filter (where l.kind = 'team'), 0) as teams
    from public.stock_items i cross join public.stock_locations l
    group by i.id
  ),
  transit as (
    select tl.item_id, sum(tl.quantity) as qty
    from public.stock_transfers t join public.stock_transfer_lines tl on tl.transfer_id = t.id
    where t.status = 'sent'
    group by tl.item_id
  )
  select i.id, i.code, i.display_name,
    coalesce(mv.received, 0)::int, coalesce(mv.adjusted, 0)::int, h.central::int, h.faulty::int, h.teams::int,
    coalesce(tr.qty, 0)::int, coalesce(mv.issued, 0)::int, coalesce(mv.removed, 0)::int,
    (coalesce(mv.received, 0) + coalesce(mv.adjusted, 0) - coalesce(mv.issued, 0) - coalesce(mv.removed, 0)
      - h.central - h.faulty - h.teams - coalesce(tr.qty, 0))::int
  from public.stock_items i
  join held h on h.item_id = i.id
  left join mv on mv.item_id = i.id
  left join transit tr on tr.item_id = i.id
  where i.is_active
  order by i.sort_order, i.code
$$;
comment on function app.opening_stock_summary() is
  'Per item: received, adjustments, held (central / faulty / teams), in transit, issued, removed; difference must be 0 (R-11).';

-- ---------------------------------------------------------------------------
-- Public wrappers (Settings → Pilot readiness)
-- ---------------------------------------------------------------------------
create or replace function public.readiness_report(p_city uuid)
returns table (check_key text, required boolean, ok boolean, n int, detail jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_active_user() or not app.has_permission('settings.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query select * from app.readiness_report(p_city);
end;
$$;

create or replace function public.opening_stock_summary()
returns table (
  item_id uuid, code text, name text, received int, adjusted int, central int, faulty int, teams int,
  in_transit int, issued int, removed int, difference int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_active_user()
     or not (app.has_permission('settings.manage') or app.permission_scope('stock.read') = 'all') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query select * from app.opening_stock_summary();
end;
$$;

revoke execute on function app.readiness_report(uuid), app.opening_stock_summary() from public;
revoke execute on function public.readiness_report(uuid), public.opening_stock_summary() from public, anon, authenticated, service_role;
grant execute on function public.readiness_report(uuid), public.opening_stock_summary() to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261104090000', 'readiness');

-- ================================ 20261107090000_refunds ================================
-- Phase 12 — Refunds (BRD §6.5 FR-REF-01…08, BR-03, D-15, D-40; SDD §10.5; Roadmap Phase 12; T-28).
--
-- refunds                       : one request per sale at a time (pending or approved); rejected ones stay as history
--                                 and a new request may follow. Snapshot of customer name, product, branch and the
--                                 amount collected; phone and Index stay on the customer (never copied).
-- payroll_pending_adjustments   : the payroll hook (FR-REF-07). A refund approved after the sale's counting month was
--                                 finalized creates a negative adjustment waiting for the next payroll run (Phase 16
--                                 consumes it). Before finalization the sale simply stops being eligible.
-- public.create_refund          : agents (own sales), Team Leaders (team, their own included), Super Admin (all).
-- public.decide_refund          : Super Admin only (refunds.approve); never a refund one requested. Approve sets the
--                                 sale to 'reversed' (never deleted); reject changes nothing.
-- public.refund_record_return   : Stock Officer (stock.transfer) records the device coming back, linked to the refund.
-- public.refunds_to_collect     : approved refunds whose devices have not all come back (Stock → Returns).
-- public.refund_equipment       : given / returned per refund the caller may see (Refunds page).
-- HIGH_REFUND_RATE              : audit rule, off by default (agent refund rate over a window).
-- Also: opening-stock reconciliation counts devices returned by customers (Phase 11 fix).

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.refunds (
  id                uuid primary key default gen_random_uuid(),
  client_request_id uuid not null,
  sale_id           uuid not null references public.sales (id),
  agent_id          uuid not null references public.user_profiles (id),   -- the sale's agent (scope)
  team_id           uuid references public.teams (id),
  customer_id       uuid not null references public.customers (id),
  customer_name     text not null,                                       -- as on the sale
  product_id        uuid not null references public.products (id),
  branch_id         uuid not null references public.branches (id),       -- the sale's branch (FR-SALE-22)
  amount_collected  numeric(10, 2) not null,                             -- the sale's amount (snapshot)
  amount            numeric(10, 2) not null check (amount > 0),
  reason            text not null check (reason in ('out_of_boundary', 'technical_delay', 'refused', 'no_signal', 'other')),
  note              text check (note is null or length(note) <= 500),
  status            text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  requested_by      uuid not null references public.user_profiles (id),
  requested_at      timestamptz not null default now(),
  decided_by        uuid references public.user_profiles (id),
  decided_at        timestamptz,
  decision_note     text check (decision_note is null or length(decision_note) <= 500),
  counting_month    date,                                                -- the sale's counting month at approval
  payroll_effect    text check (payroll_effect in ('excluded', 'adjustment')),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  updated_by        uuid,
  constraint refunds_request_unique unique (client_request_id),
  constraint refunds_amount_max check (amount <= amount_collected),
  constraint refunds_other_note check (reason <> 'other' or length(btrim(coalesce(note, ''))) >= 3),
  constraint refunds_decided check ((status = 'pending') = (decided_by is null and decided_at is null)),
  constraint refunds_effect check ((status = 'approved') = (payroll_effect is not null and counting_month is not null))
);
-- One live refund per sale (FR-REF / SDD §8.3); a rejected request stays as history (T-28).
create unique index refunds_one_per_sale on public.refunds (sale_id) where status in ('pending', 'approved');
create index refunds_status_idx on public.refunds (status, requested_at desc);
create index refunds_agent_idx on public.refunds (agent_id, requested_at desc);
create trigger refunds_touch before update on public.refunds for each row execute function app.touch_updated();
comment on table public.refunds is
  'Refund requests (BRD §6.5). Written only by public.create_refund / public.decide_refund; approval reverses the sale (never deletes it).';

-- Decided refunds never change again.
create or replace function app.refund_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then raise exception 'refunds cannot be deleted'; end if;
  if old.status <> 'pending' then raise exception 'a decided refund cannot be changed'; end if;
  if new.sale_id <> old.sale_id or new.amount <> old.amount or new.reason <> old.reason
     or new.requested_by <> old.requested_by or new.requested_at <> old.requested_at then
    raise exception 'a refund request cannot be edited';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
create trigger refunds_guard before update or delete on public.refunds for each row execute function app.refund_guard();

create table public.payroll_pending_adjustments (
  id             uuid primary key default gen_random_uuid(),
  source_type    text not null check (source_type in ('refund')),
  source_id      uuid not null,
  sale_id        uuid not null references public.sales (id),
  agent_id       uuid not null references public.user_profiles (id),
  original_month date not null,                     -- the finalized counting month the sale was paid in
  units_delta    int not null check (units_delta < 0),
  revenue_delta  numeric(10, 2) not null check (revenue_delta < 0),
  reason         text not null,
  created_at     timestamptz not null default now(),
  constraint payroll_pending_source_unique unique (source_type, source_id)
);
create trigger payroll_pending_adjustments_append_only before update or delete on public.payroll_pending_adjustments
  for each row execute function app.prevent_change();
comment on table public.payroll_pending_adjustments is
  'Corrections for months already finalized (FR-REF-07, FR-PAY-13): consumed by the next payroll run (Phase 16). Finalized payroll is never edited.';

-- ---------------------------------------------------------------------------
-- Payroll hook
-- ---------------------------------------------------------------------------
-- Is this counting month finalized? No payroll runs exist before Phase 16, so nothing is finalized yet;
-- Phase 16 replaces this function to read payroll_runs.
create or replace function app.month_finalized(p_month date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select false
$$;
comment on function app.month_finalized(date) is 'True when the payroll month is finalized (Phase 16 replaces this; false until then).';

-- The month an approved sale counts in (same rule as app.eligible_sale_facts, BRD §8.2): the sale month when approved
-- before the payroll cutoff day of the next month (EAT), otherwise the business month of approval.
create or replace function app.sale_counting_month(p_sale_month date, p_approved_at timestamptz)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_approved_at < ((p_sale_month + interval '1 month'
            + make_interval(days => coalesce((select (value #>> '{}')::int from public.app_settings where key = 'payroll_cutoff_day'), 3)))::timestamp
            at time zone 'Africa/Mogadishu')
    then p_sale_month
    else app.business_month(p_approved_at)
  end
$$;

-- ---------------------------------------------------------------------------
-- Notifications: refund kinds
-- ---------------------------------------------------------------------------
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in ('sale_pending', 'sale_approved',
  'sale_rejected', 'switch_pending', 'switch_approved', 'switch_rejected', 'stock_to_accept', 'audit_alert', 'audit_case_assigned',
  'refund_pending', 'refund_approved', 'refund_rejected', 'refund_return'));
alter table public.notifications drop constraint notifications_entity_type_check;
alter table public.notifications add constraint notifications_entity_type_check
  check (entity_type in ('sales', 'product_switches', 'stock_transfers', 'audit_cases', 'refunds'));

-- Active users holding a permission at scope 'all' (e.g. Stock Officers for stock.transfer).
create or replace function app.users_with_permission(p_permission text)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select distinct ur.user_id
  from public.user_roles ur
  join public.role_permissions rp on rp.role_key = ur.role_key
  join public.user_profiles p on p.id = ur.user_id
  where rp.permission_key = p_permission and rp.scope = 'all' and p.is_active
$$;

create or replace function app.notify_new_refund()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.notify(a, 'refund_pending', 'refunds', new.id,
    jsonb_build_object('customer', new.customer_name, 'agent', app.agent_name(new.requested_by)))
  from app.super_admins() a
  where a <> new.requested_by;
  return null;
end;
$$;
create trigger refunds_notify after insert on public.refunds for each row execute function app.notify_new_refund();

-- ---------------------------------------------------------------------------
-- Visibility (used by RLS and the helper functions)
-- ---------------------------------------------------------------------------
create or replace function app.refund_visible(p_agent uuid, p_requester uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_active_user() and (
    p_requester = auth.uid()
    or app.in_scope('refunds.submit', p_agent)
    or app.in_scope('sales.read', p_agent)
    or app.has_permission('refunds.approve'))
$$;

-- ---------------------------------------------------------------------------
-- Submit (FR-REF-01…03, 06)
-- ---------------------------------------------------------------------------
-- p: { client_request_id, sale_id, amount, reason, note? }. Returns { refund_id, existing }.
create or replace function public.create_refund(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_request uuid;
  v_existing public.refunds;
  v_sale public.sales;
  v_amount numeric;
  v_reason text := nullif(btrim(coalesce(p ->> 'reason', '')), '');
  v_note text := nullif(btrim(coalesce(p ->> 'note', '')), '');
  v_id uuid;
begin
  if not app.has_permission('refunds.submit') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  begin
    v_request := (p ->> 'client_request_id')::uuid;
  exception when others then
    raise exception 'INVALID_REQUEST';
  end;
  if v_request is null then raise exception 'INVALID_REQUEST'; end if;
  select * into v_existing from public.refunds where client_request_id = v_request;
  if found then
    if v_existing.requested_by <> v_me then raise exception 'INVALID_REQUEST'; end if;
    return jsonb_build_object('refund_id', v_existing.id, 'existing', true);
  end if;

  begin
    select * into v_sale from public.sales where id = (p ->> 'sale_id')::uuid for update;
  exception when invalid_text_representation then
    raise exception 'NOT_FOUND';
  end;
  if v_sale.id is null or not app.in_scope('refunds.submit', v_sale.agent_id) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if v_sale.status <> 'approved' then raise exception 'SALE_NOT_REFUNDABLE'; end if;
  if exists (select 1 from public.refunds where sale_id = v_sale.id and status in ('pending', 'approved')) then
    raise exception 'REFUND_EXISTS';
  end if;

  begin
    v_amount := (p ->> 'amount')::numeric;
  exception when others then
    raise exception 'REFUND_AMOUNT';
  end;
  if v_amount is null or v_amount <= 0 or v_amount > v_sale.amount_collected or v_amount <> round(v_amount, 2) then
    raise exception 'REFUND_AMOUNT';
  end if;
  if v_reason is null or v_reason not in ('out_of_boundary', 'technical_delay', 'refused', 'no_signal', 'other') then
    raise exception 'REASON_REQUIRED';
  end if;
  if v_reason = 'other' and (v_note is null or length(v_note) < 3) then raise exception 'REASON_REQUIRED'; end if;
  if v_note is not null and length(v_note) > 500 then raise exception 'REASON_REQUIRED'; end if;

  insert into public.refunds (client_request_id, sale_id, agent_id, team_id, customer_id, customer_name, product_id, branch_id,
    amount_collected, amount, reason, note, requested_by)
  values (v_request, v_sale.id, v_sale.agent_id, v_sale.team_id, v_sale.customer_id, v_sale.customer_name, v_sale.product_id,
    v_sale.branch_id, v_sale.amount_collected, v_amount, v_reason, v_note, v_me)
  returning id into v_id;
  perform app.log_activity('refund.submit', 'refunds', v_id,
    jsonb_build_object('sale_id', v_sale.id, 'amount', v_amount, 'reason', v_reason));
  return jsonb_build_object('refund_id', v_id, 'existing', false);
end;
$$;

-- ---------------------------------------------------------------------------
-- HIGH_REFUND_RATE (SDD §11.2): off by default
-- ---------------------------------------------------------------------------
insert into public.audit_rules (code, name, description, severity, enabled, can_disable, opens_case, threshold, sort_order) values
  ('HIGH_REFUND_RATE', 'High refund rate', 'Approved refunds of one agent''s sales reached a high share of the agent''s approved sales within a period.',
   'medium', false, true, true, '{"percent": 20, "refunds": 3, "days": 30}', 95);

-- Rate = refunds approved in the window ÷ sales approved in the window (at least the refunds). One event per agent per window.
create or replace function app.check_refund_rate(p_agent uuid, p_refund uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t jsonb;
  v_pct int;
  v_min int;
  v_days int;
  v_refunds int;
  v_sales int;
begin
  if not app.rule_enabled('HIGH_REFUND_RATE') then return; end if;
  select threshold into v_t from public.audit_rules where code = 'HIGH_REFUND_RATE';
  v_pct := coalesce((v_t ->> 'percent')::int, 20);
  v_min := coalesce((v_t ->> 'refunds')::int, 3);
  v_days := coalesce((v_t ->> 'days')::int, 30);
  select count(*) into v_refunds from public.refunds
   where agent_id = p_agent and status = 'approved' and decided_at >= now() - make_interval(days => v_days);
  if v_refunds < v_min then return; end if;
  select count(*) into v_sales from public.sales
   where agent_id = p_agent and status in ('approved', 'reversed') and approved_at >= now() - make_interval(days => v_days);
  v_sales := greatest(v_sales, v_refunds);
  if v_refunds * 100 < v_pct * v_sales then return; end if;
  if exists (select 1 from public.audit_events where rule_code = 'HIGH_REFUND_RATE' and context ->> 'agent_id' = p_agent::text
             and occurred_at >= now() - make_interval(days => v_days)) then
    return;
  end if;
  perform app.rule_event('HIGH_REFUND_RATE',
    jsonb_build_object('refunds', v_refunds, 'sales', v_sales, 'percent', round(v_refunds * 100.0 / v_sales), 'days', v_days),
    null, null, jsonb_build_object('source', 'decide_refund', 'agent_id', p_agent, 'refund_id', p_refund));
end;
$$;

-- Thresholds editable like the other rules (adds HIGH_REFUND_RATE to Phase 9's function).
create or replace function public.audit_rule_update(p_code text, p_enabled boolean, p_threshold jsonb default '{}'::jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.audit_rules;
  v_t jsonb := '{}'::jsonb;
  v_a int;
  v_b int;
  v_c int;
begin
  if not app.is_active_user() or not app.has_permission('settings.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select * into r from public.audit_rules where code = p_code for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if not r.can_disable and not coalesce(p_enabled, false) then raise exception 'RULE_REQUIRED'; end if;
  begin
    if p_code = 'MULTI_AGENT_ATTEMPT' then
      v_a := (p_threshold ->> 'agents')::int; v_b := (p_threshold ->> 'days')::int;
      if v_a is null or v_a not between 2 and 10 or v_b is null or v_b not between 1 and 90 then raise exception 'THRESHOLD_INVALID'; end if;
      v_t := jsonb_build_object('agents', v_a, 'days', v_b);
    elsif p_code = 'BURST' then
      v_a := (p_threshold ->> 'sales')::int; v_b := (p_threshold ->> 'minutes')::int;
      if v_a is null or v_a not between 2 and 50 or v_b is null or v_b not between 5 and 1440 then raise exception 'THRESHOLD_INVALID'; end if;
      v_t := jsonb_build_object('sales', v_a, 'minutes', v_b);
    elsif p_code = 'HIGH_REFUND_RATE' then
      v_a := (p_threshold ->> 'percent')::int; v_b := (p_threshold ->> 'refunds')::int; v_c := (p_threshold ->> 'days')::int;
      if v_a is null or v_a not between 1 and 100 or v_b is null or v_b not between 1 and 50 or v_c is null or v_c not between 1 and 365 then
        raise exception 'THRESHOLD_INVALID';
      end if;
      v_t := jsonb_build_object('percent', v_a, 'refunds', v_b, 'days', v_c);
    end if;
  exception when invalid_text_representation or numeric_value_out_of_range then
    raise exception 'THRESHOLD_INVALID';
  end;
  update public.audit_rules set enabled = coalesce(p_enabled, false), threshold = v_t, updated_by = auth.uid() where code = p_code;
  perform app.log_activity('audit.rule_update', 'audit_rules', null,
    jsonb_build_object('code', p_code, 'enabled', coalesce(p_enabled, false), 'threshold', v_t));
end;
$$;

-- ---------------------------------------------------------------------------
-- Decide (Super Admin only — BR-03, FR-REF-03…05, 07; UAT-07, 17)
-- ---------------------------------------------------------------------------
create or replace function public.decide_refund(p_refund uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_refund public.refunds;
  v_sale public.sales;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_month date;
  v_effect text;
begin
  if app.permission_scope('refunds.approve') is distinct from 'all' then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_approve is null then raise exception 'INVALID_REQUEST'; end if;
  select * into v_refund from public.refunds where id = p_refund for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_refund.status <> 'pending' then raise exception 'ALREADY_DECIDED'; end if;
  if v_refund.requested_by = v_me or v_refund.agent_id = v_me then raise exception 'SELF_APPROVAL'; end if;
  if v_note is not null and length(v_note) > 500 then raise exception 'REASON_REQUIRED'; end if;

  if not p_approve then
    if v_note is null or length(v_note) < 3 then raise exception 'REASON_REQUIRED'; end if;
    update public.refunds set status = 'rejected', decided_by = v_me, decided_at = now(), decision_note = v_note, updated_by = v_me
     where id = p_refund;
    perform app.log_activity('refund.reject', 'refunds', p_refund, jsonb_build_object('sale_id', v_refund.sale_id));
    perform app.notify(u, 'refund_rejected', 'refunds', p_refund, jsonb_build_object('customer', v_refund.customer_name, 'reason', v_note))
    from (select distinct unnest(array[v_refund.requested_by, v_refund.agent_id]) as u) x;
    return;
  end if;

  select * into v_sale from public.sales where id = v_refund.sale_id for update;
  if v_sale.status <> 'approved' then raise exception 'SALE_NOT_REFUNDABLE'; end if;
  v_month := app.sale_counting_month(v_sale.sale_month, v_sale.approved_at);
  v_effect := case when app.month_finalized(v_month) then 'adjustment' else 'excluded' end;

  -- The sale stays; it is marked reversed and drops out of eligible sales (FR-REF-05, BRD §8.2).
  update public.sales set status = 'reversed', updated_by = v_me where id = v_sale.id;
  update public.refunds set status = 'approved', decided_by = v_me, decided_at = now(), decision_note = v_note,
         counting_month = v_month, payroll_effect = v_effect, updated_by = v_me
   where id = p_refund;
  if v_effect = 'adjustment' then
    insert into public.payroll_pending_adjustments (source_type, source_id, sale_id, agent_id, original_month, units_delta, revenue_delta, reason)
    values ('refund', p_refund, v_sale.id, v_sale.agent_id, v_month, -1, -v_sale.amount_collected,
            'Refund approved after ' || to_char(v_month, 'FMMonth YYYY') || ' was finalized');
  end if;
  perform app.log_activity('refund.approve', 'refunds', p_refund,
    jsonb_build_object('sale_id', v_sale.id, 'amount', v_refund.amount, 'counting_month', v_month, 'payroll_effect', v_effect));
  perform app.notify(u, 'refund_approved', 'refunds', p_refund, jsonb_build_object('customer', v_refund.customer_name))
  from (select distinct unnest(array[v_refund.requested_by, v_refund.agent_id]) as u) x;
  -- Devices given on the sale should come back to the Stock Officer (FR-REF-08).
  if exists (select 1 from public.sale_items where sale_id = v_sale.id) then
    perform app.notify(u, 'refund_return', 'refunds', p_refund, jsonb_build_object('customer', v_refund.customer_name))
    from app.users_with_permission('stock.transfer') u;
  end if;
  perform app.check_refund_rate(v_sale.agent_id, p_refund);
end;
$$;

-- ---------------------------------------------------------------------------
-- Equipment coming back (FR-REF-08, FR-STK-10: Stock Officer only)
-- ---------------------------------------------------------------------------
create or replace function app.refund_returned(p_refund uuid, p_item uuid)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(quantity), 0)::int from public.stock_movements
  where ref_type = 'refund' and ref_id = p_refund and item_id = p_item and movement_type = 'return'
$$;

create or replace function public.refund_record_return(p_refund uuid, p_item uuid, p_quantity int, p_faulty boolean default false, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refund public.refunds;
  v_given int;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if app.permission_scope('stock.transfer') is distinct from 'all' then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select * into v_refund from public.refunds where id = p_refund for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_refund.status <> 'approved' then raise exception 'REFUND_NOT_APPROVED'; end if;
  select quantity into v_given from public.sale_items where sale_id = v_refund.sale_id and stock_item_id = p_item;
  if v_given is null then raise exception 'UNKNOWN_ITEM'; end if;
  if p_quantity is null or p_quantity < 1 then raise exception 'INVALID_QUANTITY'; end if;
  if app.refund_returned(p_refund, p_item) + p_quantity > v_given then raise exception 'RETURN_TOO_MANY'; end if;
  if v_note is not null and length(v_note) > 500 then raise exception 'REASON_REQUIRED'; end if;
  perform app.record_movement('return', p_item, p_quantity, null,
    app.location_of(case when coalesce(p_faulty, false) then 'faulty' else 'central' end),
    'refund', p_refund, 'refund' || coalesce(': ' || v_note, ''));
  perform app.log_activity('stock.return', 'refunds', p_refund,
    jsonb_build_object('reason', 'refund', 'item_id', p_item, 'quantity', p_quantity, 'faulty', coalesce(p_faulty, false)));
end;
$$;

-- Approved refunds with devices still to come back (Stock Officer list). No phone or Index.
create or replace function public.refunds_to_collect()
returns table (refund_id uuid, decided_at timestamptz, customer_name text, team text, agent text, item_id uuid, item text, given int, returned int)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if app.permission_scope('stock.transfer') is distinct from 'all' then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    select r.id, r.decided_at, r.customer_name, t.name, p.full_name, si.stock_item_id, i.display_name, si.quantity,
           app.refund_returned(r.id, si.stock_item_id)
    from public.refunds r
    join public.sale_items si on si.sale_id = r.sale_id
    join public.stock_items i on i.id = si.stock_item_id
    left join public.teams t on t.id = r.team_id
    left join public.user_profiles p on p.id = r.agent_id
    where r.status = 'approved' and app.refund_returned(r.id, si.stock_item_id) < si.quantity
    order by r.decided_at, i.sort_order;
end;
$$;

-- Given / returned per refund for the Refunds page (only refunds the caller may see).
create or replace function public.refund_equipment(p_refunds uuid[])
returns table (refund_id uuid, item text, given int, returned int)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id, i.display_name, si.quantity, app.refund_returned(r.id, si.stock_item_id)
  from public.refunds r
  join public.sale_items si on si.sale_id = r.sale_id
  join public.stock_items i on i.id = si.stock_item_id
  where r.id = any (p_refunds) and app.refund_visible(r.agent_id, r.requested_by)
  order by i.sort_order
$$;

-- ---------------------------------------------------------------------------
-- Opening stock (Phase 11 fix): devices returned by customers reduce "issued" (net with customers).
-- ---------------------------------------------------------------------------
create or replace function app.opening_stock_summary()
returns table (
  item_id uuid, code text, name text, received int, adjusted int, central int, faulty int, teams int,
  in_transit int, issued int, removed int, difference int
)
language sql
stable
security definer
set search_path = ''
as $$
  with mv as (
    select m.item_id,
      coalesce(sum(m.quantity) filter (where m.movement_type = 'receipt'), 0) as received,
      coalesce(sum(m.quantity) filter (where m.movement_type = 'adjustment' and m.to_location_id is not null), 0)
        - coalesce(sum(m.quantity) filter (where m.movement_type = 'adjustment' and m.from_location_id is not null), 0) as adjusted,
      coalesce(sum(m.quantity) filter (where m.movement_type = 'issue'), 0)
        - coalesce(sum(m.quantity) filter (where m.movement_type = 'return' and m.from_location_id is null), 0) as issued,
      coalesce(sum(m.quantity) filter (where m.to_location_id is null and m.movement_type not in ('issue', 'adjustment')), 0) as removed
    from public.stock_movements m
    group by m.item_id
  ),
  held as (
    select i.id as item_id,
      coalesce(sum(app.location_balance(l.id, i.id)) filter (where l.kind = 'central'), 0) as central,
      coalesce(sum(app.location_balance(l.id, i.id)) filter (where l.kind = 'faulty'), 0) as faulty,
      coalesce(sum(app.location_balance(l.id, i.id)) filter (where l.kind = 'team'), 0) as teams
    from public.stock_items i cross join public.stock_locations l
    group by i.id
  ),
  transit as (
    select tl.item_id, sum(tl.quantity) as qty
    from public.stock_transfers t join public.stock_transfer_lines tl on tl.transfer_id = t.id
    where t.status = 'sent'
    group by tl.item_id
  )
  select i.id, i.code, i.display_name,
    coalesce(mv.received, 0)::int, coalesce(mv.adjusted, 0)::int, h.central::int, h.faulty::int, h.teams::int,
    coalesce(tr.qty, 0)::int, coalesce(mv.issued, 0)::int, coalesce(mv.removed, 0)::int,
    (coalesce(mv.received, 0) + coalesce(mv.adjusted, 0) - coalesce(mv.issued, 0) - coalesce(mv.removed, 0)
      - h.central - h.faulty - h.teams - coalesce(tr.qty, 0))::int
  from public.stock_items i
  join held h on h.item_id = i.id
  left join mv on mv.item_id = i.id
  left join transit tr on tr.item_id = i.id
  where i.is_active
  order by i.sort_order, i.code
$$;

-- ---------------------------------------------------------------------------
-- RLS, grants, change history
-- ---------------------------------------------------------------------------
alter table public.refunds enable row level security;
alter table public.payroll_pending_adjustments enable row level security;
revoke all on public.refunds, public.payroll_pending_adjustments from anon, authenticated;
grant select on public.refunds, public.payroll_pending_adjustments to authenticated;

create policy refunds_read on public.refunds for select to authenticated
  using (app.refund_visible(agent_id, requested_by));
create policy payroll_pending_read on public.payroll_pending_adjustments for select to authenticated
  using (app.permission_scope('payroll.read') = 'all' or app.has_permission('refunds.approve'));

select app.enable_change_log('public.refunds');
select app.enable_change_log('public.payroll_pending_adjustments');

revoke execute on function app.refund_guard(), app.month_finalized(date), app.sale_counting_month(date, timestamptz),
  app.users_with_permission(text), app.notify_new_refund(), app.refund_visible(uuid, uuid), app.check_refund_rate(uuid, uuid),
  app.refund_returned(uuid, uuid) from public;
grant execute on function app.refund_visible(uuid, uuid) to authenticated;

revoke execute on function public.create_refund(jsonb), public.decide_refund(uuid, boolean, text),
  public.refund_record_return(uuid, uuid, int, boolean, text), public.refunds_to_collect(), public.refund_equipment(uuid[])
  from public, anon, authenticated, service_role;
grant execute on function public.create_refund(jsonb), public.decide_refund(uuid, boolean, text),
  public.refund_record_return(uuid, uuid, int, boolean, text), public.refunds_to_collect(), public.refund_equipment(uuid[])
  to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261107090000', 'refunds');

-- ================================ 20261203090000_follow_up ================================
-- Phase 13 — Customer follow-up (BRD §6.7 FR-FUP-01…07, §9.2 FR-REP-02, D-17; SDD §13; Roadmap Phase 13; T-30).
--
-- follow_ups                    : one item per customer per due month (FR-FUP-07). A customer whose sale is in month M is
--                                 due in month M+1 (FR-FUP-01). Outcome active / expire / not_reached (FR-FUP-03) with the
--                                 user and time (FR-FUP-05) and an optional note. "Not Reviewed" is derived: no outcome
--                                 after the due month ended (FR-FUP-06) — never stored. Follow-up status is separate from
--                                 the sale's status.
-- app.generate_follow_ups(month): inserts the due items for one month from approved sales of the month before; unique
--                                 (customer_id, due_month) + ON CONFLICT DO NOTHING make it safe to run again and again.
-- public.follow_ups_refresh()   : catches up every due month up to the current one. The screens call it when they open
--                                 (no host scheduler yet, D-43), so late approvals join the list too; T-30.
-- public.follow_up_list / follow_up_overdue : the Follow-up Team's lists with ONLY name, Index, phone, branch, city,
--                                 customer type and the outcome fields (FR-FUP-02). The table itself is not readable by
--                                 the Follow-up Team.
-- public.record_follow_up       : followup.update. A later change is allowed and logged (activity + change history).
-- public.dashboard_follow_up    : outcome counts for the dashboard (dashboard.read scope and filters; FR-FUP-04).
-- FOLLOWUP_SKEW                 : audit rule, off by default (one agent's customers concentrated in one outcome).

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------
create table public.follow_ups (
  id            uuid primary key default gen_random_uuid(),
  customer_id   uuid not null references public.customers (id),
  sale_id       uuid not null references public.sales (id),          -- the approved sale that made the customer due
  agent_id      uuid not null references public.user_profiles (id),  -- the sale's agent (scope, FOLLOWUP_SKEW)
  team_id       uuid references public.teams (id),
  city_id       uuid not null references public.cities (id),
  branch_id     uuid not null references public.branches (id),
  product_id    uuid not null references public.products (id),
  customer_type text not null references public.customer_types (code),
  sale_month    date not null,
  due_month     date not null,
  outcome       text check (outcome in ('active', 'expire', 'not_reached')),
  note          text check (note is null or length(note) <= 500),
  completed_by  uuid references public.user_profiles (id),
  completed_at  timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  updated_by    uuid,
  constraint follow_ups_one_per_month unique (customer_id, due_month),
  constraint follow_ups_month_start check (due_month = date_trunc('month', due_month)::date and sale_month = date_trunc('month', sale_month)::date),
  constraint follow_ups_next_month check (due_month = (sale_month + interval '1 month')::date),
  constraint follow_ups_completed check ((outcome is null) = (completed_by is null) and (outcome is null) = (completed_at is null))
);
create index follow_ups_due_idx on public.follow_ups (due_month, outcome);
create index follow_ups_agent_idx on public.follow_ups (agent_id, due_month);
create trigger follow_ups_touch before update on public.follow_ups for each row execute function app.touch_updated();
comment on table public.follow_ups is
  'Second-month customer follow-up (BRD §6.7, D-17). Written only by app.generate_follow_ups and public.record_follow_up. Not Reviewed = no outcome after the due month (derived).';

-- Only the outcome, note and who/when may change; an item is never deleted and an outcome is never cleared.
create or replace function app.follow_up_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then raise exception 'follow-up items cannot be deleted'; end if;
  if new.customer_id <> old.customer_id or new.sale_id <> old.sale_id or new.agent_id <> old.agent_id
     or new.due_month <> old.due_month or new.sale_month <> old.sale_month or new.customer_type <> old.customer_type
     or new.city_id <> old.city_id or new.branch_id <> old.branch_id or new.product_id <> old.product_id
     or new.team_id is distinct from old.team_id or new.created_at <> old.created_at then
    raise exception 'a follow-up item cannot be edited';
  end if;
  if old.outcome is not null and new.outcome is null then
    raise exception 'a recorded outcome cannot be cleared';
  end if;
  return new;
end;
$$;
create trigger follow_ups_guard before update or delete on public.follow_ups for each row execute function app.follow_up_guard();
create trigger follow_ups_no_truncate before truncate on public.follow_ups for each statement execute function app.prevent_change();

-- ---------------------------------------------------------------------------
-- Generation (FR-FUP-01, FR-FUP-07)
-- ---------------------------------------------------------------------------
-- Due items for one month: every customer with an approved sale in the month before (latest approved sale wins when a
-- customer has more than one). Returns how many items were created; running it again creates none.
create or replace function app.generate_follow_ups(p_due_month date)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_due date := date_trunc('month', p_due_month)::date;
  v_n int;
begin
  insert into public.follow_ups (customer_id, sale_id, agent_id, team_id, city_id, branch_id, product_id, customer_type, sale_month, due_month)
  select distinct on (s.customer_id)
         s.customer_id, s.id, s.agent_id, s.team_id, s.city_id, s.branch_id, s.product_id, s.customer_type, s.sale_month, v_due
  from public.sales s
  where s.status = 'approved' and s.sale_month = (v_due - interval '1 month')::date
  order by s.customer_id, s.approved_at desc, s.id
  on conflict (customer_id, due_month) do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- Every due month from the first approved sale (at most the last 24) up to the current business month (EAT).
create or replace function app.generate_due_follow_ups()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cur date := app.business_month(now());
  v_from date;
  v_total int := 0;
begin
  select (min(sale_month) + interval '1 month')::date into v_from from public.sales where status = 'approved';
  if v_from is null then return 0; end if;
  v_from := greatest(v_from, (v_cur - interval '23 months')::date);
  while v_from <= v_cur loop
    v_total := v_total + app.generate_follow_ups(v_from);
    v_from := (v_from + interval '1 month')::date;
  end loop;
  return v_total;
end;
$$;

-- Called by the screens when they open (any active user; it only creates the canonical items). Logged when it adds any.
create or replace function public.follow_ups_refresh()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n int;
begin
  if not app.is_active_user() then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  v_n := app.generate_due_follow_ups();
  if v_n > 0 then
    perform app.log_activity('followup.generate', 'follow_ups', null, jsonb_build_object('created', v_n));
  end if;
  return v_n;
end;
$$;

-- ---------------------------------------------------------------------------
-- The Follow-up Team's lists (FR-FUP-02, FR-FUP-06)
-- ---------------------------------------------------------------------------
-- state: due (no outcome, month still running) · not_reviewed (no outcome, month ended) · done.
create or replace function app.follow_up_state(p_outcome text, p_due_month date)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case when p_outcome is not null then 'done'
              when p_due_month < app.business_month(now()) then 'not_reviewed'
              else 'due' end
$$;

create or replace function public.follow_up_list(p_due_month date)
returns table (
  id uuid, due_month date, customer_name text, index_number text, phone text, branch text, city text, customer_type text,
  outcome text, note text, completed_by text, completed_at timestamptz, state text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_permission('followup.read');
  return query
    select f.id, f.due_month, c.full_name, app.current_identifier(f.customer_id, 'index'), app.current_identifier(f.customer_id, 'phone'),
           b.name, ci.name, f.customer_type, f.outcome, f.note, u.full_name, f.completed_at, app.follow_up_state(f.outcome, f.due_month)
    from public.follow_ups f
    join public.customers c on c.id = f.customer_id
    join public.branches b on b.id = f.branch_id
    join public.cities ci on ci.id = f.city_id
    left join public.user_profiles u on u.id = f.completed_by
    where f.due_month = date_trunc('month', p_due_month)::date
      and app.in_scope('followup.read', f.agent_id)
    order by (f.outcome is not null), ci.name, b.name, c.full_name, f.id;
end;
$$;

-- Overdue list: items still without an outcome after their due month ended (Not Reviewed), oldest month first.
create or replace function public.follow_up_overdue()
returns table (
  id uuid, due_month date, customer_name text, index_number text, phone text, branch text, city text, customer_type text,
  outcome text, note text, completed_by text, completed_at timestamptz, state text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_permission('followup.read');
  return query
    select f.id, f.due_month, c.full_name, app.current_identifier(f.customer_id, 'index'), app.current_identifier(f.customer_id, 'phone'),
           b.name, ci.name, f.customer_type, f.outcome, f.note, null::text, null::timestamptz, 'not_reviewed'::text
    from public.follow_ups f
    join public.customers c on c.id = f.customer_id
    join public.branches b on b.id = f.branch_id
    join public.cities ci on ci.id = f.city_id
    where f.outcome is null and f.due_month < app.business_month(now())
      and app.in_scope('followup.read', f.agent_id)
    order by f.due_month, ci.name, b.name, c.full_name, f.id
    limit 2000;
end;
$$;

-- ---------------------------------------------------------------------------
-- FOLLOWUP_SKEW (SDD §11.2): off by default
-- ---------------------------------------------------------------------------
insert into public.audit_rules (code, name, description, severity, enabled, can_disable, opens_case, threshold, sort_order) values
  ('FOLLOWUP_SKEW', 'Follow-up outcomes skewed', 'The follow-up outcomes of one agent''s customers in one month are concentrated in one outcome.',
   'medium', false, true, true, '{"percent": 80, "completed": 10}', 96);

-- One event per agent per due month, once at least `completed` of the agent's items have an outcome and one outcome
-- reaches `percent` of them.
create or replace function app.check_follow_up_skew(p_agent uuid, p_due_month date, p_item uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t jsonb;
  v_pct int;
  v_min int;
  v_done int;
  v_top text;
  v_top_n int;
begin
  if not app.rule_enabled('FOLLOWUP_SKEW') then return; end if;
  select threshold into v_t from public.audit_rules where code = 'FOLLOWUP_SKEW';
  v_pct := coalesce((v_t ->> 'percent')::int, 80);
  v_min := coalesce((v_t ->> 'completed')::int, 10);
  select count(*) into v_done from public.follow_ups where agent_id = p_agent and due_month = p_due_month and outcome is not null;
  if v_done < v_min then return; end if;
  select outcome, count(*) into v_top, v_top_n from public.follow_ups
   where agent_id = p_agent and due_month = p_due_month and outcome is not null
   group by outcome order by count(*) desc, outcome limit 1;
  if v_top_n * 100 < v_pct * v_done then return; end if;
  if exists (select 1 from public.audit_events where rule_code = 'FOLLOWUP_SKEW' and context ->> 'agent_id' = p_agent::text
             and context ->> 'due_month' = p_due_month::text) then
    return;
  end if;
  perform app.rule_event('FOLLOWUP_SKEW',
    jsonb_build_object('outcome', v_top, 'count', v_top_n, 'completed', v_done, 'percent', round(v_top_n * 100.0 / v_done)),
    null, null, jsonb_build_object('source', 'record_follow_up', 'agent_id', p_agent, 'due_month', p_due_month, 'follow_up_id', p_item));
end;
$$;

-- Thresholds editable like the other rules (adds FOLLOWUP_SKEW to Phase 12's function).
create or replace function public.audit_rule_update(p_code text, p_enabled boolean, p_threshold jsonb default '{}'::jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.audit_rules;
  v_t jsonb := '{}'::jsonb;
  v_a int;
  v_b int;
  v_c int;
begin
  if not app.is_active_user() or not app.has_permission('settings.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select * into r from public.audit_rules where code = p_code for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if not r.can_disable and not coalesce(p_enabled, false) then raise exception 'RULE_REQUIRED'; end if;
  begin
    if p_code = 'MULTI_AGENT_ATTEMPT' then
      v_a := (p_threshold ->> 'agents')::int; v_b := (p_threshold ->> 'days')::int;
      if v_a is null or v_a not between 2 and 10 or v_b is null or v_b not between 1 and 90 then raise exception 'THRESHOLD_INVALID'; end if;
      v_t := jsonb_build_object('agents', v_a, 'days', v_b);
    elsif p_code = 'BURST' then
      v_a := (p_threshold ->> 'sales')::int; v_b := (p_threshold ->> 'minutes')::int;
      if v_a is null or v_a not between 2 and 50 or v_b is null or v_b not between 5 and 1440 then raise exception 'THRESHOLD_INVALID'; end if;
      v_t := jsonb_build_object('sales', v_a, 'minutes', v_b);
    elsif p_code = 'HIGH_REFUND_RATE' then
      v_a := (p_threshold ->> 'percent')::int; v_b := (p_threshold ->> 'refunds')::int; v_c := (p_threshold ->> 'days')::int;
      if v_a is null or v_a not between 1 and 100 or v_b is null or v_b not between 1 and 50 or v_c is null or v_c not between 1 and 365 then
        raise exception 'THRESHOLD_INVALID';
      end if;
      v_t := jsonb_build_object('percent', v_a, 'refunds', v_b, 'days', v_c);
    elsif p_code = 'FOLLOWUP_SKEW' then
      v_a := (p_threshold ->> 'percent')::int; v_b := (p_threshold ->> 'completed')::int;
      if v_a is null or v_a not between 50 and 100 or v_b is null or v_b not between 3 and 200 then raise exception 'THRESHOLD_INVALID'; end if;
      v_t := jsonb_build_object('percent', v_a, 'completed', v_b);
    end if;
  exception when invalid_text_representation or numeric_value_out_of_range then
    raise exception 'THRESHOLD_INVALID';
  end;
  update public.audit_rules set enabled = coalesce(p_enabled, false), threshold = v_t, updated_by = auth.uid() where code = p_code;
  perform app.log_activity('audit.rule_update', 'audit_rules', null,
    jsonb_build_object('code', p_code, 'enabled', coalesce(p_enabled, false), 'threshold', v_t));
end;
$$;

-- ---------------------------------------------------------------------------
-- Recording an outcome (FR-FUP-03, FR-FUP-05; UAT-13)
-- ---------------------------------------------------------------------------
create or replace function public.record_follow_up(p_id uuid, p_outcome text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v public.follow_ups;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if not app.has_permission('followup.update') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select * into v from public.follow_ups where id = p_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if not app.in_scope('followup.update', v.agent_id) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_outcome is null or p_outcome not in ('active', 'expire', 'not_reached') then raise exception 'OUTCOME_REQUIRED'; end if;
  if v_note is not null and length(v_note) > 500 then raise exception 'NOTE_TOO_LONG'; end if;
  if v.due_month > app.business_month(now()) then raise exception 'NOT_DUE'; end if;
  if v.outcome is not distinct from p_outcome and v.note is not distinct from v_note then return; end if;

  update public.follow_ups
     set outcome = p_outcome, note = v_note, completed_by = v_me, completed_at = now(), updated_by = v_me
   where id = p_id;
  perform app.log_activity(case when v.outcome is null then 'followup.record' else 'followup.change' end, 'follow_ups', p_id,
    jsonb_build_object('due_month', v.due_month, 'outcome', p_outcome, 'previous', v.outcome,
                       'late', v.due_month < app.business_month(now())));
  perform app.check_follow_up_skew(v.agent_id, v.due_month, p_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Dashboard (FR-FUP-04, FR-REP-02): counts per due month and customer type, in the caller's dashboard.read scope
-- ---------------------------------------------------------------------------
-- Due months: the period's counting months (This month, Previous month, Year to date), or the months the dates
-- fall in (Today, This week, Custom range).
create or replace function public.dashboard_follow_up(p jsonb)
returns table (
  due_month date, customer_type text, due int, active int, expire int, not_reached int, open int, not_reviewed int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
  v_cur date := app.business_month(now());
  v_from date;
  v_to date;
begin
  perform app.require_permission('dashboard.read');
  select * into r from app.dashboard_period(p);
  v_from := coalesce(r.from_month, date_trunc('month', r.from_date)::date);
  v_to := coalesce(r.to_month, date_trunc('month', r.to_date)::date);
  return query
    select f.due_month, f.customer_type, count(*)::int,
           (count(*) filter (where f.outcome = 'active'))::int,
           (count(*) filter (where f.outcome = 'expire'))::int,
           (count(*) filter (where f.outcome = 'not_reached'))::int,
           (count(*) filter (where f.outcome is null and f.due_month >= v_cur))::int,
           (count(*) filter (where f.outcome is null and f.due_month < v_cur))::int
    from public.follow_ups f
    where f.due_month between v_from and v_to
      and f.agent_id in (select su.user_id from app.scope_users('dashboard.read') su)
      and (app.dashboard_filter(p, 'city_id') is null or f.city_id = app.dashboard_filter(p, 'city_id'))
      and (app.dashboard_filter(p, 'branch_id') is null or f.branch_id = app.dashboard_filter(p, 'branch_id'))
      and (app.dashboard_filter(p, 'agent_id') is null or f.agent_id = app.dashboard_filter(p, 'agent_id'))
      and (app.dashboard_filter(p, 'product_id') is null or f.product_id = app.dashboard_filter(p, 'product_id'))
    group by f.due_month, f.customer_type
    order by f.due_month, f.customer_type;
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS, grants, change history
-- ---------------------------------------------------------------------------
-- Direct reads only for people who may see the agent's sales (Team Leaders, Finance, Auditor, Super Admin).
-- The Follow-up Team reads through follow_up_list / follow_up_overdue, which return the due-list fields only.
alter table public.follow_ups enable row level security;
revoke all on public.follow_ups from anon, authenticated;
grant select on public.follow_ups to authenticated;
create policy follow_ups_read on public.follow_ups for select to authenticated
  using (app.is_active_user() and app.in_scope('sales.read', agent_id));

select app.enable_change_log('public.follow_ups');

revoke execute on function app.follow_up_guard(), app.generate_follow_ups(date), app.generate_due_follow_ups(),
  app.follow_up_state(text, date), app.check_follow_up_skew(uuid, date, uuid) from public;

revoke execute on function public.follow_ups_refresh(), public.follow_up_list(date), public.follow_up_overdue(),
  public.record_follow_up(uuid, text, text), public.dashboard_follow_up(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.follow_ups_refresh(), public.follow_up_list(date), public.follow_up_overdue(),
  public.record_follow_up(uuid, text, text), public.dashboard_follow_up(jsonb)
  to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261203090000', 'follow_up');

-- ================================ 20261203120000_follow_up_all_months ================================
-- Phase 13 owner changes (3 Dec 2026, D-44): the due list can show all months at once, and both lists show the month
-- the customer was sold in ("Sold in"). The returned columns change, so the two functions are dropped and recreated.

drop function if exists public.follow_up_list(date);
drop function if exists public.follow_up_overdue();

-- p_due_month null = every due month (newest first); otherwise one month.
create or replace function public.follow_up_list(p_due_month date default null)
returns table (
  id uuid, due_month date, sale_month date, customer_name text, index_number text, phone text, branch text, city text,
  customer_type text, outcome text, note text, completed_by text, completed_at timestamptz, state text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_permission('followup.read');
  return query
    select f.id, f.due_month, f.sale_month, c.full_name, app.current_identifier(f.customer_id, 'index'),
           app.current_identifier(f.customer_id, 'phone'), b.name, ci.name, f.customer_type, f.outcome, f.note, u.full_name,
           f.completed_at, app.follow_up_state(f.outcome, f.due_month)
    from public.follow_ups f
    join public.customers c on c.id = f.customer_id
    join public.branches b on b.id = f.branch_id
    join public.cities ci on ci.id = f.city_id
    left join public.user_profiles u on u.id = f.completed_by
    where (p_due_month is null or f.due_month = date_trunc('month', p_due_month)::date)
      and app.in_scope('followup.read', f.agent_id)
    order by f.due_month desc, (f.outcome is not null), ci.name, b.name, c.full_name, f.id
    limit 5000;
end;
$$;

create or replace function public.follow_up_overdue()
returns table (
  id uuid, due_month date, sale_month date, customer_name text, index_number text, phone text, branch text, city text,
  customer_type text, outcome text, note text, completed_by text, completed_at timestamptz, state text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_permission('followup.read');
  return query
    select f.id, f.due_month, f.sale_month, c.full_name, app.current_identifier(f.customer_id, 'index'),
           app.current_identifier(f.customer_id, 'phone'), b.name, ci.name, f.customer_type, f.outcome, f.note,
           null::text, null::timestamptz, 'not_reviewed'::text
    from public.follow_ups f
    join public.customers c on c.id = f.customer_id
    join public.branches b on b.id = f.branch_id
    join public.cities ci on ci.id = f.city_id
    where f.outcome is null and f.due_month < app.business_month(now())
      and app.in_scope('followup.read', f.agent_id)
    order by f.due_month, ci.name, b.name, c.full_name, f.id
    limit 2000;
end;
$$;

revoke execute on function public.follow_up_list(date), public.follow_up_overdue() from public, anon, authenticated, service_role;
grant execute on function public.follow_up_list(date), public.follow_up_overdue() to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261203120000', 'follow_up_all_months');

-- ================================ 20261205090000_targets ================================
-- Phase 14 — Targets, KPIs and performance bands (BRD §6.3 FR-CONF-02, 04, 06, 07, BR-14, BR-19; SDD §14.5;
-- Roadmap Phase 14; D-42; T-31).
--
-- targets                       : a target for one agent or one team, for a KPI (eligible units, eligible revenue or
--                                 eligible Retention units) over whole months (start month … end month, at most 12),
--                                 with a value (0 = "no target set"). Written only by public.save_target /
--                                 public.delete_target (targets.manage = Super Admin). No city targets: a city's target
--                                 stays its people's targets added up (D-42).
-- app.target_achieved           : achievement from app.eligible_sale_facts() — the ONE eligible-sale rule (BR-14), by
--                                 counting month. Pending, rejected, refunded and Confirmed-issue sales never count.
-- app.performance_band          : the monthly band from eligible units and the two Settings values (FR-CONF-07):
--                                 ≥ target → target_met; ≥ baseline → baseline; else underperforming. No month is frozen
--                                 before payroll exists (Phase 16 stores the band in monthly_rankings at finalization),
--                                 so changing the settings changes every month's band until then.
-- public.target_progress(month) : targets covering the month that the caller may see (targets.read scope), with progress.
-- public.agent_month_bands(month): agents and Team Leaders in the caller's targets.read scope with the month's eligible
--                                 units, revenue, New / Retention, band and personal units target for that month.
-- public.dashboard_unit_targets : each person's personal units target for one month (dashboard.read scope) — the
--                                 dashboard uses it instead of the Settings target where one is set (D-42).

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------
create table public.targets (
  id           uuid primary key default gen_random_uuid(),
  scope        text not null check (scope in ('agent', 'team')),
  agent_id     uuid references public.user_profiles (id),
  team_id      uuid references public.teams (id),
  kpi          text not null check (kpi in ('units', 'revenue', 'retention_units')),
  period_start date not null,                      -- first day of the start month
  period_end   date not null,                      -- last day of the end month
  target_value numeric(12, 2) not null check (target_value >= 0 and target_value <= 10000000),
  note         text check (note is null or length(note) <= 300),
  created_by   uuid references public.user_profiles (id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  updated_by   uuid,
  constraint targets_scope_owner check (
    (scope = 'agent' and agent_id is not null and team_id is null) or (scope = 'team' and team_id is not null and agent_id is null)),
  constraint targets_whole_months check (
    period_start = date_trunc('month', period_start)::date
    and period_end = (date_trunc('month', period_end) + interval '1 month' - interval '1 day')::date
    and period_end > period_start
    and period_end < (period_start + interval '12 months')::date),
  constraint targets_whole_units check (kpi = 'revenue' or target_value = trunc(target_value))
);
create index targets_agent_idx on public.targets (agent_id, period_start);
create index targets_team_idx on public.targets (team_id, period_start);
create trigger targets_touch before update on public.targets for each row execute function app.touch_updated();
comment on table public.targets is
  'Targets per agent or team, KPI and whole months (BRD FR-CONF-02/04). Progress always from eligible sales (BR-14). Written only by public.save_target / public.delete_target.';

-- ---------------------------------------------------------------------------
-- Achievement and bands
-- ---------------------------------------------------------------------------
create or replace function app.target_achieved(p_agent uuid, p_team uuid, p_kpi text, p_start date, p_end date)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(case p_kpi
           when 'units' then count(*)::numeric
           when 'revenue' then sum(f.amount)
           when 'retention_units' then (count(*) filter (where f.customer_type = 'retention'))::numeric
         end, 0)
  from app.eligible_sale_facts() f
  where f.counting_month between date_trunc('month', p_start)::date and date_trunc('month', p_end)::date
    and ((p_agent is not null and f.agent_id = p_agent) or (p_team is not null and f.team_id = p_team))
$$;

-- FR-CONF-07 / BR-19: the same thresholds as the dashboard's bandOf() in src/lib/dashboard.ts.
create or replace function app.performance_band(p_units int)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_units >= coalesce((select (value #>> '{}')::int from public.app_settings where key = 'performance_target_units'), 20) then 'target_met'
    when p_units >= coalesce((select (value #>> '{}')::int from public.app_settings where key = 'performance_baseline_units'), 15) then 'baseline'
    else 'underperforming'
  end
$$;
comment on function app.performance_band(int) is
  'Monthly performance band from eligible units and the Settings target / baseline (FR-CONF-07). Phase 16 freezes it per month in monthly_rankings.';

-- ---------------------------------------------------------------------------
-- Visibility (targets.read): own (agent) · team (Team Leader: own, team members, teams they lead) · all
-- ---------------------------------------------------------------------------
create or replace function app.target_visible(p_agent uuid, p_team uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_active_user() and (
    app.permission_scope('targets.read') = 'all'
    or app.has_permission('targets.manage')
    or (p_agent is not null and app.in_scope('targets.read', p_agent))
    or (p_team is not null and app.permission_scope('targets.read') is not null and (
          exists (select 1 from public.teams t where t.id = p_team and t.team_leader_id = auth.uid())
          or exists (select 1 from public.team_members tm where tm.team_id = p_team and tm.user_id = auth.uid()))))
$$;

-- ---------------------------------------------------------------------------
-- Writes (Super Admin: targets.manage)
-- ---------------------------------------------------------------------------
-- p: { id?, scope: agent|team, agent_id?, team_id?, kpi, start_month: 'YYYY-MM-01', end_month: 'YYYY-MM-01', value, note? }
create or replace function public.save_target(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_scope text := p ->> 'scope';
  v_kpi text := p ->> 'kpi';
  v_agent uuid;
  v_team uuid;
  v_start date;
  v_end date;
  v_value numeric;
  v_note text := nullif(btrim(coalesce(p ->> 'note', '')), '');
  v_before public.targets;
begin
  if app.permission_scope('targets.manage') is distinct from 'all' then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  begin
    v_id := nullif(p ->> 'id', '')::uuid;
    v_agent := nullif(p ->> 'agent_id', '')::uuid;
    v_team := nullif(p ->> 'team_id', '')::uuid;
    v_start := date_trunc('month', (p ->> 'start_month')::date)::date;
    v_end := (date_trunc('month', (p ->> 'end_month')::date) + interval '1 month' - interval '1 day')::date;
    v_value := (p ->> 'value')::numeric;
  exception when others then
    raise exception 'TARGET_INVALID';
  end;
  if v_scope is null or v_scope not in ('agent', 'team') then raise exception 'TARGET_INVALID'; end if;
  if v_kpi is null or v_kpi not in ('units', 'revenue', 'retention_units') then raise exception 'TARGET_KPI'; end if;
  if v_start is null or v_end is null or v_end <= v_start or v_end >= (v_start + interval '12 months')::date then
    raise exception 'TARGET_PERIOD';
  end if;
  if v_value is null or v_value < 0 or v_value > 10000000 or (v_kpi <> 'revenue' and v_value <> trunc(v_value))
     or v_value <> round(v_value, 2) then
    raise exception 'TARGET_VALUE';
  end if;
  if v_note is not null and length(v_note) > 300 then raise exception 'TARGET_INVALID'; end if;

  if v_scope = 'agent' then
    v_team := null;
    if v_agent is null or not exists (
         select 1 from public.user_profiles u
         where u.id = v_agent and u.is_active
           and exists (select 1 from public.user_roles r where r.user_id = u.id and r.role_key in ('agent', 'team_leader'))) then
      raise exception 'TARGET_OWNER';
    end if;
  else
    v_agent := null;
    if v_team is null or not exists (select 1 from public.teams t where t.id = v_team and t.is_active) then
      raise exception 'TARGET_OWNER';
    end if;
  end if;

  -- One target per owner and KPI for any month (no overlapping periods).
  perform pg_advisory_xact_lock(hashtext('targets:' || coalesce(v_agent, v_team)::text || ':' || v_kpi));
  if exists (select 1 from public.targets t
             where t.kpi = v_kpi and t.agent_id is not distinct from v_agent and t.team_id is not distinct from v_team
               and t.id is distinct from v_id
               and t.period_start <= v_end and t.period_end >= v_start) then
    raise exception 'TARGET_OVERLAP';
  end if;

  if v_id is null then
    insert into public.targets (scope, agent_id, team_id, kpi, period_start, period_end, target_value, note, created_by, updated_by)
    values (v_scope, v_agent, v_team, v_kpi, v_start, v_end, v_value, v_note, auth.uid(), auth.uid())
    returning id into v_id;
    perform app.log_activity('target.create', 'targets', v_id,
      jsonb_build_object('scope', v_scope, 'kpi', v_kpi, 'start', v_start, 'end', v_end, 'value', v_value));
  else
    select * into v_before from public.targets where id = v_id for update;
    if not found then raise exception 'NOT_FOUND'; end if;
    update public.targets
       set scope = v_scope, agent_id = v_agent, team_id = v_team, kpi = v_kpi, period_start = v_start, period_end = v_end,
           target_value = v_value, note = v_note, updated_by = auth.uid()
     where id = v_id;
    perform app.log_activity('target.update', 'targets', v_id,
      jsonb_build_object('kpi', v_kpi, 'start', v_start, 'end', v_end, 'value', v_value, 'value_before', v_before.target_value));
  end if;
  return v_id;
end;
$$;

create or replace function public.delete_target(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.targets;
begin
  if app.permission_scope('targets.manage') is distinct from 'all' then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  delete from public.targets where id = p_id returning * into v;
  if v.id is null then raise exception 'NOT_FOUND'; end if;
  perform app.log_activity('target.delete', 'targets', p_id,
    jsonb_build_object('scope', v.scope, 'agent_id', v.agent_id, 'team_id', v.team_id, 'kpi', v.kpi, 'start', v.period_start,
                       'end', v.period_end, 'value', v.target_value));
end;
$$;

-- ---------------------------------------------------------------------------
-- Reads
-- ---------------------------------------------------------------------------
-- Targets whose period includes the month (any month inside it), with achievement over the whole period.
create or replace function public.target_progress(p_month date)
returns table (
  id uuid, scope text, agent_id uuid, agent_name text, team_id uuid, team_name text, kpi text,
  period_start date, period_end date, target_value numeric, achieved numeric, note text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
begin
  if not (app.has_permission('targets.read') or app.has_permission('targets.manage')) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    select t.id, t.scope, t.agent_id, u.full_name, coalesce(t.team_id, tm.team_id), coalesce(tt.name, mt.name), t.kpi,
           t.period_start, t.period_end, t.target_value,
           app.target_achieved(t.agent_id, t.team_id, t.kpi, t.period_start, t.period_end), t.note
    from public.targets t
    left join public.user_profiles u on u.id = t.agent_id
    left join public.teams tt on tt.id = t.team_id
    left join public.team_members tm on tm.user_id = t.agent_id
    left join public.teams mt on mt.id = tm.team_id
    where v_month between t.period_start and t.period_end
      and app.target_visible(t.agent_id, t.team_id)
    order by t.scope desc, coalesce(tt.name, mt.name) nulls last, u.full_name, t.kpi;
end;
$$;

-- Agents and Team Leaders in the caller's targets.read scope (active, or with eligible sales that month), with the
-- month's eligible figures, band and personal units target (a units target covering exactly that one month).
create or replace function public.agent_month_bands(p_month date)
returns table (
  agent_id uuid, full_name text, team_name text, is_active boolean, units int, revenue numeric, new_units int,
  retention_units int, on_hold_units int, band text, units_target numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
begin
  if not (app.has_permission('targets.read') or app.has_permission('targets.manage')) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    with f as (
      select e.agent_id, count(*)::int as n, sum(e.amount) as rev,
             (count(*) filter (where e.customer_type = 'new'))::int as nu,
             (count(*) filter (where e.customer_type = 'retention'))::int as ru,
             (count(*) filter (where e.on_hold))::int as hu
      from app.eligible_sales(v_month) e
      group by e.agent_id
    ),
    people as (
      select u.id, u.full_name, u.is_active from public.user_profiles u
      where (u.is_active and exists (select 1 from public.user_roles r where r.user_id = u.id and r.role_key in ('agent', 'team_leader')))
         or u.id in (select f.agent_id from f)
    )
    select p.id, p.full_name,
           coalesce((select t.name from public.teams t where t.team_leader_id = p.id and t.is_active order by t.name limit 1),
                    (select t.name from public.team_members m join public.teams t on t.id = m.team_id where m.user_id = p.id limit 1)),
           p.is_active, coalesce(f.n, 0), coalesce(f.rev, 0)::numeric, coalesce(f.nu, 0), coalesce(f.ru, 0), coalesce(f.hu, 0),
           app.performance_band(coalesce(f.n, 0)),
           (select t.target_value from public.targets t
             where t.agent_id = p.id and t.kpi = 'units' and t.period_start = v_month
               and t.period_end = (v_month + interval '1 month' - interval '1 day')::date)
    from people p
    left join f on f.agent_id = p.id
    where (app.permission_scope('targets.read') = 'all' or app.has_permission('targets.manage') or app.in_scope('targets.read', p.id))
    order by coalesce(f.n, 0) desc, p.full_name;
end;
$$;

-- Personal one-month units targets of the people the caller sees on the dashboard (D-42: used instead of the
-- Settings target where set).
create or replace function public.dashboard_unit_targets(p_month date)
returns table (user_id uuid, units_target numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
begin
  perform app.require_permission('dashboard.read');
  return query
    select t.agent_id, t.target_value
    from public.targets t
    where t.kpi = 'units' and t.agent_id is not null
      and t.period_start = v_month and t.period_end = (v_month + interval '1 month' - interval '1 day')::date
      and t.agent_id in (select su.user_id from app.scope_users('dashboard.read') su);
end;
$$;

-- Band settings and whether a month is frozen (finalized payroll, Phase 16) — for the screens.
create or replace function public.performance_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_active_user() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return jsonb_build_object(
    'target_units', coalesce((select (value #>> '{}')::int from public.app_settings where key = 'performance_target_units'), 20),
    'baseline_units', coalesce((select (value #>> '{}')::int from public.app_settings where key = 'performance_baseline_units'), 15),
    'current_month', app.business_month(now()));
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS, grants, change history
-- ---------------------------------------------------------------------------
alter table public.targets enable row level security;
revoke all on public.targets from anon, authenticated;
grant select on public.targets to authenticated;
create policy targets_read on public.targets for select to authenticated using (app.target_visible(agent_id, team_id));

select app.enable_change_log('public.targets');

revoke execute on function app.target_achieved(uuid, uuid, text, date, date), app.performance_band(int),
  app.target_visible(uuid, uuid) from public;
grant execute on function app.target_visible(uuid, uuid) to authenticated;

revoke execute on function public.save_target(jsonb), public.delete_target(uuid), public.target_progress(date),
  public.agent_month_bands(date), public.dashboard_unit_targets(date), public.performance_settings()
  from public, anon, authenticated, service_role;
grant execute on function public.save_target(jsonb), public.delete_target(uuid), public.target_progress(date),
  public.agent_month_bands(date), public.dashboard_unit_targets(date), public.performance_settings()
  to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261205090000', 'targets');

-- ================================ 20261206090000_reports ================================
-- Phase 15 — Reports and exports (BRD §6.14 FR-REP-01…05, §9.2, D-24, D-26; SDD §14.3; Roadmap Phase 15; T-32).
--
-- export_log                : append-only; one row per CSV / XLSX download (user, report, format, filters, rows, time).
--                             Written only by public.log_export, which checks reports.export AND the report's own data
--                             permission (app.report_allowed). Read by audit.read (Auditor, Super Admin).
-- app.report_period         : week (current, start day from Settings) · month · quarter · half · year (around an anchor
--                             month) · custom dates. Month-based periods use counting months, date-based ones the
--                             submission date — the same two bases as the dashboard, so equal filters give equal totals.
-- app.report_sales_facts    : the dashboard's eligible-sale facts (app.eligible_sale_facts, BR-14) in the caller's scope
--                             (reports.read ∩ sales.read) with the period and the filters city, branch, product, plan
--                             (= price), agent.
-- public.report_*           : one function per report of the catalogue; phone and Index are masked unless the caller
--                             may read that customer (customers.read).
-- Payroll and leave reports arrive with Phases 16 and 17.

-- ---------------------------------------------------------------------------
-- Export log
-- ---------------------------------------------------------------------------
create table public.export_log (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.user_profiles (id),
  report     text not null check (report in ('sales', 'classification', 'agents', 'audit', 'refunds', 'stock', 'follow_up', 'free_month', 'export_log')),
  format     text not null check (format in ('csv', 'xlsx')),
  filters    jsonb not null default '{}'::jsonb check (jsonb_typeof(filters) = 'object'),
  row_count  int not null check (row_count >= 0),
  created_at timestamptz not null default now()
);
create index export_log_created_idx on public.export_log (created_at desc);
create trigger export_log_append_only before update or delete on public.export_log for each row execute function app.prevent_change();
create trigger export_log_no_truncate before truncate on public.export_log for each statement execute function app.prevent_change();
comment on table public.export_log is 'Every report export (FR-REP-04): who, what, when, which filters, how many rows. Append-only.';

-- ---------------------------------------------------------------------------
-- Period (FR-REP-01, FR-REP-05)
-- ---------------------------------------------------------------------------
-- p: { period: week|month|quarter|half|year|custom, at?: 'YYYY-MM-01' (anchor month, default current), from?, to? }
create or replace function app.report_period(p jsonb)
returns table (basis text, from_date date, to_date date, from_month date, to_month date)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
  v_at date;
  v_start text;
  v_from date;
  v_to date;
  v_m int;
begin
  begin
    v_at := date_trunc('month', coalesce(nullif(p ->> 'at', '')::date, v_today))::date;
  exception when others then
    raise exception 'PERIOD_INVALID';
  end;
  if v_at > date_trunc('month', v_today)::date then raise exception 'PERIOD_INVALID'; end if;
  v_m := extract(month from v_at)::int;
  case coalesce(p ->> 'period', 'month')
    when 'week' then
      select value #>> '{}' into v_start from public.app_settings where key = 'week_start_day';
      v_from := v_today - ((extract(dow from v_today)::int
        - (array_position(array['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'], coalesce(v_start, 'saturday')) - 1)
        + 7) % 7);
      return query select 'date'::text, v_from, v_today, null::date, null::date;
    when 'month' then
      return query select 'month'::text, v_at, (v_at + interval '1 month' - interval '1 day')::date, v_at, v_at;
    when 'quarter' then
      v_from := make_date(extract(year from v_at)::int, ((v_m - 1) / 3) * 3 + 1, 1);
      return query select 'month'::text, v_from, (v_from + interval '3 months' - interval '1 day')::date, v_from, (v_from + interval '2 months')::date;
    when 'half' then
      v_from := make_date(extract(year from v_at)::int, case when v_m <= 6 then 1 else 7 end, 1);
      return query select 'month'::text, v_from, (v_from + interval '6 months' - interval '1 day')::date, v_from, (v_from + interval '5 months')::date;
    when 'year' then
      v_from := make_date(extract(year from v_at)::int, 1, 1);
      return query select 'month'::text, v_from, make_date(extract(year from v_at)::int, 12, 31), v_from, make_date(extract(year from v_at)::int, 12, 1);
    when 'custom' then
      begin
        v_from := (p ->> 'from')::date;
        v_to := (p ->> 'to')::date;
      exception when others then
        raise exception 'PERIOD_INVALID';
      end;
      if v_from is null or v_to is null or v_from > v_to or v_to > v_today or v_to - v_from > 366 then
        raise exception 'PERIOD_INVALID';
      end if;
      return query select 'date'::text, v_from, v_to, null::date, null::date;
    else
      raise exception 'PERIOD_INVALID';
  end case;
end;
$$;

-- ---------------------------------------------------------------------------
-- Who may open which report (data permission on top of reports.read)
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
    else false
  end
$$;

create or replace function app.require_report(p_report text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.report_allowed(p_report) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
end;
$$;

-- The reports the caller may open, and whether they may export them.
create or replace function public.report_catalogue()
returns table (report text, can_export boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select r, app.has_permission('reports.export')
  from unnest(array['sales', 'classification', 'agents', 'free_month', 'refunds', 'follow_up', 'stock', 'audit', 'export_log']) r
  where app.report_allowed(r)
$$;

-- Users whose records the caller may report on: reports.read scope ∩ sales.read scope.
create or replace function app.report_users()
returns table (user_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select a.user_id from app.scope_users('reports.read') a
  intersect
  select b.user_id from app.scope_users('sales.read') b
$$;

-- Sales Agents and Team Leaders the caller may report on (the agent filter list), active or not.
create or replace function public.report_people()
returns table (user_id uuid, full_name text, city_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.has_permission('reports.read') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    select u.id, u.full_name, u.city_id from public.user_profiles u
    where u.id in (select r.user_id from app.report_users() r)
      and (exists (select 1 from public.user_roles q where q.user_id = u.id and q.role_key in ('agent', 'team_leader'))
           or exists (select 1 from public.sales s where s.agent_id = u.id))
    order by u.full_name;
end;
$$;

-- Plan filter ("price", FR-REP-01).
create or replace function app.report_plan(p jsonb)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select app.dashboard_filter(p, 'plan_id')
$$;

-- Masked phone / Index unless the caller may read the customer (SDD §23.2).
create or replace function app.masked(p_value text, p_customer uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case when p_value is null then null
              when app.can_read_customer(p_customer) then p_value
              else '••••' || right(p_value, 3) end
$$;

-- ---------------------------------------------------------------------------
-- Eligible sales for reports (BR-14): the dashboard's facts, the report scope, period and filters
-- ---------------------------------------------------------------------------
create or replace function app.report_sales_facts(p jsonb)
returns table (
  sale_id uuid, agent_id uuid, team_id uuid, city_id uuid, branch_id uuid, product_id uuid, plan_id uuid, customer_type text,
  amount numeric, counting_month date, submitted_on date, on_hold boolean, free_month boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with r as (select * from app.report_period(p))
  select f.sale_id, f.agent_id, f.team_id, f.city_id, f.branch_id, f.product_id, s.plan_id, f.customer_type, f.amount,
         f.counting_month, f.submitted_on, f.on_hold, s.free_month
  from app.eligible_sale_facts() f
  join public.sales s on s.id = f.sale_id
  cross join r
  where f.agent_id in (select u.user_id from app.report_users() u)
    and ((r.basis = 'month' and f.counting_month between r.from_month and r.to_month)
      or (r.basis = 'date' and f.submitted_on between r.from_date and r.to_date))
    and (app.dashboard_filter(p, 'city_id') is null or f.city_id = app.dashboard_filter(p, 'city_id'))
    and (app.dashboard_filter(p, 'branch_id') is null or f.branch_id = app.dashboard_filter(p, 'branch_id'))
    and (app.dashboard_filter(p, 'agent_id') is null or f.agent_id = app.dashboard_filter(p, 'agent_id'))
    and (app.dashboard_filter(p, 'product_id') is null or f.product_id = app.dashboard_filter(p, 'product_id'))
    and (app.report_plan(p) is null or s.plan_id = app.report_plan(p))
$$;

-- ---------------------------------------------------------------------------
-- Sales performance and free-month sales (§9.2)
-- ---------------------------------------------------------------------------
-- p_group: total | city | branch | product | plan | agent | month. p_free_only: free-month sales only.
create or replace function public.report_sales_summary(p jsonb, p_group text default 'total', p_free_only boolean default false)
returns table (
  key text, label text, detail text, units int, revenue numeric, new_units int, retention_units int, free_month_units int, on_hold_units int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_report(case when p_free_only then 'free_month' else 'sales' end);
  if p_group not in ('total', 'city', 'branch', 'product', 'plan', 'agent', 'month') then raise exception 'GROUP_INVALID'; end if;
  return query
    with f as (select * from app.report_sales_facts(p) x where not p_free_only or x.free_month),
    g as (
      select case p_group when 'city' then f.city_id::text when 'branch' then f.branch_id::text when 'product' then f.product_id::text
                          when 'plan' then f.plan_id::text when 'agent' then f.agent_id::text
                          when 'month' then coalesce(f.counting_month, date_trunc('month', f.submitted_on)::date)::text else 'total' end as k,
             count(*)::int as u, coalesce(sum(f.amount), 0)::numeric as rev,
             (count(*) filter (where f.customer_type = 'new'))::int as nu,
             (count(*) filter (where f.customer_type = 'retention'))::int as ru,
             (count(*) filter (where f.free_month))::int as fu,
             (count(*) filter (where f.on_hold))::int as hu
      from f
      group by 1
    )
    select g.k,
           case p_group when 'city' then (select c.name from public.cities c where c.id::text = g.k)
                        when 'branch' then (select b.name from public.branches b where b.id::text = g.k)
                        when 'product' then (select pr.code from public.products pr where pr.id::text = g.k)
                        when 'plan' then (select pr.code || ' · ' || pl.name from public.plans pl join public.products pr on pr.id = pl.product_id where pl.id::text = g.k)
                        when 'agent' then (select u.full_name from public.user_profiles u where u.id::text = g.k)
                        else g.k end,
           case p_group when 'branch' then (select c.name from public.branches b join public.cities c on c.id = b.city_id where b.id::text = g.k)
                        when 'agent' then (select t.name from public.team_members m join public.teams t on t.id = m.team_id where m.user_id::text = g.k)
                        end,
           g.u, g.rev, g.nu, g.ru, g.fu, g.hu
    from g
    order by g.u desc, g.rev desc, 2;
end;
$$;

-- The sales behind the figures (FR-REP-03), newest first. Callers page through with a range.
create or replace function public.report_sales_rows(p jsonb, p_free_only boolean default false)
returns table (
  sale_id uuid, submitted_at timestamptz, approved_at timestamptz, counting_month date, agent text, team text, city text, branch text,
  product text, plan text, unit_price numeric, months_paid int, customer_type text, customer_name text, phone text, index_number text,
  amount numeric, free_month boolean, on_hold boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_report(case when p_free_only then 'free_month' else 'sales' end);
  return query
    select s.id, s.submitted_at, s.approved_at, f.counting_month, u.full_name, t.name, c.name, b.name, pr.code, pl.name, s.unit_price,
           s.months_paid, s.customer_type, s.customer_name,
           app.masked(app.current_identifier(s.customer_id, 'phone'), s.customer_id),
           app.masked(app.current_identifier(s.customer_id, 'index'), s.customer_id),
           s.amount_collected, s.free_month, f.on_hold
    from app.report_sales_facts(p) f
    join public.sales s on s.id = f.sale_id
    join public.user_profiles u on u.id = s.agent_id
    left join public.teams t on t.id = s.team_id
    join public.cities c on c.id = s.city_id
    join public.branches b on b.id = s.branch_id
    join public.products pr on pr.id = s.product_id
    join public.plans pl on pl.id = s.plan_id
    where not p_free_only or f.free_month
    order by s.approved_at desc, s.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Customer classification (FR-REP-02): New vs Retention with follow-up outcomes
-- ---------------------------------------------------------------------------
create or replace function public.report_classification(p jsonb)
returns table (
  customer_type text, units int, revenue numeric, follow_up_due int, active int, expire int, not_reached int, not_reviewed int, open int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
  v_cur date := app.business_month(now());
begin
  perform app.require_report('classification');
  select * into r from app.report_period(p);
  return query
    with s as (
      select f.customer_type as ct, count(*)::int as n, coalesce(sum(f.amount), 0)::numeric as rev from app.report_sales_facts(p) f group by 1
    ),
    fu as (
      select x.customer_type as ct, count(*)::int as due,
             (count(*) filter (where x.outcome = 'active'))::int as act,
             (count(*) filter (where x.outcome = 'expire'))::int as exp,
             (count(*) filter (where x.outcome = 'not_reached'))::int as nr,
             (count(*) filter (where x.outcome is null and x.due_month < v_cur))::int as nrev,
             (count(*) filter (where x.outcome is null and x.due_month >= v_cur))::int as op
      from public.follow_ups x
      join public.sales sa on sa.id = x.sale_id
      where x.due_month between coalesce(r.from_month, date_trunc('month', r.from_date)::date)
                            and coalesce(r.to_month, date_trunc('month', r.to_date)::date)
        and x.agent_id in (select u.user_id from app.report_users() u)
        and (app.dashboard_filter(p, 'city_id') is null or x.city_id = app.dashboard_filter(p, 'city_id'))
        and (app.dashboard_filter(p, 'branch_id') is null or x.branch_id = app.dashboard_filter(p, 'branch_id'))
        and (app.dashboard_filter(p, 'agent_id') is null or x.agent_id = app.dashboard_filter(p, 'agent_id'))
        and (app.dashboard_filter(p, 'product_id') is null or x.product_id = app.dashboard_filter(p, 'product_id'))
        and (app.report_plan(p) is null or sa.plan_id = app.report_plan(p))
      group by 1
    )
    select t.code, coalesce(s.n, 0), coalesce(s.rev, 0)::numeric, coalesce(fu.due, 0), coalesce(fu.act, 0), coalesce(fu.exp, 0),
           coalesce(fu.nr, 0), coalesce(fu.nrev, 0), coalesce(fu.op, 0)
    from (values ('new'), ('retention')) t (code)
    left join s on s.ct = t.code
    left join fu on fu.ct = t.code
    order by t.code;
end;
$$;

-- Follow-up outcome report (§9.2): due, completed, each outcome, overdue — per due month and customer type.
create or replace function public.report_follow_up(p jsonb)
returns table (
  due_month date, customer_type text, due int, completed int, active int, expire int, not_reached int, not_reviewed int, open int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
  v_cur date := app.business_month(now());
begin
  perform app.require_report('follow_up');
  select * into r from app.report_period(p);
  return query
    select x.due_month, x.customer_type, count(*)::int, count(x.outcome)::int,
           (count(*) filter (where x.outcome = 'active'))::int,
           (count(*) filter (where x.outcome = 'expire'))::int,
           (count(*) filter (where x.outcome = 'not_reached'))::int,
           (count(*) filter (where x.outcome is null and x.due_month < v_cur))::int,
           (count(*) filter (where x.outcome is null and x.due_month >= v_cur))::int
    from public.follow_ups x
    join public.sales sa on sa.id = x.sale_id
    where x.due_month between coalesce(r.from_month, date_trunc('month', r.from_date)::date)
                          and coalesce(r.to_month, date_trunc('month', r.to_date)::date)
      and x.agent_id in (select u.user_id from app.report_users() u)
      and (app.dashboard_filter(p, 'city_id') is null or x.city_id = app.dashboard_filter(p, 'city_id'))
      and (app.dashboard_filter(p, 'branch_id') is null or x.branch_id = app.dashboard_filter(p, 'branch_id'))
      and (app.dashboard_filter(p, 'agent_id') is null or x.agent_id = app.dashboard_filter(p, 'agent_id'))
      and (app.dashboard_filter(p, 'product_id') is null or x.product_id = app.dashboard_filter(p, 'product_id'))
      and (app.report_plan(p) is null or sa.plan_id = app.report_plan(p))
    group by x.due_month, x.customer_type
    order by x.due_month, x.customer_type;
end;
$$;

-- ---------------------------------------------------------------------------
-- Agent performance (§9.2): actual vs target, band, product mix, New / Retention, revenue, rank
-- ---------------------------------------------------------------------------
create or replace function public.report_agents(p jsonb)
returns table (
  agent_id uuid, full_name text, team text, is_active boolean, units int, revenue numeric, new_units int, retention_units int,
  ftta int, ftth int, fttb int, lte int, units_target numeric, band text, rank int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
begin
  perform app.require_report('agents');
  select * into r from app.report_period(p);
  return query
    with f as (
      select x.agent_id as a, count(*)::int as n, coalesce(sum(x.amount), 0)::numeric as rev,
             (count(*) filter (where x.customer_type = 'new'))::int as nu,
             (count(*) filter (where x.customer_type = 'retention'))::int as ru,
             (count(*) filter (where pr.code = 'FTTA'))::int as c1, (count(*) filter (where pr.code = 'FTTH'))::int as c2,
             (count(*) filter (where pr.code = 'FTTB'))::int as c3, (count(*) filter (where pr.code = 'LTE'))::int as c4
      from app.report_sales_facts(p) x join public.products pr on pr.id = x.product_id
      group by x.agent_id
    ),
    people as (
      select u.id, u.full_name, u.is_active from public.user_profiles u
      where u.id in (select ru.user_id from app.report_users() ru)
        and ((u.is_active and exists (select 1 from public.user_roles q where q.user_id = u.id and q.role_key in ('agent', 'team_leader')))
             or u.id in (select f.a from f))
        and (app.dashboard_filter(p, 'agent_id') is null or u.id = app.dashboard_filter(p, 'agent_id'))
        and (app.dashboard_filter(p, 'city_id') is null or u.city_id = app.dashboard_filter(p, 'city_id') or u.id in (select f.a from f))
    )
    select pe.id, pe.full_name,
           coalesce((select t.name from public.teams t where t.team_leader_id = pe.id and t.is_active order by t.name limit 1),
                    (select t.name from public.team_members m join public.teams t on t.id = m.team_id where m.user_id = pe.id limit 1)),
           pe.is_active, coalesce(f.n, 0), coalesce(f.rev, 0)::numeric, coalesce(f.nu, 0), coalesce(f.ru, 0),
           coalesce(f.c1, 0), coalesce(f.c2, 0), coalesce(f.c3, 0), coalesce(f.c4, 0),
           -- Units target: one-month units targets of the months in the period (month-based periods only).
           case when r.basis = 'month' then (
             select sum(t.target_value) from public.targets t
             where t.agent_id = pe.id and t.kpi = 'units' and t.period_start between r.from_month and r.to_month
               and t.period_end = (t.period_start + interval '1 month' - interval '1 day')::date) end,
           -- Band only for a single month (FR-CONF-07 is monthly).
           case when r.basis = 'month' and r.from_month = r.to_month then app.performance_band(coalesce(f.n, 0)) end,
           (rank() over (order by coalesce(f.n, 0) desc, coalesce(f.rev, 0) desc))::int
    from people pe
    left join f on f.a = pe.id
    order by 15, pe.full_name;
end;
$$;

-- ---------------------------------------------------------------------------
-- Audit and duplicates (§9.2): attempts, matched identity, rule, investigator, state, disposition
-- ---------------------------------------------------------------------------
create or replace function public.report_audit(p jsonb)
returns table (
  event_id uuid, occurred_at timestamptz, rule_code text, rule_name text, severity text, actor text, attempted jsonb,
  matched_type text, case_no bigint, case_status text, outcome text, investigator text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
  v_all boolean := app.permission_scope('customers.read') = 'all';
begin
  perform app.require_report('audit');
  select * into r from app.report_period(p);
  return query
    select e.id, e.occurred_at, e.rule_code, ar.name, e.severity, u.full_name,
           case when v_all then e.attempted_values
                else e.attempted_values
                  || coalesce(case when e.attempted_values ? 'phone' then jsonb_build_object('phone', '••••' || right(e.attempted_values ->> 'phone', 3)) end, '{}'::jsonb)
                  || coalesce(case when e.attempted_values ? 'index' then jsonb_build_object('index', '••••' || right(e.attempted_values ->> 'index', 3)) end, '{}'::jsonb)
           end,
           e.matched_entity_type, c.case_no, c.status, c.outcome, iv.full_name
    from public.audit_events e
    left join public.audit_rules ar on ar.code = e.rule_code
    left join public.user_profiles u on u.id = e.actor_id
    left join lateral (
      select ac.* from public.audit_case_links l join public.audit_cases ac on ac.id = l.case_id
      where l.entity_type = 'audit_events' and l.entity_id = e.id order by ac.opened_at limit 1) c on true
    left join public.user_profiles iv on iv.id = c.assigned_to
    where e.occurred_at >= (r.from_date::timestamp at time zone 'Africa/Mogadishu')
      and e.occurred_at < ((r.to_date + 1)::timestamp at time zone 'Africa/Mogadishu')
      and (nullif(p ->> 'rule', '') is null or e.rule_code = p ->> 'rule')
      and (app.dashboard_filter(p, 'agent_id') is null or e.actor_id = app.dashboard_filter(p, 'agent_id'))
    order by e.occurred_at desc, e.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Refunds (§9.2): requested / approved / rejected amounts, reason, branch, product, approver
-- ---------------------------------------------------------------------------
create or replace function public.report_refunds(p jsonb)
returns table (
  refund_id uuid, requested_at timestamptz, status text, amount numeric, amount_collected numeric, reason text, note text,
  customer_name text, branch text, city text, product text, agent text, requester text, decider text, decided_at timestamptz,
  decision_note text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
begin
  perform app.require_report('refunds');
  select * into r from app.report_period(p);
  return query
    select x.id, x.requested_at, x.status, x.amount, x.amount_collected, x.reason, x.note, x.customer_name, b.name, c.name, pr.code,
           ag.full_name, rq.full_name, dc.full_name, x.decided_at, x.decision_note
    from public.refunds x
    join public.branches b on b.id = x.branch_id
    join public.cities c on c.id = b.city_id
    join public.products pr on pr.id = x.product_id
    left join public.user_profiles ag on ag.id = x.agent_id
    left join public.user_profiles rq on rq.id = x.requested_by
    left join public.user_profiles dc on dc.id = x.decided_by
    where x.requested_at >= (r.from_date::timestamp at time zone 'Africa/Mogadishu')
      and x.requested_at < ((r.to_date + 1)::timestamp at time zone 'Africa/Mogadishu')
      and x.agent_id in (select u.user_id from app.report_users() u)
      and (nullif(p ->> 'status', '') is null or x.status = p ->> 'status')
      and (app.dashboard_filter(p, 'city_id') is null or b.city_id = app.dashboard_filter(p, 'city_id'))
      and (app.dashboard_filter(p, 'branch_id') is null or x.branch_id = app.dashboard_filter(p, 'branch_id'))
      and (app.dashboard_filter(p, 'agent_id') is null or x.agent_id = app.dashboard_filter(p, 'agent_id'))
      and (app.dashboard_filter(p, 'product_id') is null or x.product_id = app.dashboard_filter(p, 'product_id'))
    order by x.requested_at desc, x.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Stock reconciliation (§9.2, D-35): the Stock report for the period's dates, with names
-- ---------------------------------------------------------------------------
create or replace function public.report_stock(p jsonb)
returns table (
  location text, location_kind text, item text, opening int, received int, transferred_in int, transferred_out int, issued int,
  returned_in int, returned_out int, adjusted int, closing int, in_transit int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
begin
  perform app.require_report('stock');
  select * into r from app.report_period(p);
  return query
    select case l.kind when 'central' then 'Central Store' when 'faulty' then 'Faulty store' else coalesce(t.name, 'Team') end,
           l.kind, i.display_name, s.opening, s.received, s.transferred_in, s.transferred_out, s.issued, s.returned_in, s.returned_out,
           s.adjusted, s.closing, s.in_transit
    from public.stock_report(r.from_date, least(r.to_date, (now() at time zone 'Africa/Mogadishu')::date)) s
    join public.stock_locations l on l.id = s.location_id
    left join public.teams t on t.id = l.team_id
    join public.stock_items i on i.id = s.item_id
    where app.can_read_location(l.id)
    order by case l.kind when 'central' then 0 when 'faulty' then 1 else 2 end, 1, i.sort_order;
end;
$$;

-- ---------------------------------------------------------------------------
-- Export log report and recording an export (FR-REP-04)
-- ---------------------------------------------------------------------------
create or replace function public.report_export_log(p jsonb)
returns table (created_at timestamptz, user_name text, report text, format text, filters jsonb, row_count int)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
begin
  perform app.require_report('export_log');
  select * into r from app.report_period(p);
  return query
    select x.created_at, u.full_name, x.report, x.format, x.filters, x.row_count
    from public.export_log x left join public.user_profiles u on u.id = x.user_id
    where x.created_at >= (r.from_date::timestamp at time zone 'Africa/Mogadishu')
      and x.created_at < ((r.to_date + 1)::timestamp at time zone 'Africa/Mogadishu')
      and (app.dashboard_filter(p, 'agent_id') is null or x.user_id = app.dashboard_filter(p, 'agent_id'))
    order by x.created_at desc;
end;
$$;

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
  if p_format not in ('csv', 'xlsx') or p_rows is null or p_rows < 0 or jsonb_typeof(coalesce(p_filters, '{}'::jsonb)) <> 'object' then
    raise exception 'EXPORT_INVALID';
  end if;
  insert into public.export_log (user_id, report, format, filters, row_count)
  values (auth.uid(), p_report, p_format, coalesce(p_filters, '{}'::jsonb), p_rows)
  returning id into v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS, grants, change history
-- ---------------------------------------------------------------------------
alter table public.export_log enable row level security;
revoke all on public.export_log from anon, authenticated;
grant select on public.export_log to authenticated;
create policy export_log_read on public.export_log for select to authenticated
  using (app.is_active_user() and (app.has_permission('audit.read') or user_id = auth.uid()));

select app.enable_change_log('public.export_log');

revoke execute on function app.report_period(jsonb), app.report_allowed(text), app.require_report(text), app.report_users(),
  app.report_plan(jsonb), app.masked(text, uuid), app.report_sales_facts(jsonb) from public;

revoke execute on function public.report_people(), public.report_catalogue(), public.report_sales_summary(jsonb, text, boolean), public.report_sales_rows(jsonb, boolean),
  public.report_classification(jsonb), public.report_follow_up(jsonb), public.report_agents(jsonb), public.report_audit(jsonb),
  public.report_refunds(jsonb), public.report_stock(jsonb), public.report_export_log(jsonb), public.log_export(text, text, jsonb, int)
  from public, anon, authenticated, service_role;
grant execute on function public.report_people(), public.report_catalogue(), public.report_sales_summary(jsonb, text, boolean), public.report_sales_rows(jsonb, boolean),
  public.report_classification(jsonb), public.report_follow_up(jsonb), public.report_agents(jsonb), public.report_audit(jsonb),
  public.report_refunds(jsonb), public.report_stock(jsonb), public.report_export_log(jsonb), public.log_export(text, text, jsonb, int)
  to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261206090000', 'reports');

-- ================================ 20261207090000_reports_pdf ================================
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

insert into supabase_migrations.schema_migrations (version, name) values ('20261207090000', 'reports_pdf');

-- ================================ 20261208090000_payroll ================================
-- Phase 16 — Payroll and incentives (BRD §6.9 FR-PAY-01…15, §8.1; SDD §15; Roadmap Phase 16; D-46, T-33).
--
-- D-46 (owner, from the November 2026 payroll sheet) replaces D-05, D-07 and D-08: four pay rules chosen from each
-- person's payroll profile —
--   permanent : salary not on this payroll (paid by the company), incentive MAX(0, units − 15) × $5
--   hargeisa  : $100, incentive units × $5 once units ≥ 15 (else 0)
--   regional  : $100, incentive units × $5 from the first sale
--   fttb      : $200, incentive units × $5 once units ≥ 8 (else 0)
-- Part month: full month = full salary; otherwise salary ÷ 26 × days worked (from the start date / to the end date,
-- Fridays and public holidays excluded), never more than the full salary. Counting month: approved by the last day of
-- the month (payroll_cutoff_day = 0). Bands per rule (Hargeisa 20/15, regional 12/10, FTTB 12/8).
--
-- pay_rules        : the four rules, versioned by effective month (Settings, Super Admin).
-- payroll_groups   : the sheet's Region column and its order.
-- payroll_profiles : per person and effective month: rule, group, optional salary override, ZAAD number, sort_position.
-- payroll_runs / payroll_lines / payroll_adjustments : one run per month (draft → under_review → finalized). Lines are a
--                    snapshot (rule values, units, revenue, salary, days, incentive, adjustments, gross, ZAAD, sale ids).
--                    Finalized runs and their lines never change.
-- monthly_rankings : written once when a month is finalized (rank, units, revenue, band, best agent, streak; titles in
--                    Phase 19).
-- Finalized-month lock (D-30): a sale paid in a finalized run cannot change (refund reversal still allowed); its items
-- cannot change. Corrections go through adjustments in the next run (refunds, Confirmed-issue cases).

-- ---------------------------------------------------------------------------
-- Settings (D-46): sales count only when approved by the last day of the month
-- ---------------------------------------------------------------------------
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

update public.app_settings set value = '0'::jsonb,
  description = 'Days into the next month a sale may still be approved and count in its own month (0 = only sales approved by the last day of the month, D-46)'
 where key = 'payroll_cutoff_day';

-- ---------------------------------------------------------------------------
-- Pay rules, groups and profiles
-- ---------------------------------------------------------------------------
create table public.pay_rules (
  id              uuid primary key default gen_random_uuid(),
  code            text not null check (code in ('permanent', 'hargeisa', 'regional', 'fttb')),
  effective_month date not null check (effective_month = date_trunc('month', effective_month)::date),
  pays_salary     boolean not null,
  base_salary     numeric(10, 2) not null check (base_salary >= 0 and base_salary <= 100000),
  incentive_mode  text not null check (incentive_mode in ('above', 'all_at_threshold', 'all')),
  threshold       int not null check (threshold between 0 and 1000),
  rate            numeric(10, 2) not null check (rate >= 0 and rate <= 1000),
  band_target     int not null check (band_target between 1 and 1000),
  band_baseline   int not null check (band_baseline >= 0),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  updated_by      uuid,
  constraint pay_rules_version unique (code, effective_month),
  constraint pay_rules_band_order check (band_baseline < band_target)
);
create trigger pay_rules_touch before update on public.pay_rules for each row execute function app.touch_updated();
comment on table public.pay_rules is 'The four pay rules of D-46, versioned by effective month. A month uses the latest version on or before it.';

insert into public.pay_rules (code, effective_month, pays_salary, base_salary, incentive_mode, threshold, rate, band_target, band_baseline) values
  ('permanent', '2026-01-01', false, 0,   'above',            15, 5, 20, 15),
  ('hargeisa',  '2026-01-01', true,  100, 'all_at_threshold', 15, 5, 20, 15),
  ('regional',  '2026-01-01', true,  100, 'all',              0,  5, 12, 10),
  ('fttb',      '2026-01-01', true,  200, 'all_at_threshold', 8,  5, 12, 8);

create table public.payroll_groups (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique check (length(btrim(name)) between 2 and 60),
  sort_order int not null default 0,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create trigger payroll_groups_touch before update on public.payroll_groups for each row execute function app.touch_updated();
insert into public.payroll_groups (name, sort_order) values
  ('OutdoorSalesHargeisa', 1), ('OutdoorSalesBorama', 2), ('OutdoorFTTBHargeisa', 3), ('OutdoorSalesBerbera', 4), ('OutdoorSalesBurco', 5);

create table public.payroll_profiles (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.user_profiles (id),
  effective_month date not null check (effective_month = date_trunc('month', effective_month)::date),
  pay_rule        text not null check (pay_rule in ('permanent', 'hargeisa', 'regional', 'fttb')),
  group_id        uuid not null references public.payroll_groups (id),
  base_salary     numeric(10, 2) check (base_salary is null or (base_salary >= 0 and base_salary <= 100000)), -- null = the rule's salary
  zaad_number     text check (zaad_number is null or zaad_number ~ '^063[0-9]{7}$'),
  sort_position        int check (sort_position is null or sort_position between 1 and 9999),
  note            text check (note is null or length(note) <= 300),
  created_at      timestamptz not null default now(),
  created_by      uuid,
  updated_at      timestamptz not null default now(),
  updated_by      uuid,
  constraint payroll_profiles_version unique (user_id, effective_month)
);
create trigger payroll_profiles_touch before update on public.payroll_profiles for each row execute function app.touch_updated();
comment on table public.payroll_profiles is 'Payroll profile per person, versioned by effective month (D-46). Written only by public.save_payroll_profile (Super Admin).';

-- The profile and rule a month uses: the latest version on or before it.
create or replace function app.profile_for(p_user uuid, p_month date)
returns public.payroll_profiles
language sql
stable
security definer
set search_path = ''
as $$
  select * from public.payroll_profiles
  where user_id = p_user and effective_month <= date_trunc('month', p_month)::date
  order by effective_month desc limit 1
$$;

create or replace function app.rule_for(p_code text, p_month date)
returns public.pay_rules
language sql
stable
security definer
set search_path = ''
as $$
  select * from public.pay_rules
  where code = p_code and effective_month <= date_trunc('month', p_month)::date
  order by effective_month desc limit 1
$$;

-- Incentive (D-46): above = only units above the threshold; all_at_threshold = every unit once the threshold is
-- reached; all = every unit.
create or replace function app.pay_incentive(p_mode text, p_threshold int, p_rate numeric, p_units int)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select round(case p_mode
    when 'above' then greatest(0, p_units - p_threshold) * p_rate
    when 'all_at_threshold' then case when p_units >= p_threshold then p_units * p_rate else 0 end
    when 'all' then greatest(0, p_units) * p_rate
    else 0 end, 2)
$$;

-- Working days between two dates (inclusive): Fridays and public holidays excluded (D-46).
create or replace function app.working_days(p_from date, p_to date)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int
  from generate_series(p_from, p_to, interval '1 day') d
  where p_from <= p_to
    and extract(dow from d) <> 5
    and not exists (select 1 from public.public_holidays h where h.holiday_date = d::date)
$$;

-- Salary for the month: full when the person was there the whole month; otherwise full ÷ 26 × working days,
-- never more than full. Days = null for a full month.
create or replace function app.salary_for_month(p_full numeric, p_start date, p_end date, p_month date, out days int, out amount numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_m0 date := date_trunc('month', p_month)::date;
  v_m1 date := (date_trunc('month', p_month) + interval '1 month' - interval '1 day')::date;
  v_s date := greatest(p_start, v_m0);
  v_e date := least(coalesce(p_end, v_m1), v_m1);
begin
  if v_s > v_e then
    days := 0;
    amount := 0;
  elsif p_start <= v_m0 and (p_end is null or p_end >= v_m1) then
    days := null;
    amount := p_full;
  else
    days := app.working_days(v_s, v_e);
    amount := least(p_full, round(p_full / 26 * days, 2));
  end if;
end;
$$;

-- Performance band per person (D-46): the band values of their pay rule for that month, else Settings.
create or replace function app.person_band_limits(p_user uuid, p_month date, out target int, out baseline int)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rule public.pay_rules;
  v_profile public.payroll_profiles;
begin
  v_profile := app.profile_for(p_user, p_month);
  if v_profile.id is not null then v_rule := app.rule_for(v_profile.pay_rule, p_month); end if;
  target := coalesce(v_rule.band_target, (select (value #>> '{}')::int from public.app_settings where key = 'performance_target_units'), 20);
  baseline := coalesce(v_rule.band_baseline, (select (value #>> '{}')::int from public.app_settings where key = 'performance_baseline_units'), 15);
end;
$$;

create or replace function app.person_band(p_user uuid, p_month date, p_units int)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case when p_units >= l.target then 'target_met' when p_units >= l.baseline then 'baseline' else 'underperforming' end
  from app.person_band_limits(p_user, p_month) l
$$;

-- ---------------------------------------------------------------------------
-- Runs, lines, adjustments, rankings
-- ---------------------------------------------------------------------------
create table public.payroll_runs (
  id            uuid primary key default gen_random_uuid(),
  month         date not null unique check (month = date_trunc('month', month)::date),
  status        text not null default 'draft' check (status in ('draft', 'under_review', 'finalized')),
  settings      jsonb not null default '{}'::jsonb,       -- snapshot: cutoff day and the rule versions used
  calculated_at timestamptz,
  calculated_by uuid references public.user_profiles (id),
  reviewed_at   timestamptz,
  reviewed_by   uuid references public.user_profiles (id),
  finalized_at  timestamptz,
  finalized_by  uuid references public.user_profiles (id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  updated_by    uuid,
  constraint payroll_runs_final check ((status = 'finalized') = (finalized_at is not null))
);
create trigger payroll_runs_touch before update on public.payroll_runs for each row execute function app.touch_updated();

create or replace function app.payroll_run_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then raise exception 'payroll runs cannot be deleted'; end if;
  if old.status = 'finalized' then raise exception 'PAYROLL_FINALIZED'; end if;
  return new;
end;
$$;
create trigger payroll_runs_guard before update or delete on public.payroll_runs for each row execute function app.payroll_run_guard();

create table public.payroll_lines (
  id              uuid primary key default gen_random_uuid(),
  run_id          uuid not null references public.payroll_runs (id),
  user_id         uuid not null references public.user_profiles (id),
  line_no         int not null default 0,
  full_name       text not null,
  group_name      text,
  group_order     int not null default 999,
  pay_rule        text check (pay_rule in ('permanent', 'hargeisa', 'regional', 'fttb')),
  incentive_mode  text,
  threshold       int,
  rate            numeric(10, 2),
  pays_salary     boolean not null default false,
  base_full       numeric(10, 2),
  days_worked     int,
  base_salary     numeric(10, 2),                      -- null = not on this payroll (permanent)
  ftta            int not null default 0,
  fttb            int not null default 0,
  ftth            int not null default 0,
  lte             int not null default 0,
  grand_total     int not null default 0,
  new_units       int not null default 0,
  retention_units int not null default 0,
  revenue         numeric(12, 2) not null default 0,
  incentive       numeric(10, 2) not null default 0,
  adjustments     numeric(10, 2) not null default 0,
  gross           numeric(10, 2) not null default 0,
  zaad_number     text,
  sale_ids        uuid[] not null default '{}',
  on_hold         boolean not null default false,
  mismatch        boolean not null default false,
  missing_profile boolean not null default false,
  zaad_invalid    boolean not null default false,
  created_at      timestamptz not null default now(),
  constraint payroll_lines_one unique (run_id, user_id)
);
create index payroll_lines_sales_idx on public.payroll_lines using gin (sale_ids);
create index payroll_lines_user_idx on public.payroll_lines (user_id);

create table public.payroll_adjustments (
  id             uuid primary key default gen_random_uuid(),
  run_id         uuid not null references public.payroll_runs (id),
  pending_id     uuid not null unique references public.payroll_pending_adjustments (id),
  user_id        uuid not null references public.user_profiles (id),
  sale_id        uuid not null references public.sales (id),
  original_month date not null,
  units_delta    int not null,
  revenue_delta  numeric(10, 2) not null,
  amount         numeric(10, 2) not null,
  reason         text not null,
  created_at     timestamptz not null default now()
);

-- Lines and adjustments of a finalized run never change.
create or replace function app.payroll_line_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.payroll_runs r where r.id = case when tg_op = 'INSERT' then new.run_id else old.run_id end and r.status = 'finalized') then
    raise exception 'PAYROLL_FINALIZED';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
create trigger payroll_lines_guard before insert or update or delete on public.payroll_lines for each row execute function app.payroll_line_guard();
create trigger payroll_adjustments_guard before insert or update or delete on public.payroll_adjustments for each row execute function app.payroll_line_guard();
create trigger payroll_lines_no_truncate before truncate on public.payroll_lines for each statement execute function app.prevent_change();
create trigger payroll_adjustments_no_truncate before truncate on public.payroll_adjustments for each statement execute function app.prevent_change();

create table public.monthly_rankings (
  month            date not null,
  agent_id         uuid not null references public.user_profiles (id),
  run_id           uuid not null references public.payroll_runs (id),
  rank             int not null,
  eligible_units   int not null,
  eligible_revenue numeric(12, 2) not null,
  band             text not null check (band in ('target_met', 'baseline', 'underperforming')),
  is_best_agent    boolean not null default false,
  streak_months    int not null default 0,
  title            text check (title in ('best_agent', 'hall_of_fame', 'champion')),  -- Phase 19
  created_at       timestamptz not null default now(),
  primary key (month, agent_id)
);
create trigger monthly_rankings_append_only before update or delete on public.monthly_rankings for each row execute function app.prevent_change();
create trigger monthly_rankings_no_truncate before truncate on public.monthly_rankings for each statement execute function app.prevent_change();

-- Replaces Phase 12's stub: a month is finalized when its payroll run is.
create or replace function app.month_finalized(p_month date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.payroll_runs where month = date_trunc('month', p_month)::date and status = 'finalized')
$$;

-- Was this sale paid in a finalized run?
create or replace function app.sale_paid(p_sale uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.payroll_lines l join public.payroll_runs r on r.id = l.run_id
                 where r.status = 'finalized' and l.sale_ids @> array[p_sale])
$$;

-- ---------------------------------------------------------------------------
-- Finalized-month lock (D-30, FR-SALE-21): paid sales and their items do not change; a refund may still reverse one.
-- ---------------------------------------------------------------------------
create or replace function app.finalized_sale_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.sale_paid(old.id) then return case when tg_op = 'DELETE' then old else new end; end if;
  if tg_op = 'UPDATE' and old.status = 'approved' and new.status = 'reversed'
     -- sale_month is generated, so it is not filled in yet inside a BEFORE trigger.
     and (to_jsonb(new) - 'status' - 'updated_at' - 'updated_by' - 'sale_month') = (to_jsonb(old) - 'status' - 'updated_at' - 'updated_by' - 'sale_month') then
    return new;
  end if;
  raise exception 'MONTH_FINALIZED';
end;
$$;
create trigger sales_finalized_lock before update or delete on public.sales for each row execute function app.finalized_sale_guard();

create or replace function app.finalized_item_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.sale_paid(case when tg_op = 'INSERT' then new.sale_id else old.sale_id end) then raise exception 'MONTH_FINALIZED'; end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
create trigger sale_items_finalized_lock before insert or update or delete on public.sale_items for each row execute function app.finalized_item_guard();

-- ---------------------------------------------------------------------------
-- Adjustments: Confirmed-issue cases on sales already paid (FR-PAY-13), alongside Phase 12's refunds
-- ---------------------------------------------------------------------------
alter table public.payroll_pending_adjustments drop constraint payroll_pending_adjustments_source_type_check;
alter table public.payroll_pending_adjustments add constraint payroll_pending_adjustments_source_type_check
  check (source_type in ('refund', 'audit_case'));
alter table public.payroll_pending_adjustments drop constraint payroll_pending_source_unique;
alter table public.payroll_pending_adjustments add constraint payroll_pending_source_unique unique (source_type, source_id, sale_id);

create or replace function app.on_case_confirmed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'resolved' and new.outcome = 'confirmed_issue' and old.status <> 'resolved' then
    insert into public.payroll_pending_adjustments (source_type, source_id, sale_id, agent_id, original_month, units_delta, revenue_delta, reason)
    select 'audit_case', new.id, s.id, s.agent_id, r.month, -1, -s.amount_collected,
           'Confirmed issue (case ' || new.case_no || ') on a sale paid in ' || to_char(r.month, 'FMMonth YYYY')
    from public.audit_case_links l
    join public.sales s on s.id = l.entity_id
    join public.payroll_lines pl on pl.sale_ids @> array[s.id]
    join public.payroll_runs r on r.id = pl.run_id and r.status = 'finalized'
    where l.case_id = new.id and l.entity_type = 'sales' and s.status = 'approved'
    on conflict do nothing;
  end if;
  return null;
end;
$$;
create trigger audit_cases_payroll_adjustment after update on public.audit_cases for each row execute function app.on_case_confirmed();

-- ---------------------------------------------------------------------------
-- Calculation (FR-PAY-01…13)
-- ---------------------------------------------------------------------------
-- Rebuild the lines and adjustments of a run that is not finalized. Returns a fingerprint of the result.
create or replace function app.payroll_build(p_run uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.payroll_runs;
  v_m0 date;
  v_m1 date;
  a record;
  v_before int;
  v_line public.payroll_lines;
  v_amount numeric;
begin
  select * into v_run from public.payroll_runs where id = p_run for update;
  if v_run.status = 'finalized' then raise exception 'PAYROLL_FINALIZED'; end if;
  v_m0 := v_run.month;
  v_m1 := (v_m0 + interval '1 month' - interval '1 day')::date;

  delete from public.payroll_adjustments where run_id = p_run;
  delete from public.payroll_lines where run_id = p_run;

  insert into public.payroll_lines (
    run_id, user_id, full_name, group_name, group_order, pay_rule, incentive_mode, threshold, rate, pays_salary, base_full, days_worked,
    base_salary, ftta, fttb, ftth, lte, grand_total, new_units, retention_units, revenue, incentive, adjustments, gross, zaad_number,
    sale_ids, on_hold, mismatch, missing_profile, zaad_invalid)
  with facts as (
    select e.*, pr.code from app.eligible_sales(v_m0) e join public.products pr on pr.id = e.product_id
  ),
  agg as (
    select f.agent_id,
           (count(*) filter (where f.code = 'FTTA'))::int as c_ftta, (count(*) filter (where f.code = 'FTTB'))::int as c_fttb,
           (count(*) filter (where f.code = 'FTTH'))::int as c_ftth, (count(*) filter (where f.code = 'LTE'))::int as c_lte,
           count(*)::int as total,
           (count(*) filter (where f.customer_type = 'new'))::int as nu,
           (count(*) filter (where f.customer_type = 'retention'))::int as ru,
           coalesce(sum(f.amount), 0) as rev, array_agg(f.sale_id order by f.sale_id) as ids, bool_or(f.on_hold) as held
    from facts f group by f.agent_id
  ),
  pending as (
    select distinct p.agent_id from public.payroll_pending_adjustments p
    where p.original_month < v_m0 and not exists (select 1 from public.payroll_adjustments x where x.pending_id = p.id)
  ),
  people as (
    select u.id from public.user_profiles u
    where u.start_date <= v_m1 and (u.end_date is null or u.end_date >= v_m0)
      and exists (select 1 from public.payroll_profiles pp where pp.user_id = u.id and pp.effective_month <= v_m0)
    union select agg.agent_id from agg
    union select pending.agent_id from pending
  ),
  x as (
    select u.id, u.full_name, u.start_date, u.end_date, pf.pay_rule as rule_code, pf.base_salary as salary_override, pf.zaad_number as zaad,
           pf.sort_position, g.name as gname, g.sort_order as gorder, rl.pays_salary as pays, rl.base_salary as rule_salary,
           rl.incentive_mode as mode, rl.threshold as thr, rl.rate as rt, pf.id is null as no_profile,
           coalesce(agg.c_ftta, 0) as c_ftta, coalesce(agg.c_fttb, 0) as c_fttb, coalesce(agg.c_ftth, 0) as c_ftth, coalesce(agg.c_lte, 0) as c_lte,
           coalesce(agg.total, 0) as total, coalesce(agg.nu, 0) as nu, coalesce(agg.ru, 0) as ru, coalesce(agg.rev, 0) as rev,
           coalesce(agg.ids, '{}'::uuid[]) as ids, coalesce(agg.held, false) as held
    from people p
    join public.user_profiles u on u.id = p.id
    left join lateral (select * from app.profile_for(u.id, v_m0)) pf on pf.id is not null
    left join public.payroll_groups g on g.id = pf.group_id
    left join lateral (select * from app.rule_for(pf.pay_rule, v_m0)) rl on rl.id is not null
    left join agg on agg.agent_id = u.id
  )
  select p_run, x.id, x.full_name, x.gname, coalesce(x.gorder, 999), x.rule_code, x.mode, x.thr, x.rt, coalesce(x.pays, false),
         case when x.pays then coalesce(x.salary_override, x.rule_salary) end,
         case when x.pays then (app.salary_for_month(coalesce(x.salary_override, x.rule_salary), x.start_date, x.end_date, v_m0)).days end,
         case when x.pays then (app.salary_for_month(coalesce(x.salary_override, x.rule_salary), x.start_date, x.end_date, v_m0)).amount end,
         x.c_ftta, x.c_fttb, x.c_ftth, x.c_lte, x.c_ftta + x.c_fttb + x.c_ftth + x.c_lte, x.nu, x.ru, x.rev,
         case when x.mode is null then 0 else app.pay_incentive(x.mode, x.thr, x.rt, x.total) end,
         0, 0, x.zaad, x.ids, x.held, (x.nu + x.ru) <> (x.c_ftta + x.c_fttb + x.c_ftth + x.c_lte) or x.total <> (x.c_ftta + x.c_fttb + x.c_ftth + x.c_lte),
         x.no_profile, false
  from x;

  -- Adjustments from earlier finalized months (refunds and Confirmed issues on paid sales), oldest first.
  for a in
    select p.* from public.payroll_pending_adjustments p
    where p.original_month < v_m0 and not exists (select 1 from public.payroll_adjustments x where x.pending_id = p.id)
    order by p.created_at, p.id
  loop
    select l.* into v_line from public.payroll_lines l join public.payroll_runs r on r.id = l.run_id
     where r.month = a.original_month and r.status = 'finalized' and l.user_id = a.agent_id;
    v_amount := 0;
    if v_line.id is not null and v_line.incentive_mode is not null then
      select v_line.grand_total + coalesce(sum(x.units_delta), 0) into v_before
      from public.payroll_adjustments x join public.payroll_runs r on r.id = x.run_id
      where (r.status = 'finalized' or r.id = p_run) and x.user_id = a.agent_id and x.original_month = a.original_month;
      v_amount := app.pay_incentive(v_line.incentive_mode, v_line.threshold, v_line.rate, v_before + a.units_delta)
                - app.pay_incentive(v_line.incentive_mode, v_line.threshold, v_line.rate, v_before);
    end if;
    insert into public.payroll_adjustments (run_id, pending_id, user_id, sale_id, original_month, units_delta, revenue_delta, amount, reason)
    values (p_run, a.id, a.agent_id, a.sale_id, a.original_month, a.units_delta, a.revenue_delta, v_amount, a.reason);
  end loop;

  update public.payroll_lines l
     set adjustments = coalesce((select sum(x.amount) from public.payroll_adjustments x where x.run_id = p_run and x.user_id = l.user_id), 0)
   where l.run_id = p_run;
  update public.payroll_lines l
     set gross = coalesce(l.base_salary, 0) + l.incentive + l.adjustments,
         zaad_invalid = (coalesce(l.base_salary, 0) + l.incentive + l.adjustments) > 0 and l.zaad_number is null
   where l.run_id = p_run;
  update public.payroll_lines l
     set line_no = n.rn
    from (select l2.id, row_number() over (
            order by l2.group_order, (select pf.sort_position from app.profile_for(l2.user_id, v_m0) pf) nulls last, l2.full_name, l2.user_id) as rn
          from public.payroll_lines l2 where l2.run_id = p_run) n
   where l.id = n.id;

  update public.payroll_runs
     set settings = jsonb_build_object(
           'cutoff_day', coalesce((select (value #>> '{}')::int from public.app_settings where key = 'payroll_cutoff_day'), 0),
           'rules', (select jsonb_object_agg(c, to_jsonb(app.rule_for(c, v_m0)) - 'id' - 'created_at' - 'updated_at' - 'updated_by')
                     from unnest(array['permanent', 'hargeisa', 'regional', 'fttb']) c))
   where id = p_run;

  return (select md5(coalesce(string_agg(l.user_id::text || ':' || l.gross::text || ':' || l.grand_total::text || ':' || coalesce(l.zaad_number, '') || ':' || coalesce(l.pay_rule, '') || ':' || array_to_string(l.sale_ids, ','), '|' order by l.user_id), '')
                     || coalesce((select string_agg(x.pending_id::text || ':' || x.amount::text, '|' order by x.pending_id) from public.payroll_adjustments x where x.run_id = p_run), ''))
          from public.payroll_lines l where l.run_id = p_run);
end;
$$;

create or replace function app.require_payroll(p_permission text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if app.permission_scope(p_permission) is distinct from 'all' then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
end;
$$;

-- Calculate (or recalculate) a month: the run goes back to draft.
create or replace function public.payroll_calculate(p_month date)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_run public.payroll_runs;
begin
  perform app.require_payroll('payroll.calculate');
  if p_month is null or v_month > app.business_month(now()) then raise exception 'PAYROLL_MONTH'; end if;
  perform pg_advisory_xact_lock(hashtext('payroll:' || v_month::text));
  select * into v_run from public.payroll_runs where month = v_month for update;
  if found and v_run.status = 'finalized' then raise exception 'PAYROLL_FINALIZED'; end if;
  if not found then
    insert into public.payroll_runs (month) values (v_month) returning * into v_run;
  end if;
  perform app.payroll_build(v_run.id);
  update public.payroll_runs set status = 'draft', calculated_at = now(), calculated_by = auth.uid(), reviewed_at = null, reviewed_by = null
   where id = v_run.id;
  perform app.log_activity('payroll.calculate', 'payroll_runs', v_run.id, jsonb_build_object('month', v_month));
  return v_run.id;
end;
$$;

-- Send for review (or back to draft).
create or replace function public.payroll_set_review(p_month date, p_review boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.payroll_runs;
begin
  perform app.require_payroll('payroll.calculate');
  select * into v_run from public.payroll_runs where month = date_trunc('month', p_month)::date for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_run.status = 'finalized' then raise exception 'PAYROLL_FINALIZED'; end if;
  update public.payroll_runs
     set status = case when p_review then 'under_review' else 'draft' end,
         reviewed_at = case when p_review then now() end, reviewed_by = case when p_review then auth.uid() end
   where id = v_run.id;
  perform app.log_activity(case when p_review then 'payroll.review' else 'payroll.back_to_draft' end, 'payroll_runs', v_run.id,
    jsonb_build_object('month', v_run.month));
end;
$$;

-- Finalize (FR-PAY-10, 12): under review, nothing changed since the last calculation, no blocking line.
create or replace function public.payroll_finalize(p_month date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.payroll_runs;
  v_before text;
  v_after text;
begin
  perform app.require_payroll('payroll.finalize');
  perform pg_advisory_xact_lock(hashtext('payroll:' || date_trunc('month', p_month)::date::text));
  select * into v_run from public.payroll_runs where month = date_trunc('month', p_month)::date for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_run.status = 'finalized' then raise exception 'PAYROLL_FINALIZED'; end if;
  if v_run.status <> 'under_review' then raise exception 'PAYROLL_NOT_REVIEWED'; end if;
  if v_run.month >= app.business_month(now()) then raise exception 'PAYROLL_MONTH_OPEN'; end if;

  select md5(coalesce(string_agg(l.user_id::text || ':' || l.gross::text || ':' || l.grand_total::text || ':' || coalesce(l.zaad_number, '') || ':' || coalesce(l.pay_rule, '') || ':' || array_to_string(l.sale_ids, ','), '|' order by l.user_id), '')
             || coalesce((select string_agg(x.pending_id::text || ':' || x.amount::text, '|' order by x.pending_id) from public.payroll_adjustments x where x.run_id = v_run.id), ''))
    into v_before from public.payroll_lines l where l.run_id = v_run.id;
  v_after := app.payroll_build(v_run.id);
  if v_before is distinct from v_after then raise exception 'PAYROLL_CHANGED'; end if;
  if exists (select 1 from public.payroll_lines l where l.run_id = v_run.id and (l.on_hold or l.mismatch or l.missing_profile or l.zaad_invalid)) then
    raise exception 'PAYROLL_BLOCKED';
  end if;

  insert into public.monthly_rankings (month, agent_id, run_id, rank, eligible_units, eligible_revenue, band, is_best_agent, streak_months)
  select v_run.month, r.user_id, v_run.id, r.rk, r.grand_total, r.revenue, app.person_band(r.user_id, v_run.month, r.grand_total), r.rk = 1,
         case when r.rk = 1 then coalesce((select m.streak_months from public.monthly_rankings m
                                            where m.agent_id = r.user_id and m.month = (v_run.month - interval '1 month')::date and m.is_best_agent), 0) + 1
              else 0 end
  from (select l.user_id, l.grand_total, l.revenue, rank() over (order by l.grand_total desc, l.revenue desc)::int as rk
        from public.payroll_lines l where l.run_id = v_run.id and l.grand_total > 0) r;

  update public.payroll_runs set status = 'finalized', finalized_at = now(), finalized_by = auth.uid() where id = v_run.id;
  perform app.log_activity('payroll.finalize', 'payroll_runs', v_run.id,
    jsonb_build_object('month', v_run.month, 'gross', (select sum(gross) from public.payroll_lines where run_id = v_run.id)));
end;
$$;

-- ---------------------------------------------------------------------------
-- Rules, groups and profiles (Super Admin: settings.manage)
-- ---------------------------------------------------------------------------
create or replace function app.normalize_zaad(p_value text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text := regexp_replace(coalesce(p_value, ''), '[^0-9]', '', 'g');
begin
  if v = '' then return null; end if;
  if v ~ '^063[0-9]{7}$' then return v; end if;
  if v ~ '^63[0-9]{7}$' then return '0' || v; end if;
  if v ~ '^[0-9]{7}$' then return '063' || v; end if;
  raise exception 'ZAAD_INVALID';
end;
$$;

create or replace function public.save_pay_rule(p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := p ->> 'code';
  v_month date;
  v_mode text;
begin
  if not app.has_permission('settings.manage') then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if v_code not in ('permanent', 'hargeisa', 'regional', 'fttb') then raise exception 'RULE_INVALID'; end if;
  v_mode := case v_code when 'permanent' then 'above' when 'regional' then 'all' else 'all_at_threshold' end;
  begin
    v_month := date_trunc('month', (p ->> 'effective_month')::date)::date;
    insert into public.pay_rules (code, effective_month, pays_salary, base_salary, incentive_mode, threshold, rate, band_target, band_baseline, updated_by)
    values (v_code, v_month, v_code <> 'permanent', case when v_code = 'permanent' then 0 else (p ->> 'base_salary')::numeric end, v_mode,
            case when v_code = 'regional' then 0 else (p ->> 'threshold')::int end, (p ->> 'rate')::numeric,
            (p ->> 'band_target')::int, (p ->> 'band_baseline')::int, auth.uid())
    on conflict (code, effective_month) do update
      set base_salary = excluded.base_salary, threshold = excluded.threshold, rate = excluded.rate,
          band_target = excluded.band_target, band_baseline = excluded.band_baseline, updated_by = auth.uid();
  exception
    when check_violation or invalid_text_representation or numeric_value_out_of_range or not_null_violation then
      raise exception 'RULE_INVALID';
  end;
  if v_month is null then raise exception 'RULE_INVALID'; end if;
  perform app.log_activity('payroll.rule_save', 'pay_rules', null, jsonb_build_object('rule', p));
end;
$$;

create or replace function public.save_payroll_group(p_id uuid, p_name text, p_order int, p_active boolean default true)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not app.has_permission('settings.manage') then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if p_name is null or length(btrim(p_name)) not between 2 and 60 then raise exception 'GROUP_INVALID'; end if;
  if p_id is null then
    insert into public.payroll_groups (name, sort_order, is_active, updated_by) values (btrim(p_name), coalesce(p_order, 0), coalesce(p_active, true), auth.uid())
    returning id into v_id;
  else
    update public.payroll_groups set name = btrim(p_name), sort_order = coalesce(p_order, 0), is_active = coalesce(p_active, true), updated_by = auth.uid()
     where id = p_id returning id into v_id;
    if v_id is null then raise exception 'NOT_FOUND'; end if;
  end if;
  perform app.log_activity('payroll.group_save', 'payroll_groups', v_id, jsonb_build_object('name', p_name, 'order', p_order));
  return v_id;
exception when unique_violation then
  raise exception 'GROUP_EXISTS';
end;
$$;

-- p: { user_id, effective_month, pay_rule, group_id, base_salary?, zaad_number?, sort_position?, note? }
create or replace function public.save_payroll_profile(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_user uuid;
  v_month date;
  v_zaad text;
begin
  if not app.has_permission('settings.manage') then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  v_zaad := app.normalize_zaad(p ->> 'zaad_number');
  begin
    v_user := (p ->> 'user_id')::uuid;
    v_month := date_trunc('month', (p ->> 'effective_month')::date)::date;
  exception when others then
    raise exception 'PROFILE_INVALID';
  end;
  if v_user is null or v_month is null
     or not exists (select 1 from public.user_roles r where r.user_id = v_user and r.role_key in ('agent', 'team_leader')) then
    raise exception 'PROFILE_INVALID';
  end if;
  begin
    insert into public.payroll_profiles (user_id, effective_month, pay_rule, group_id, base_salary, zaad_number, sort_position, note, created_by, updated_by)
    values (v_user, v_month, p ->> 'pay_rule', nullif(p ->> 'group_id', '')::uuid, nullif(p ->> 'base_salary', '')::numeric, v_zaad,
            nullif(p ->> 'sort_position', '')::int, nullif(btrim(coalesce(p ->> 'note', '')), ''), auth.uid(), auth.uid())
    on conflict (user_id, effective_month) do update
      set pay_rule = excluded.pay_rule, group_id = excluded.group_id, base_salary = excluded.base_salary, zaad_number = excluded.zaad_number,
          sort_position = excluded.sort_position, note = excluded.note, updated_by = auth.uid()
    returning id into v_id;
  exception
    when check_violation or invalid_text_representation or numeric_value_out_of_range or not_null_violation or foreign_key_violation then
      raise exception 'PROFILE_INVALID';
  end;
  perform app.log_activity('payroll.profile_save', 'payroll_profiles', v_id,
    jsonb_build_object('user_id', v_user, 'effective_month', v_month, 'pay_rule', p ->> 'pay_rule', 'base_salary', p ->> 'base_salary'));
  return v_id;
end;
$$;

-- People who can be on the payroll, with the profile a month uses (Super Admin; Finance reads).
create or replace function public.payroll_people(p_month date)
returns table (
  user_id uuid, full_name text, employment_type text, is_active boolean, start_date date, end_date date, roles text[],
  profile_id uuid, effective_month date, pay_rule text, group_id uuid, group_name text, base_salary numeric, zaad_number text, sort_position int, note text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (app.has_permission('settings.manage') or app.permission_scope('payroll.read') = 'all') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    select u.id, u.full_name, u.employment_type, u.is_active, u.start_date, u.end_date,
           array(select r.role_key from public.user_roles r where r.user_id = u.id order by r.role_key),
           pf.id, pf.effective_month, pf.pay_rule, pf.group_id, g.name, pf.base_salary, pf.zaad_number, pf.sort_position, pf.note
    from public.user_profiles u
    left join lateral (select * from app.profile_for(u.id, p_month)) pf on pf.id is not null
    left join public.payroll_groups g on g.id = pf.group_id
    where exists (select 1 from public.user_roles r where r.user_id = u.id and r.role_key in ('agent', 'team_leader'))
    order by g.sort_order nulls last, pf.sort_position nulls last, u.full_name;
end;
$$;

-- Per-person band values for the dashboard (D-46): the person's rule for the month.
create or replace function public.dashboard_person_bands(p_month date)
returns table (user_id uuid, band_target int, band_baseline int)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_permission('dashboard.read');
  return query
    select su.user_id, l.target, l.baseline
    from app.scope_users('dashboard.read') su, lateral app.person_band_limits(su.user_id, p_month) l;
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS, grants, change history
-- ---------------------------------------------------------------------------
alter table public.pay_rules enable row level security;
alter table public.payroll_groups enable row level security;
alter table public.payroll_profiles enable row level security;
alter table public.payroll_runs enable row level security;
alter table public.payroll_lines enable row level security;
alter table public.payroll_adjustments enable row level security;
alter table public.monthly_rankings enable row level security;
revoke all on public.pay_rules, public.payroll_groups, public.payroll_profiles, public.payroll_runs, public.payroll_lines,
  public.payroll_adjustments, public.monthly_rankings from anon, authenticated;
grant select on public.pay_rules, public.payroll_groups, public.payroll_profiles, public.payroll_runs, public.payroll_lines,
  public.payroll_adjustments, public.monthly_rankings to authenticated;

create policy pay_rules_read on public.pay_rules for select to authenticated
  using (app.is_active_user() and (app.has_permission('payroll.read') or app.has_permission('settings.manage')));
create policy payroll_groups_read on public.payroll_groups for select to authenticated
  using (app.is_active_user() and (app.has_permission('payroll.read') or app.has_permission('settings.manage')));
create policy payroll_profiles_read on public.payroll_profiles for select to authenticated
  using (app.is_active_user() and (app.has_permission('settings.manage') or app.permission_scope('payroll.read') = 'all'
                                   or (user_id = auth.uid() and app.has_permission('payroll.read'))));
create policy payroll_runs_read on public.payroll_runs for select to authenticated
  using (app.is_active_user() and app.has_permission('payroll.read'));
-- Agents (payroll.read own) see only their own line, and only once the month is finalized.
create policy payroll_lines_read on public.payroll_lines for select to authenticated
  using (app.is_active_user() and (app.permission_scope('payroll.read') = 'all'
         or (user_id = auth.uid() and app.has_permission('payroll.read')
             and exists (select 1 from public.payroll_runs r where r.id = run_id and r.status = 'finalized'))));
create policy payroll_adjustments_read on public.payroll_adjustments for select to authenticated
  using (app.is_active_user() and (app.permission_scope('payroll.read') = 'all'
         or (user_id = auth.uid() and app.has_permission('payroll.read')
             and exists (select 1 from public.payroll_runs r where r.id = run_id and r.status = 'finalized'))));
create policy monthly_rankings_read on public.monthly_rankings for select to authenticated
  using (app.is_active_user() and (app.permission_scope('payroll.read') = 'all' or app.has_permission('performance.read')));

select app.enable_change_log('public.pay_rules');
select app.enable_change_log('public.payroll_groups');
select app.enable_change_log('public.payroll_profiles');
select app.enable_change_log('public.payroll_runs');
select app.enable_change_log('public.payroll_lines');
select app.enable_change_log('public.payroll_adjustments');
select app.enable_change_log('public.monthly_rankings', 'agent_id');

revoke execute on function app.profile_for(uuid, date), app.rule_for(text, date), app.pay_incentive(text, int, numeric, int),
  app.working_days(date, date), app.salary_for_month(numeric, date, date, date), app.person_band_limits(uuid, date),
  app.person_band(uuid, date, int), app.payroll_run_guard(), app.payroll_line_guard(), app.sale_paid(uuid), app.finalized_sale_guard(),
  app.finalized_item_guard(), app.on_case_confirmed(), app.payroll_build(uuid), app.require_payroll(text), app.normalize_zaad(text) from public;

revoke execute on function public.payroll_calculate(date), public.payroll_set_review(date, boolean), public.payroll_finalize(date),
  public.save_pay_rule(jsonb), public.save_payroll_group(uuid, text, int, boolean), public.save_payroll_profile(jsonb),
  public.payroll_people(date), public.dashboard_person_bands(date) from public, anon, authenticated, service_role;
grant execute on function public.payroll_calculate(date), public.payroll_set_review(date, boolean), public.payroll_finalize(date),
  public.save_pay_rule(jsonb), public.save_payroll_group(uuid, text, int, boolean), public.save_payroll_profile(jsonb),
  public.payroll_people(date), public.dashboard_person_bands(date) to authenticated;


-- ---------------------------------------------------------------------------
-- Bands per person (D-46): Targets & KPIs and the Agent performance report use the person's pay-rule band values
-- ---------------------------------------------------------------------------
create or replace function public.agent_month_bands(p_month date)
returns table (
  agent_id uuid, full_name text, team_name text, is_active boolean, units int, revenue numeric, new_units int,
  retention_units int, on_hold_units int, band text, units_target numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
begin
  if not (app.has_permission('targets.read') or app.has_permission('targets.manage')) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    with f as (
      select e.agent_id, count(*)::int as n, sum(e.amount) as rev,
             (count(*) filter (where e.customer_type = 'new'))::int as nu,
             (count(*) filter (where e.customer_type = 'retention'))::int as ru,
             (count(*) filter (where e.on_hold))::int as hu
      from app.eligible_sales(v_month) e
      group by e.agent_id
    ),
    people as (
      select u.id, u.full_name, u.is_active from public.user_profiles u
      where (u.is_active and exists (select 1 from public.user_roles r where r.user_id = u.id and r.role_key in ('agent', 'team_leader')))
         or u.id in (select f.agent_id from f)
    )
    select p.id, p.full_name,
           coalesce((select t.name from public.teams t where t.team_leader_id = p.id and t.is_active order by t.name limit 1),
                    (select t.name from public.team_members m join public.teams t on t.id = m.team_id where m.user_id = p.id limit 1)),
           p.is_active, coalesce(f.n, 0), coalesce(f.rev, 0)::numeric, coalesce(f.nu, 0), coalesce(f.ru, 0), coalesce(f.hu, 0),
           app.person_band(p.id, v_month, coalesce(f.n, 0)),
           (select t.target_value from public.targets t
             where t.agent_id = p.id and t.kpi = 'units' and t.period_start = v_month
               and t.period_end = (v_month + interval '1 month' - interval '1 day')::date)
    from people p
    left join f on f.agent_id = p.id
    where (app.permission_scope('targets.read') = 'all' or app.has_permission('targets.manage') or app.in_scope('targets.read', p.id))
    order by coalesce(f.n, 0) desc, p.full_name;
end;
$$;

create or replace function public.report_agents(p jsonb)
returns table (
  agent_id uuid, full_name text, team text, is_active boolean, units int, revenue numeric, new_units int, retention_units int,
  ftta int, ftth int, fttb int, lte int, units_target numeric, band text, rank int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
begin
  perform app.require_report('agents');
  select * into r from app.report_period(p);
  return query
    with f as (
      select x.agent_id as a, count(*)::int as n, coalesce(sum(x.amount), 0)::numeric as rev,
             (count(*) filter (where x.customer_type = 'new'))::int as nu,
             (count(*) filter (where x.customer_type = 'retention'))::int as ru,
             (count(*) filter (where pr.code = 'FTTA'))::int as c1, (count(*) filter (where pr.code = 'FTTH'))::int as c2,
             (count(*) filter (where pr.code = 'FTTB'))::int as c3, (count(*) filter (where pr.code = 'LTE'))::int as c4
      from app.report_sales_facts(p) x join public.products pr on pr.id = x.product_id
      group by x.agent_id
    ),
    people as (
      select u.id, u.full_name, u.is_active from public.user_profiles u
      where u.id in (select ru.user_id from app.report_users() ru)
        and ((u.is_active and exists (select 1 from public.user_roles q where q.user_id = u.id and q.role_key in ('agent', 'team_leader')))
             or u.id in (select f.a from f))
        and (app.dashboard_filter(p, 'agent_id') is null or u.id = app.dashboard_filter(p, 'agent_id'))
        and (app.dashboard_filter(p, 'city_id') is null or u.city_id = app.dashboard_filter(p, 'city_id') or u.id in (select f.a from f))
    )
    select pe.id, pe.full_name,
           coalesce((select t.name from public.teams t where t.team_leader_id = pe.id and t.is_active order by t.name limit 1),
                    (select t.name from public.team_members m join public.teams t on t.id = m.team_id where m.user_id = pe.id limit 1)),
           pe.is_active, coalesce(f.n, 0), coalesce(f.rev, 0)::numeric, coalesce(f.nu, 0), coalesce(f.ru, 0),
           coalesce(f.c1, 0), coalesce(f.c2, 0), coalesce(f.c3, 0), coalesce(f.c4, 0),
           -- Units target: one-month units targets of the months in the period (month-based periods only).
           case when r.basis = 'month' then (
             select sum(t.target_value) from public.targets t
             where t.agent_id = pe.id and t.kpi = 'units' and t.period_start between r.from_month and r.to_month
               and t.period_end = (t.period_start + interval '1 month' - interval '1 day')::date) end,
           -- Band only for a single month (FR-CONF-07 is monthly).
           case when r.basis = 'month' and r.from_month = r.to_month then app.person_band(pe.id, r.from_month, coalesce(f.n, 0)) end,
           (rank() over (order by coalesce(f.n, 0) desc, coalesce(f.rev, 0) desc))::int
    from people pe
    left join f on f.a = pe.id
    order by 15, pe.full_name;
end;
$$;

-- ---------------------------------------------------------------------------
-- Payroll downloads are logged with the other exports (FR-REP-04): the sheet (Excel / PDF) for payroll.read 'all';
-- a payslip for those, or for the person themself once their month is finalized.
-- ---------------------------------------------------------------------------
alter table public.export_log drop constraint export_log_report_check;
alter table public.export_log add constraint export_log_report_check check (report in (
  'sales', 'classification', 'agents', 'audit', 'refunds', 'stock', 'follow_up', 'free_month', 'export_log', 'payroll', 'payslip'));

create or replace function public.log_payroll_export(p_month date, p_format text, p_user uuid, p_rows int)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_active_user() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if p_format not in ('xlsx', 'pdf') or p_rows is null or p_rows < 0 then raise exception 'EXPORT_INVALID'; end if;
  if p_user is null then
    if app.permission_scope('payroll.read') is distinct from 'all' then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  elsif not (app.permission_scope('payroll.read') = 'all'
             or (p_user = auth.uid() and app.has_permission('payroll.read') and app.month_finalized(p_month))) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  insert into public.export_log (user_id, report, format, filters, row_count)
  values (auth.uid(), case when p_user is null then 'payroll' else 'payslip' end, p_format,
          jsonb_strip_nulls(jsonb_build_object('month', date_trunc('month', p_month)::date, 'user_id', p_user)), p_rows);
end;
$$;
revoke execute on function public.log_payroll_export(date, text, uuid, int) from public, anon, authenticated, service_role;
grant execute on function public.log_payroll_export(date, text, uuid, int) to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261208090000', 'payroll');

-- ================================ 20261209090000_payroll_auto_update ================================
-- Phase 16 follow-up (D-47): open payroll months update themselves.
--
-- When a sale stops counting (refund reversal, rejection, Confirmed issue), starts counting (approval), goes on or off
-- hold (audit case), or a correction from a finalized month is queued, every payroll run that is not finalized is
-- rebuilt at once — nobody has to press Calculate. A run that was under review and changes goes back to draft, so what
-- is finalized is always what was reviewed. Finalized months never change (their corrections go to the next open run).
-- The rebuild is skipped when the result would be identical, so the change history only records real changes.

-- Everything a run shows: every line and adjustment (without ids and timestamps), flags such as on hold included.
create or replace function app.payroll_state(p_run uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select md5(coalesce((select string_agg((to_jsonb(l) - 'id' - 'created_at')::text, '|' order by l.user_id)
                       from public.payroll_lines l where l.run_id = p_run), '')
             || coalesce((select string_agg((to_jsonb(x) - 'id' - 'created_at')::text, '|' order by x.pending_id)
                          from public.payroll_adjustments x where x.run_id = p_run), ''))
$$;

-- Rebuild every open run whose result changed. Never blocks the sale / audit action that triggered it: if a rebuild
-- fails, the run is left as it was and payroll_finalize still refuses it until it is recalculated (PAYROLL_CHANGED).
create or replace function app.payroll_refresh_open()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_new text;
begin
  for r in select id, month, status from public.payroll_runs where status <> 'finalized' order by month loop
    perform pg_advisory_xact_lock(hashtext('payroll:' || r.month::text));
    v_new := null;
    -- Dry run: build, keep the fingerprint, roll the build back.
    begin
      perform app.payroll_build(r.id);
      v_new := app.payroll_state(r.id);
      raise exception 'PAYROLL_PROBE';
    exception when others then
      null;
    end;
    continue when v_new is null or v_new = app.payroll_state(r.id);
    begin
      perform app.payroll_build(r.id);
      update public.payroll_runs
         set status = 'draft', calculated_at = now(), reviewed_at = null, reviewed_by = null
       where id = r.id;
      if app.is_active_user() then
        perform app.log_activity('payroll.auto_update', 'payroll_runs', r.id,
          jsonb_build_object('month', r.month, 'was', r.status));
      end if;
    exception when others then
      null;
    end;
  end loop;
end;
$$;

create or replace function app.payroll_refresh_trigger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.payroll_refresh_open();
  return null;
end;
$$;

revoke all on function app.payroll_state(uuid), app.payroll_refresh_open(), app.payroll_refresh_trigger() from public;

-- Sales: approval, rejection, reversal (refund) or a change of approval time.
create trigger sales_payroll_refresh_upd after update on public.sales for each row
  when (old.status is distinct from new.status or old.approved_at is distinct from new.approved_at)
  execute function app.payroll_refresh_trigger();
create trigger sales_payroll_refresh_ins after insert on public.sales for each row
  when (new.status = 'approved')
  execute function app.payroll_refresh_trigger();

-- Audit cases: a case opening, closing or confirming an issue puts sales on hold, releases them or removes them.
create trigger audit_cases_payroll_refresh after insert or update of status, outcome on public.audit_cases
  for each statement execute function app.payroll_refresh_trigger();
create trigger audit_case_links_payroll_refresh after insert or delete on public.audit_case_links
  for each statement execute function app.payroll_refresh_trigger();

-- Corrections from finalized months (refunds and Confirmed issues on paid sales) go into the next open run.
create trigger payroll_pending_payroll_refresh after insert on public.payroll_pending_adjustments
  for each statement execute function app.payroll_refresh_trigger();

insert into supabase_migrations.schema_migrations (version, name) values ('20261209090000', 'payroll_auto_update');

-- ================================ 20261210090000_leave ================================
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

insert into supabase_migrations.schema_migrations (version, name) values ('20261210090000', 'leave');

-- ================================ 20261211090000_sick_leave ================================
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

insert into supabase_migrations.schema_migrations (version, name) values ('20261211090000', 'sick_leave');

-- ================================ 20261212090000_leave_options ================================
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

insert into supabase_migrations.schema_migrations (version, name) values ('20261212090000', 'leave_options');

-- ================================ 20261213090000_leave_report_balance ================================
-- Phase 17 follow-up (D-50, owner 7 Dec 2026): the Leave report shows each person's days left.
--
-- report_leave gains two columns, worked out today for the year of each request's first day — the same numbers as
-- the Leave screens: annual_left = annual leave days set for the year − approved annual days (null when no days are
-- set for that year); sick_left = sick-leave limit − approved − waiting sick days (never below 0).

drop function public.report_leave(jsonb);
create function public.report_leave(p jsonb)
returns table (
  request_id uuid, full_name text, department text, leave_type text, start_date date, end_date date, working_days int, status text,
  reason text, requested_at timestamptz, decider text, decided_at timestamptz, decision_note text, override_reason text,
  over_entitlement boolean, has_document boolean, cancelled_at timestamptz, cancel_reason text, has_proof boolean,
  annual_left int, sick_left int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
  v_limit int := app.setting_int('sick_leave_days_per_year', 15);
begin
  perform app.require_report('leave');
  select * into r from app.report_period(p);
  return query
    select x.id, u.full_name, x.department, x.leave_type, x.start_date, x.end_date, x.working_days, x.status, x.reason, x.requested_at,
           d.full_name, x.decided_at, x.decision_note, x.override_reason, x.over_entitlement, x.attachment_id is not null, x.cancelled_at,
           x.cancel_reason, x.proof_attachment_id is not null,
           (e.annual_days - a.used)::int, greatest(v_limit - s.used - s.pending, 0)::int
    from public.leave_requests x
    join public.user_profiles u on u.id = x.user_id
    left join public.user_profiles d on d.id = x.decided_by
    left join public.leave_entitlements e on e.user_id = x.user_id and e.year = extract(year from x.start_date)::int
    cross join lateral app.leave_annual_taken(x.user_id, extract(year from x.start_date)::int) a
    cross join lateral app.leave_sick_taken(x.user_id, extract(year from x.start_date)::int) s
    where x.start_date <= r.to_date and x.end_date >= r.from_date
      and (nullif(p ->> 'status', '') is null or x.status = p ->> 'status')
    order by x.start_date, u.full_name;
end;
$$;

revoke execute on function public.report_leave(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.report_leave(jsonb) to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261213090000', 'leave_report_balance');

-- ================================ 20261214090000_kobo ================================
-- Phase 18a — KoboToolbox connection and sync (BRD §6.15 FR-KOB-01…05; SDD §17.2; D-51, T-35).
--
-- Five independent survey projects (owner, 8 Dec 2026): Hargeisa, Hargeisa SME, Burco, Borama, Berbera. Each has its
-- own Kobo project (asset UID), its own sync and checkpoint, its own submissions and its own errors; a failure in one
-- never stops the others. One-way only: Kobo → system. Survey data never touches customers, sales or payroll.
--
-- The sync runs on the server (src/server/kobo/sync.ts) with the secret key, every 5 minutes while the app runs and on
-- "Sync now". It writes ONLY through the survey_sync_* functions below, which only service_role may call. People read
-- through RLS (surveys.read / surveys.history / surveys.submissions — Super Admin only at release, D-51).
--
-- How a run works: the server lists every submission's id, instanceID and validation status (a light list), the
-- database compares it with what it holds and returns the ids that are new or edited (Kobo gives an edited submission
-- a new meta/instanceID); the server fetches those in full and stores them. Ids that are no longer in a complete list
-- are marked "deleted in Kobo" (kept, left out of counts); if one comes back it is restored. Nothing is lost when a run
-- fails: whatever was stored stays, and the next run compares again.
--
-- Quiet checks (T-35): the run lock and the last-check status live in the private table app.survey_sync_state (one row
-- per project, overwritten), so a check every 5 minutes that finds nothing new does not write ~1,400 history rows a day.
-- A run row in public.survey_sync_runs (change-logged) is written when a run changed something, failed for the first
-- time, recovered, was stopped, or was started by a person.

-- ---------------------------------------------------------------------------
-- Permissions (D-51: Super Admin only at release; Super Admin can grant them to other roles later)
-- ---------------------------------------------------------------------------
insert into public.permissions (key, module, description, sort_order) values
  ('surveys.read',        'surveys', 'View survey projects, sync status and form fields', 163),
  ('surveys.history',     'surveys', 'View survey sync history and errors', 164),
  ('surveys.sync',        'surveys', 'Start a survey sync (Sync now, reload history)', 165),
  ('surveys.submissions', 'surveys', 'View survey submissions (respondent details)', 166),
  ('surveys.export',      'surveys', 'Export survey data', 167),
  ('surveys.mappings',    'surveys', 'Manage survey field mappings', 168),
  ('surveys.quality',     'surveys', 'Manage survey data-quality issues (mark test entries)', 169)
on conflict (key) do nothing;

insert into public.role_permissions (role_key, permission_key, scope)
select 'super_admin', p.key, 'all' from public.permissions p where p.key like 'surveys.%'
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.survey_projects (
  key         text primary key check (key ~ '^[a-z][a-z_]*$'),
  name        text not null,
  asset_uid   text not null unique check (asset_uid ~ '^a[A-Za-z0-9]{10,40}$'),
  city_id     uuid references public.cities (id),
  enabled     boolean not null default true,
  sort_order  int not null default 0,
  kobo_name   text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
comment on table public.survey_projects is 'KoboToolbox survey projects (one per Kobo asset). Sync status: public.survey_overview().';

-- The five projects the owner confirmed on 8 Dec 2026 (Kobo asset UIDs are identifiers, not secrets).
insert into public.survey_projects (key, name, asset_uid, city_id, sort_order) values
  ('hargeisa',     'Hargeisa Survey',     'a6dNL6iU7JyBQxRTHqugHz', (select id from public.cities where name = 'Hargeisa'), 1),
  ('hargeisa_sme', 'Hargeisa SME Survey', 'anYt6mLNwagRRRjmAPv3oR', (select id from public.cities where name = 'Hargeisa'), 2),
  ('burco',        'Burco Survey',        'aFncYDsdEzanZcUC3x2RU5', (select id from public.cities where name = 'Burco'), 3),
  ('borama',       'Borama Survey',       'aT6CT4vs3aKvYW2FxyfY6P', (select id from public.cities where name = 'Borama'), 4),
  ('berbera',      'Berbera Survey',      'amoEcjapncRnusM2H6uh7o', (select id from public.cities where name = 'Berbera'), 5)
on conflict (key) do nothing;

-- Every form version seen (the deployed one and any version a submission was made with), kept forever, so a later
-- change to a questionnaire never changes how older submissions are read.
create table public.survey_form_versions (
  id           uuid primary key default gen_random_uuid(),
  project_key  text not null references public.survey_projects (key),
  version_uid  text not null check (version_uid ~ '^[A-Za-z0-9_-]{4,64}$'),
  content      jsonb not null check (jsonb_typeof(content) = 'object'),
  deployed_at  timestamptz,
  fetched_at   timestamptz not null default now(),
  unique (project_key, version_uid)
);

create table public.survey_sync_runs (
  id            uuid primary key,
  project_key   text not null references public.survey_projects (key),
  trigger       text not null check (trigger in ('auto', 'manual', 'backfill')),
  requested_by  uuid references public.user_profiles (id),
  started_at    timestamptz not null,
  finished_at   timestamptz not null default now(),
  status        text not null check (status in ('ok', 'failed', 'stopped')),
  listed        int not null default 0,
  fetched       int not null default 0,
  inserted      int not null default 0,
  updated       int not null default 0,
  deleted       int not null default 0,
  restored      int not null default 0,
  record_errors int not null default 0,
  error_code    text,
  http_status   int,
  failed_tries  int not null default 0
);
create index survey_sync_runs_project_idx on public.survey_sync_runs (project_key, finished_at desc);

create table public.survey_submissions (
  id               uuid primary key default gen_random_uuid(),
  project_key      text not null references public.survey_projects (key),
  kobo_id          bigint not null check (kobo_id > 0),
  submission_uuid  text,
  root_uuid        text,
  instance_id      text,
  validation       text,
  form_version     text,
  submitted_at     timestamptz,
  data             jsonb not null check (jsonb_typeof(data) = 'object'),
  edits            int not null default 0,
  deleted_in_kobo  boolean not null default false,
  deleted_seen_at  timestamptz,
  is_test          boolean not null default false,
  test_marked_by   uuid references public.user_profiles (id),
  test_marked_at   timestamptz,
  first_run_id     uuid not null,
  last_run_id      uuid not null,
  first_synced_at  timestamptz not null default now(),
  last_changed_at  timestamptz not null default now(),
  unique (project_key, kobo_id)
);
comment on table public.survey_submissions is
  'Kobo submissions as received (data = the original JSON). Edits replace data; the change log keeps every earlier version.';
create index survey_submissions_time_idx on public.survey_submissions (project_key, submitted_at desc);

create table public.survey_sync_errors (
  id           uuid primary key default gen_random_uuid(),
  project_key  text not null references public.survey_projects (key),
  run_id       uuid not null,
  kobo_id      bigint,
  error_code   text not null,
  created_at   timestamptz not null default now()
);
create unique index survey_sync_errors_once on public.survey_sync_errors (project_key, coalesce(kobo_id, 0), error_code);

-- Private: run lock and last-check status (T-35). Not exposed; read through public.survey_overview().
create table app.survey_sync_state (
  project_key      text primary key references public.survey_projects (key),
  run_id           uuid,
  run_trigger      text,
  run_by           uuid,
  run_started_at   timestamptz,
  run_listed       int not null default 0,
  run_fetched      int not null default 0,
  run_inserted     int not null default 0,
  run_updated      int not null default 0,
  run_deleted      int not null default 0,
  run_restored     int not null default 0,
  run_errors       int not null default 0,
  last_attempt_at  timestamptz,
  last_success_at  timestamptz,
  last_status      text not null default 'never' check (last_status in ('never', 'ok', 'failed')),
  last_error       text,
  last_http        int,
  failing_since    timestamptz,
  failed_tries     int not null default 0
);
revoke all on app.survey_sync_state from public, anon, authenticated;
insert into app.survey_sync_state (project_key) select key from public.survey_projects on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Sync functions (service_role only)
-- ---------------------------------------------------------------------------

-- Does this user hold the permission (any scope) and is the account active? For "Sync now" runs started by a person.
create or replace function app.user_may(p_user uuid, p_permission text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.user_profiles u
    join public.user_roles ur on ur.user_id = u.id
    join public.role_permissions rp on rp.role_key = ur.role_key and rp.permission_key = p_permission
    where u.id = p_user and u.is_active and not u.must_change_password
  )
$$;

-- Close a run that never finished (server stopped, crash): recorded as "stopped" so the history shows it.
create or replace function app.survey_sync_close_stale(p_project text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s app.survey_sync_state;
begin
  select * into s from app.survey_sync_state where project_key = p_project for update;
  if s.run_id is null or s.run_started_at > now() - interval '15 minutes' then return; end if;
  insert into public.survey_sync_runs (id, project_key, trigger, requested_by, started_at, status, listed, fetched, inserted, updated,
                                       deleted, restored, record_errors, error_code)
  values (s.run_id, p_project, s.run_trigger, s.run_by, s.run_started_at, 'stopped', s.run_listed, s.run_fetched, s.run_inserted,
          s.run_updated, s.run_deleted, s.run_restored, s.run_errors, 'STOPPED')
  on conflict (id) do nothing;
  update app.survey_sync_state set run_id = null, run_trigger = null, run_by = null, run_started_at = null where project_key = p_project;
end;
$$;

-- Start a run. Refuses when the same project is already syncing (no overlapping jobs) or is switched off.
create or replace function public.survey_sync_begin(p_project text, p_trigger text, p_user uuid default null)
returns table (run_id uuid, asset_uid text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  p public.survey_projects;
  v_run uuid := gen_random_uuid();
begin
  if p_trigger not in ('auto', 'manual', 'backfill') then raise exception 'SYNC_INVALID'; end if;
  select * into p from public.survey_projects where key = p_project;
  if p.key is null then raise exception 'SYNC_UNKNOWN_PROJECT'; end if;
  if p_trigger <> 'auto' and (p_user is null or not app.user_may(p_user, 'surveys.sync')) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if not p.enabled then raise exception 'SYNC_DISABLED'; end if;
  insert into app.survey_sync_state (project_key) values (p_project) on conflict do nothing;
  perform app.survey_sync_close_stale(p_project);
  update app.survey_sync_state
     set run_id = v_run, run_trigger = p_trigger, run_by = case when p_trigger = 'auto' then null else p_user end,
         run_started_at = now(), run_listed = 0, run_fetched = 0, run_inserted = 0, run_updated = 0, run_deleted = 0,
         run_restored = 0, run_errors = 0, last_attempt_at = now()
   where project_key = p_project and run_id is null;
  if not found then raise exception 'SYNC_RUNNING'; end if;
  return query select v_run, p.asset_uid;
end;
$$;

create or replace function app.survey_run_project(p_run uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select project_key from app.survey_sync_state where run_id = p_run
$$;

-- Keep a form version (once). Also records the project's name in Kobo.
create or replace function public.survey_sync_form(p_run uuid, p_version text, p_content jsonb, p_deployed_at timestamptz default null,
                                                   p_kobo_name text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_project text := app.survey_run_project(p_run);
begin
  if v_project is null then raise exception 'SYNC_NO_RUN'; end if;
  if p_kobo_name is not null then
    update public.survey_projects set kobo_name = left(p_kobo_name, 200), updated_at = now()
     where key = v_project and kobo_name is distinct from left(p_kobo_name, 200);
  end if;
  if p_version is null or p_content is null or jsonb_typeof(p_content) <> 'object' then return false; end if;
  insert into public.survey_form_versions (project_key, version_uid, content, deployed_at)
  values (v_project, p_version, p_content, p_deployed_at)
  on conflict (project_key, version_uid) do nothing;
  return found;
end;
$$;

-- Form versions already kept for the run's project (the server fetches only the missing ones).
create or replace function public.survey_sync_versions(p_run uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(v.version_uid), '{}') from public.survey_form_versions v where v.project_key = app.survey_run_project(p_run)
$$;

-- Compare Kobo's light list ([{id, iid, vs}]) with what is stored; return the ids to fetch in full.
-- Only a complete list may mark submissions deleted; a backfill run asks for every id again.
create or replace function public.survey_sync_compare(p_run uuid, p_list jsonb, p_complete boolean)
returns bigint[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_project text := app.survey_run_project(p_run);
  v_trigger text;
  v_deleted int := 0;
  v_restored int := 0;
  v_ids bigint[];
begin
  if v_project is null then raise exception 'SYNC_NO_RUN'; end if;
  if jsonb_typeof(p_list) <> 'array' then raise exception 'SYNC_INVALID'; end if;
  select run_trigger into v_trigger from app.survey_sync_state where project_key = v_project;

  create temp table if not exists survey_light (kobo_id bigint primary key, iid text, vs text) on commit drop;
  truncate pg_temp.survey_light;
  insert into pg_temp.survey_light
  select distinct on ((e ->> 'id')::bigint) (e ->> 'id')::bigint, e ->> 'iid', e ->> 'vs'
  from jsonb_array_elements(p_list) e
  where jsonb_typeof(e) = 'object' and (e ->> 'id') ~ '^[0-9]{1,18}$' and (e ->> 'id')::bigint > 0;

  if p_complete then
    update public.survey_submissions s set deleted_in_kobo = true, deleted_seen_at = now(), last_run_id = p_run, last_changed_at = now()
     where s.project_key = v_project and not s.deleted_in_kobo and not exists (select 1 from pg_temp.survey_light l where l.kobo_id = s.kobo_id);
    get diagnostics v_deleted = row_count;
  end if;
  update public.survey_submissions s set deleted_in_kobo = false, deleted_seen_at = null, last_run_id = p_run, last_changed_at = now()
   where s.project_key = v_project and s.deleted_in_kobo and exists (select 1 from pg_temp.survey_light l where l.kobo_id = s.kobo_id);
  get diagnostics v_restored = row_count;

  select coalesce(array_agg(l.kobo_id order by l.kobo_id), '{}') into v_ids
  from pg_temp.survey_light l
  left join public.survey_submissions s on s.project_key = v_project and s.kobo_id = l.kobo_id
  where v_trigger = 'backfill' or s.id is null or s.instance_id is distinct from l.iid or s.validation is distinct from l.vs;

  update app.survey_sync_state
     set run_listed = (select count(*) from pg_temp.survey_light), run_deleted = run_deleted + v_deleted, run_restored = run_restored + v_restored
   where project_key = v_project;
  return v_ids;
end;
$$;

-- Store fetched submissions (Kobo JSON objects). New → insert; changed → update (the change log keeps the earlier
-- version); unchanged → nothing. A record without a usable _id is noted once in survey_sync_errors.
create or replace function public.survey_sync_store(p_run uuid, p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_project text := app.survey_run_project(p_run);
  e jsonb;
  v_id bigint;
  v_time timestamptz;
  v_old public.survey_submissions;
  v_vs text;
  v_ins int := 0;
  v_upd int := 0;
  v_err int := 0;
begin
  if v_project is null then raise exception 'SYNC_NO_RUN'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'SYNC_INVALID'; end if;
  for e in select x from jsonb_array_elements(p_rows) x loop
    if jsonb_typeof(e) <> 'object' or coalesce(e ->> '_id', '') !~ '^[0-9]{1,18}$' or (e ->> '_id')::bigint <= 0 then
      insert into public.survey_sync_errors (project_key, run_id, kobo_id, error_code)
      values (v_project, p_run, null, 'RECORD_NO_ID') on conflict do nothing;
      v_err := v_err + 1;
      continue;
    end if;
    v_id := (e ->> '_id')::bigint;
    begin
      v_time := case when coalesce(e ->> '_submission_time', '') ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}'
                     then ((e ->> '_submission_time') || case when (e ->> '_submission_time') ~ '(Z|[+-]\d{2}:?\d{2})$' then '' else 'Z' end)::timestamptz
                end;
    exception when others then
      v_time := null;
    end;
    if v_time is null then
      insert into public.survey_sync_errors (project_key, run_id, kobo_id, error_code)
      values (v_project, p_run, v_id, 'RECORD_NO_TIME') on conflict do nothing;
      v_err := v_err + 1;
    end if;
    v_vs := nullif(e -> '_validation_status' ->> 'uid', '');
    select * into v_old from public.survey_submissions where project_key = v_project and kobo_id = v_id for update;
    if v_old.id is null then
      insert into public.survey_submissions (project_key, kobo_id, submission_uuid, root_uuid, instance_id, validation, form_version,
                                             submitted_at, data, first_run_id, last_run_id)
      values (v_project, v_id, left(e ->> '_uuid', 100), left(e ->> 'meta/rootUuid', 100), left(e ->> 'meta/instanceID', 100), v_vs,
              left(e ->> '__version__', 64), v_time, e, p_run, p_run);
      v_ins := v_ins + 1;
    elsif v_old.data is distinct from e then
      update public.survey_submissions
         set submission_uuid = left(e ->> '_uuid', 100), root_uuid = left(e ->> 'meta/rootUuid', 100),
             instance_id = left(e ->> 'meta/instanceID', 100), validation = v_vs, form_version = left(e ->> '__version__', 64),
             submitted_at = v_time, data = e,
             edits = edits + case when v_old.instance_id is distinct from left(e ->> 'meta/instanceID', 100) then 1 else 0 end,
             last_run_id = p_run, last_changed_at = now()
       where id = v_old.id;
      v_upd := v_upd + 1;
    elsif v_old.validation is distinct from v_vs or v_old.instance_id is distinct from left(e ->> 'meta/instanceID', 100) then
      update public.survey_submissions set validation = v_vs, instance_id = left(e ->> 'meta/instanceID', 100) where id = v_old.id;
    end if;
  end loop;
  update app.survey_sync_state
     set run_fetched = run_fetched + jsonb_array_length(p_rows), run_inserted = run_inserted + v_ins,
         run_updated = run_updated + v_upd, run_errors = run_errors + v_err
   where project_key = v_project;
  return jsonb_build_object('inserted', v_ins, 'updated', v_upd, 'errors', v_err);
end;
$$;

-- Finish a run. A history row is written when the run changed something, was started by a person, failed for the
-- first time (later failures in a row only count up), or is the first success after failures.
create or replace function public.survey_sync_finish(p_run uuid, p_ok boolean, p_error_code text default null, p_http int default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s app.survey_sync_state;
  v_project text := app.survey_run_project(p_run);
  v_changed boolean;
  v_record boolean;
begin
  if v_project is null then return; end if;
  select * into s from app.survey_sync_state where project_key = v_project for update;
  v_changed := s.run_inserted + s.run_updated + s.run_deleted + s.run_restored + s.run_errors > 0;
  v_record := v_changed or s.run_trigger <> 'auto' or (p_ok and s.failed_tries > 0) or (not p_ok and s.failed_tries = 0);
  if v_record then
    insert into public.survey_sync_runs (id, project_key, trigger, requested_by, started_at, status, listed, fetched, inserted, updated,
                                         deleted, restored, record_errors, error_code, http_status, failed_tries)
    values (p_run, v_project, s.run_trigger, s.run_by, s.run_started_at, case when p_ok then 'ok' else 'failed' end, s.run_listed,
            s.run_fetched, s.run_inserted, s.run_updated, s.run_deleted, s.run_restored, s.run_errors,
            case when p_ok then null else left(coalesce(p_error_code, 'UNKNOWN'), 40) end, case when p_ok then null else p_http end,
            case when p_ok then s.failed_tries else s.failed_tries + 1 end);
  end if;
  update app.survey_sync_state
     set run_id = null, run_trigger = null, run_by = null, run_started_at = null,
         last_status = case when p_ok then 'ok' else 'failed' end,
         last_success_at = case when p_ok then now() else last_success_at end,
         last_error = case when p_ok then null else left(coalesce(p_error_code, 'UNKNOWN'), 40) end,
         last_http = case when p_ok then null else p_http end,
         failing_since = case when p_ok then null else coalesce(failing_since, now()) end,
         failed_tries = case when p_ok then 0 else failed_tries + 1 end
   where project_key = v_project;
end;
$$;

-- Projects due for an automatic check: switched on, not syncing, last try at least p_minutes ago. After failures the
-- wait doubles (5, 10, 20, 40, then every 60 minutes) so a broken connection does not hammer Kobo.
create or replace function public.survey_sync_due(p_minutes int default 5)
returns table (project_key text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.key
  from public.survey_projects p
  left join app.survey_sync_state s on s.project_key = p.key
  where p.enabled
    and (s.run_id is null or s.run_started_at < now() - interval '15 minutes')
    and (s.last_attempt_at is null
         or s.last_attempt_at <= now() - make_interval(mins => least(60, greatest(1, p_minutes) * power(2, least(coalesce(s.failed_tries, 0), 4))::int)))
  order by p.sort_order
$$;

-- ---------------------------------------------------------------------------
-- Reading and settings (signed-in users)
-- ---------------------------------------------------------------------------

-- One row per project for the Integration page: status, counts and the current problem, if any.
create or replace function public.survey_overview()
returns table (
  key text, name text, asset_uid text, city text, enabled boolean, kobo_name text, sort_order int,
  syncing boolean, sync_started_at timestamptz, last_attempt_at timestamptz, last_success_at timestamptz, last_status text,
  last_error text, last_http int, failing_since timestamptz, failed_tries int,
  submissions bigint, deleted bigint, tests bigint, latest_submission_at timestamptz, form_versions bigint, record_errors bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.has_permission('surveys.read') then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return query
    select p.key, p.name, p.asset_uid, c.name, p.enabled, p.kobo_name, p.sort_order,
           (s.run_id is not null and s.run_started_at >= now() - interval '15 minutes'), s.run_started_at, s.last_attempt_at,
           s.last_success_at, coalesce(s.last_status, 'never'), s.last_error, s.last_http, s.failing_since, coalesce(s.failed_tries, 0),
           (select count(*) from public.survey_submissions x where x.project_key = p.key and not x.deleted_in_kobo and not x.is_test),
           (select count(*) from public.survey_submissions x where x.project_key = p.key and x.deleted_in_kobo),
           (select count(*) from public.survey_submissions x where x.project_key = p.key and x.is_test and not x.deleted_in_kobo),
           (select max(x.submitted_at) from public.survey_submissions x where x.project_key = p.key and not x.deleted_in_kobo),
           (select count(*) from public.survey_form_versions v where v.project_key = p.key),
           (select count(*) from public.survey_sync_errors e where e.project_key = p.key)
    from public.survey_projects p
    left join public.cities c on c.id = p.city_id
    left join app.survey_sync_state s on s.project_key = p.key
    order by p.sort_order;
end;
$$;

-- May the caller start "Sync now"? (Checked in the browser request before the server starts the run.)
create or replace function public.survey_may_sync()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.has_permission('surveys.sync')
$$;

-- Switch a project's sync on or off (integrations.manage, Super Admin). Its data stays.
create or replace function public.survey_set_enabled(p_project text, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (app.permission_scope('integrations.manage') is not distinct from 'all') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  update public.survey_projects set enabled = p_enabled, updated_at = now() where key = p_project and enabled is distinct from p_enabled;
  if found then
    perform app.log_activity('survey.sync_' || case when p_enabled then 'enabled' else 'disabled' end, 'survey_projects', null,
                             jsonb_build_object('project', p_project));
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Security: RLS, grants, change log
-- ---------------------------------------------------------------------------
alter table public.survey_projects enable row level security;
alter table public.survey_form_versions enable row level security;
alter table public.survey_sync_runs enable row level security;
alter table public.survey_submissions enable row level security;
alter table public.survey_sync_errors enable row level security;

revoke all on public.survey_projects, public.survey_form_versions, public.survey_sync_runs, public.survey_submissions,
              public.survey_sync_errors from anon, authenticated, service_role;
grant select on public.survey_projects, public.survey_form_versions, public.survey_sync_runs, public.survey_submissions,
               public.survey_sync_errors to authenticated;

create policy survey_projects_read on public.survey_projects for select to authenticated using (app.has_permission('surveys.read'));
create policy survey_form_versions_read on public.survey_form_versions for select to authenticated using (app.has_permission('surveys.read'));
create policy survey_sync_runs_read on public.survey_sync_runs for select to authenticated using (app.has_permission('surveys.history'));
create policy survey_sync_errors_read on public.survey_sync_errors for select to authenticated using (app.has_permission('surveys.history'));
create policy survey_submissions_read on public.survey_submissions for select to authenticated using (app.has_permission('surveys.submissions'));

select app.enable_change_log('public.survey_projects', 'key');
select app.enable_change_log('public.survey_form_versions');
select app.enable_change_log('public.survey_sync_runs');
select app.enable_change_log('public.survey_submissions');
select app.enable_change_log('public.survey_sync_errors');

revoke execute on function app.user_may(uuid, text), app.survey_sync_close_stale(text), app.survey_run_project(uuid) from public;
revoke execute on function public.survey_sync_begin(text, text, uuid), public.survey_sync_form(uuid, text, jsonb, timestamptz, text),
  public.survey_sync_versions(uuid), public.survey_sync_compare(uuid, jsonb, boolean), public.survey_sync_store(uuid, jsonb),
  public.survey_sync_finish(uuid, boolean, text, int), public.survey_sync_due(int)
  from public, anon, authenticated;
grant execute on function public.survey_sync_begin(text, text, uuid), public.survey_sync_form(uuid, text, jsonb, timestamptz, text),
  public.survey_sync_versions(uuid), public.survey_sync_compare(uuid, jsonb, boolean), public.survey_sync_store(uuid, jsonb),
  public.survey_sync_finish(uuid, boolean, text, int), public.survey_sync_due(int)
  to service_role;
revoke execute on function public.survey_overview(), public.survey_may_sync(), public.survey_set_enabled(text, boolean) from public, anon, service_role;
grant execute on function public.survey_overview(), public.survey_may_sync(), public.survey_set_enabled(text, boolean) to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261214090000', 'kobo');

-- ================================ 20261215090000_kobo_dashboards ================================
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

insert into supabase_migrations.schema_migrations (version, name) values ('20261215090000', 'kobo_dashboards');

-- ================================ 20261216090000_kobo_kpis ================================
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

insert into supabase_migrations.schema_migrations (version, name) values ('20261216090000', 'kobo_kpis');

-- ================================ 20261217090000_survey_verification ================================
-- Phase 18c — CRM verification columns on the survey submissions page (D-54, T-37).
--
-- A separate verification layer on top of the stored Kobo submissions. It is NOT part of Kobo or of the Kobo sync:
-- the sync functions and public.survey_submissions are not changed, the sync never reads or writes this table, and
-- nothing here can stop a sync (a submission is never deleted by the sync, so the link below never blocks it).
--
-- The Follow-up Team copies the respondent's phone, checks it by hand in SOGASHO's CRM (no CRM connection or export,
-- privacy policy) and records four values per submission:
--   crm_status      Verified – Active / Verified – Expired / Not Found; empty = Pending Verification
--   former_history  Former / Never SOGASHO Customer (customers using a competitor); empty = Pending Verification
--   index_number    the customer's 8-digit Index Number, typed by hand; never filled or overwritten automatically
--   branch_id       a registered branch of the survey's city (public.branches); empty = Unassigned
-- Every change records who and when (per value) and goes to the change log (before / after) and the activity log.
--
-- Access: surveys.verify (change the four values) — Super Admin and Follow-up Team; the Follow-up Team also gets
-- surveys.submissions to open the submissions pages (D-54).

insert into public.permissions (key, module, description, sort_order) values
  ('surveys.verify', 'surveys', 'Record CRM verification, Index Number and branch on survey submissions', 170)
on conflict (key) do nothing;

insert into public.role_permissions (role_key, permission_key, scope) values
  ('super_admin', 'surveys.verify', 'all'),
  ('follow_up', 'surveys.verify', 'all'),
  ('follow_up', 'surveys.submissions', 'all')
on conflict do nothing;

-- The submissions pages read the survey's form design (question labels and choices). Users who may see submissions
-- may read it too; the sync (service role) is not affected by policies.
drop policy if exists survey_form_versions_read on public.survey_form_versions;
create policy survey_form_versions_read on public.survey_form_versions for select to authenticated
  using (app.has_permission('surveys.read') or app.has_permission('surveys.submissions'));

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------
create table public.survey_verifications (
  submission_id  uuid primary key references public.survey_submissions (id),
  project_key    text not null references public.survey_projects (key),
  crm_status     text check (crm_status in ('verified_active', 'verified_expired', 'not_found')),
  crm_status_by  uuid references public.user_profiles (id),
  crm_status_at  timestamptz,
  former_history text check (former_history in ('former', 'never')),
  former_by      uuid references public.user_profiles (id),
  former_at      timestamptz,
  index_number   text check (index_number ~ '^[0-9]{8}$'),
  index_by       uuid references public.user_profiles (id),
  index_at       timestamptz,
  branch_id      uuid references public.branches (id),
  branch_by      uuid references public.user_profiles (id),
  branch_at      timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
comment on table public.survey_verifications is 'Phase 18c: CRM verification of survey submissions, entered by hand. Not part of the Kobo sync.';
create index survey_verifications_index on public.survey_verifications (index_number) where index_number is not null;

alter table public.survey_verifications enable row level security;
revoke all on public.survey_verifications from public, anon, authenticated;
grant select on public.survey_verifications to authenticated;
create policy survey_verifications_read on public.survey_verifications for select to authenticated
  using (app.has_permission('surveys.submissions'));
select app.enable_change_log('public.survey_verifications', 'submission_id');

-- ---------------------------------------------------------------------------
-- Reading: the four values of some submissions, with the names of who changed them last
-- ---------------------------------------------------------------------------
create or replace function public.survey_verification_list(p_project text, p_ids uuid[])
returns table (
  submission_id uuid, crm_status text, crm_status_by text, crm_status_at timestamptz, former_history text, former_by text,
  former_at timestamptz, index_number text, index_by text, index_at timestamptz, branch_id uuid, branch_name text,
  branch_by text, branch_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.has_permission('surveys.submissions') then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return query
    select v.submission_id, v.crm_status, u1.full_name, v.crm_status_at, v.former_history, u2.full_name, v.former_at,
           v.index_number, u3.full_name, v.index_at, v.branch_id, b.name, u4.full_name, v.branch_at
    from public.survey_verifications v
    left join public.user_profiles u1 on u1.id = v.crm_status_by
    left join public.user_profiles u2 on u2.id = v.former_by
    left join public.user_profiles u3 on u3.id = v.index_by
    left join public.user_profiles u4 on u4.id = v.branch_by
    left join public.branches b on b.id = v.branch_id
    where v.project_key = p_project and v.submission_id = any (coalesce(p_ids, '{}'));
end;
$$;

-- Registered, active branches of the survey's city (Settings → branches), for the Assigned Branch choice.
create or replace function public.survey_branches(p_project text)
returns table (id uuid, name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.has_permission('surveys.submissions') then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return query
    select b.id, b.name from public.branches b join public.survey_projects p on p.city_id = b.city_id
    where p.key = p_project and b.is_active order by b.name;
end;
$$;

-- ---------------------------------------------------------------------------
-- Writing: one value at a time (surveys.verify). Empty value = back to Pending Verification / Unassigned / no Index.
-- Returns warnings for an Index Number already used (on another submission, or by a customer in this system).
-- ---------------------------------------------------------------------------
create or replace function public.survey_verify(p_submission uuid, p_field text, p_value text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_project text;
  v_city uuid;
  v_value text := nullif(btrim(coalesce(p_value, '')), '');
  v_old text;
  v_row public.survey_verifications;
  v_other int := 0;
  v_customer boolean := false;
begin
  if not app.has_permission('surveys.verify') then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  select s.project_key, p.city_id into v_project, v_city
    from public.survey_submissions s join public.survey_projects p on p.key = s.project_key where s.id = p_submission;
  if v_project is null then raise exception 'VERIFY_NOT_FOUND' using errcode = 'P0002'; end if;

  if p_field = 'crm_status' then
    if v_value is not null and v_value not in ('verified_active', 'verified_expired', 'not_found') then raise exception 'VERIFY_INVALID' using errcode = '22023'; end if;
  elsif p_field = 'former_history' then
    if v_value is not null and v_value not in ('former', 'never') then raise exception 'VERIFY_INVALID' using errcode = '22023'; end if;
  elsif p_field = 'index_number' then
    if v_value is not null and v_value !~ '^[0-9]{8}$' then raise exception 'VERIFY_INDEX' using errcode = '22023'; end if;
  elsif p_field = 'branch' then
    if v_value is not null and (v_value !~ '^[0-9a-f-]{36}$' or not exists (
      select 1 from public.branches b where b.id = v_value::uuid and b.city_id is not distinct from v_city and b.is_active)) then
      raise exception 'VERIFY_BRANCH' using errcode = '22023';
    end if;
  else
    raise exception 'VERIFY_INVALID' using errcode = '22023';
  end if;

  insert into public.survey_verifications (submission_id, project_key) values (p_submission, v_project) on conflict (submission_id) do nothing;
  select * into v_row from public.survey_verifications where submission_id = p_submission for update;
  v_old := case p_field when 'crm_status' then v_row.crm_status when 'former_history' then v_row.former_history
                        when 'index_number' then v_row.index_number else v_row.branch_id::text end;

  if v_old is distinct from v_value then
    update public.survey_verifications set
      crm_status     = case when p_field = 'crm_status' then v_value else crm_status end,
      crm_status_by  = case when p_field = 'crm_status' then auth.uid() else crm_status_by end,
      crm_status_at  = case when p_field = 'crm_status' then now() else crm_status_at end,
      former_history = case when p_field = 'former_history' then v_value else former_history end,
      former_by      = case when p_field = 'former_history' then auth.uid() else former_by end,
      former_at      = case when p_field = 'former_history' then now() else former_at end,
      index_number   = case when p_field = 'index_number' then v_value else index_number end,
      index_by       = case when p_field = 'index_number' then auth.uid() else index_by end,
      index_at       = case when p_field = 'index_number' then now() else index_at end,
      branch_id      = case when p_field = 'branch' then v_value::uuid else branch_id end,
      branch_by      = case when p_field = 'branch' then auth.uid() else branch_by end,
      branch_at      = case when p_field = 'branch' then now() else branch_at end,
      updated_at     = now()
    where submission_id = p_submission;
    perform app.log_activity('survey.verification_changed', 'survey_submissions', p_submission,
                             jsonb_build_object('project', v_project, 'field', p_field, 'from', v_old, 'to', v_value));
  end if;

  if p_field = 'index_number' and v_value is not null then
    select count(*) into v_other from public.survey_verifications where index_number = v_value and submission_id <> p_submission;
    select exists (select 1 from public.customer_identifiers where kind = 'index' and value = v_value) into v_customer;
  end if;
  return jsonb_build_object('changed', v_old is distinct from v_value, 'other_submissions', v_other, 'customer', v_customer);
end;
$$;

revoke execute on function public.survey_verification_list(text, uuid[]), public.survey_branches(text), public.survey_verify(uuid, text, text)
  from public, anon, service_role;
grant execute on function public.survey_verification_list(text, uuid[]), public.survey_branches(text), public.survey_verify(uuid, text, text)
  to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261217090000', 'survey_verification');

-- ================================ 20261218090000_survey_report ================================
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

insert into supabase_migrations.schema_migrations (version, name) values ('20261218090000', 'survey_report');

-- ================================ 20261219090000_performance ================================
-- Phase 19 — Performance and recognition (BRD §6.13 FR-PERF-01…04, SDD §14.4, D-19; owner decisions D-56, D-57; T-53).
--
-- Leaderboard: Sales Agents only (D-57: holders of the agent role who are not Team Leaders) ranked by eligible units
-- (the shared eligible-sale rule, D-06); ties: higher eligible revenue, then the earlier approval of the agent's last
-- counted unit (FR-PERF-03); agents with a Confirmed Issue case that month are left out. Titles from the frozen ranking
-- (D-19): Best Agent = #1, Hall of Fame = #1 three months in a row, Champion = four or more; a month not at #1 resets.
-- The ranking and titles are written when the month's payroll is finalized (FR-PERF-04); the current month is shown as
-- a provisional leaderboard. Who sees what (D-56): performance.read scope — agents their own row, Team Leaders their
-- team, Auditor / Super Admin everyone. This also closes a gap: the frozen ranking was readable by anyone holding
-- performance.read, whatever their scope.

-- ---------------------------------------------------------------------------
-- Who is left out, the month's ranking, and the title of a streak
-- ---------------------------------------------------------------------------
create or replace function app.confirmed_issue_agents(p_month date)
returns table (agent_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  -- A Confirmed Issue case linked to one of the agent's sales of that month, or linked to the agent and opened that month.
  select s.agent_id
  from public.audit_case_links l
  join public.audit_cases c on c.id = l.case_id
  join public.sales s on s.id = l.entity_id
  where l.entity_type = 'sales' and c.outcome = 'confirmed_issue' and s.sale_month = date_trunc('month', p_month)::date
  union
  select l.entity_id
  from public.audit_case_links l
  join public.audit_cases c on c.id = l.case_id
  where l.entity_type = 'user_profiles' and c.outcome = 'confirmed_issue'
    and app.business_month(c.opened_at) = date_trunc('month', p_month)::date
$$;
comment on function app.confirmed_issue_agents(date) is 'Agents left out of a month''s ranking: a Confirmed Issue case on their sale of that month, or on them and opened that month (FR-PERF-03, T-53).';

create or replace function app.month_ranking(p_month date)
returns table (agent_id uuid, rank int, eligible_units int, eligible_revenue numeric, last_approved_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  with f as (
    select e.agent_id, count(*)::int as n, coalesce(sum(e.amount), 0)::numeric as rev, max(e.approved_at) as last_at
    from app.eligible_sales(p_month) e
    group by e.agent_id
  )
  select f.agent_id, (row_number() over (order by f.n desc, f.rev desc, f.last_at asc, f.agent_id))::int, f.n, f.rev, f.last_at
  from f
  where f.n > 0
    and exists (select 1 from public.user_roles q where q.user_id = f.agent_id and q.role_key = 'agent')
    and not exists (select 1 from public.user_roles q where q.user_id = f.agent_id and q.role_key = 'team_leader')
    and not exists (select 1 from app.confirmed_issue_agents(p_month) x where x.agent_id = f.agent_id)
$$;
comment on function app.month_ranking(date) is 'A month''s leaderboard (SDD §14.4): Sales Agents only (D-57), eligible units, then revenue, then earlier last approval; one agent per place.';

create or replace function app.recognition_title(p_streak int)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_streak >= 4 then 'champion' when p_streak = 3 then 'hall_of_fame' when p_streak >= 1 then 'best_agent' end
$$;
comment on function app.recognition_title(int) is 'D-19: 1–2 months at #1 = Best Agent, 3 = Hall of Fame, 4 or more = Champion.';

-- Freezes a month's ranking with streaks and titles. Called by payroll_finalize, in the same transaction.
create or replace function app.freeze_rankings(p_run uuid, p_month date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m date := date_trunc('month', p_month)::date;
begin
  insert into public.monthly_rankings (month, agent_id, run_id, rank, eligible_units, eligible_revenue, band, is_best_agent, streak_months, title)
  select v_m, r.agent_id, p_run, r.rank, r.eligible_units, r.eligible_revenue, app.person_band(r.agent_id, v_m, r.eligible_units),
         r.rank = 1, s.streak, app.recognition_title(s.streak)
  from app.month_ranking(v_m) r
  cross join lateral (
    select case when r.rank = 1 then coalesce((select m.streak_months from public.monthly_rankings m
                                                where m.agent_id = r.agent_id and m.month = (v_m - interval '1 month')::date and m.is_best_agent), 0) + 1
                else 0 end as streak
  ) s;
end;
$$;

revoke execute on function app.confirmed_issue_agents(date), app.month_ranking(date), app.recognition_title(int), app.freeze_rankings(uuid, date)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Payroll finalize writes the ranking through freeze_rankings (otherwise unchanged)
-- ---------------------------------------------------------------------------
create or replace function public.payroll_finalize(p_month date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.payroll_runs;
  v_before text;
  v_after text;
begin
  perform app.require_payroll('payroll.finalize');
  perform pg_advisory_xact_lock(hashtext('payroll:' || date_trunc('month', p_month)::date::text));
  select * into v_run from public.payroll_runs where month = date_trunc('month', p_month)::date for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_run.status = 'finalized' then raise exception 'PAYROLL_FINALIZED'; end if;
  if v_run.status <> 'under_review' then raise exception 'PAYROLL_NOT_REVIEWED'; end if;
  if v_run.month >= app.business_month(now()) then raise exception 'PAYROLL_MONTH_OPEN'; end if;

  select md5(coalesce(string_agg(l.user_id::text || ':' || l.gross::text || ':' || l.grand_total::text || ':' || coalesce(l.zaad_number, '') || ':' || coalesce(l.pay_rule, '') || ':' || array_to_string(l.sale_ids, ','), '|' order by l.user_id), '')
             || coalesce((select string_agg(x.pending_id::text || ':' || x.amount::text, '|' order by x.pending_id) from public.payroll_adjustments x where x.run_id = v_run.id), ''))
    into v_before from public.payroll_lines l where l.run_id = v_run.id;
  v_after := app.payroll_build(v_run.id);
  if v_before is distinct from v_after then raise exception 'PAYROLL_CHANGED'; end if;
  if exists (select 1 from public.payroll_lines l where l.run_id = v_run.id and (l.on_hold or l.mismatch or l.missing_profile or l.zaad_invalid)) then
    raise exception 'PAYROLL_BLOCKED';
  end if;

  -- Phase 19: the month's ranking and titles, frozen in the same transaction (SDD §14.4, D-19, D-57).
  perform app.freeze_rankings(v_run.id, v_run.month);

  update public.payroll_runs set status = 'finalized', finalized_at = now(), finalized_by = auth.uid() where id = v_run.id;
  perform app.log_activity('payroll.finalize', 'payroll_runs', v_run.id,
    jsonb_build_object('month', v_run.month, 'gross', (select sum(gross) from public.payroll_lines where run_id = v_run.id)));
end;
$$;

-- ---------------------------------------------------------------------------
-- The frozen ranking is read within the performance.read scope (D-56)
-- ---------------------------------------------------------------------------
drop policy monthly_rankings_read on public.monthly_rankings;
create policy monthly_rankings_read on public.monthly_rankings for select to authenticated
  using (app.is_active_user() and (app.permission_scope('payroll.read') = 'all' or app.in_scope('performance.read', agent_id)));

-- ---------------------------------------------------------------------------
-- The page: leaderboard, titles by month, top product and top branch
-- ---------------------------------------------------------------------------
create or replace function public.performance_leaderboard(p_month date, p_city uuid default null)
returns table (
  agent_id uuid, full_name text, city text, team text, rank int, eligible_units int, eligible_revenue numeric, band text,
  is_best_agent boolean, streak_months int, title text, frozen boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_m date := date_trunc('month', p_month)::date;
  v_frozen boolean;
begin
  if not app.is_active_user() or not app.has_permission('performance.read') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if v_m is null or v_m > app.business_month(now()) then raise exception 'PERIOD_INVALID'; end if;
  v_frozen := exists (select 1 from public.payroll_runs pr where pr.month = v_m and pr.status = 'finalized');
  return query
    with r as (
      select m.agent_id as a, m.rank as rk, m.eligible_units as n, m.eligible_revenue as rev, m.band as bd, m.is_best_agent as best,
             m.streak_months as streak, coalesce(m.title, case when m.is_best_agent then app.recognition_title(m.streak_months) end) as ttl
      from public.monthly_rankings m
      where v_frozen and m.month = v_m
      union all
      select x.agent_id, x.rank, x.eligible_units, x.eligible_revenue, app.person_band(x.agent_id, v_m, x.eligible_units), x.rank = 1, 0,
             case when x.rank = 1 then 'best_agent' end
      from app.month_ranking(v_m) x
      where not v_frozen
    )
    select r.a, u.full_name, c.name,
           coalesce((select t.name from public.team_members tm join public.teams t on t.id = tm.team_id where tm.user_id = r.a order by t.name limit 1),
                    (select t.name from public.teams t where t.team_leader_id = r.a and t.is_active order by t.name limit 1)),
           r.rk, r.n, r.rev, r.bd, r.best, r.streak, r.ttl, v_frozen
    from r
    join public.user_profiles u on u.id = r.a
    left join public.cities c on c.id = u.city_id
    where app.in_scope('performance.read', r.a) and (p_city is null or u.city_id = p_city)
    order by r.rk;
end;
$$;

create or replace function public.performance_titles(p_from date, p_to date)
returns table (month date, agent_id uuid, full_name text, city text, eligible_units int, streak_months int, title text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.is_active_user() or not app.has_permission('performance.read') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    select m.month, m.agent_id, u.full_name, c.name, m.eligible_units, m.streak_months, coalesce(m.title, app.recognition_title(m.streak_months))
    from public.monthly_rankings m
    join public.payroll_runs pr on pr.id = m.run_id and pr.status = 'finalized'
    join public.user_profiles u on u.id = m.agent_id
    left join public.cities c on c.id = u.city_id
    where m.is_best_agent
      and m.month between date_trunc('month', p_from)::date and date_trunc('month', p_to)::date
      and app.in_scope('performance.read', m.agent_id)
    order by m.month desc;
end;
$$;

create or replace function public.performance_tops(p_from date, p_to date, p_city uuid default null)
returns table (kind text, item_id uuid, name text, eligible_units int, eligible_revenue numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_from date := date_trunc('month', p_from)::date;
  v_to date := date_trunc('month', p_to)::date;
begin
  if not app.is_active_user() or not app.has_permission('performance.read') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    with f as (
      select e.product_id, e.branch_id, e.amount
      from app.eligible_sale_facts() e
      where e.counting_month between v_from and v_to
        and (p_city is null or e.city_id = p_city)
        and e.agent_id in (select s.user_id from app.scope_users('performance.read') s)
    ),
    products as (
      select 'product'::text as k, p.id, p.code as nm, count(*)::int as n, coalesce(sum(f.amount), 0)::numeric as rev
      from f join public.products p on p.id = f.product_id group by p.id, p.code
    ),
    branches as (
      select 'branch'::text, b.id, b.name, count(*)::int, coalesce(sum(f.amount), 0)::numeric
      from f join public.branches b on b.id = f.branch_id group by b.id, b.name
    )
    (select * from products order by n desc, rev desc, nm limit 1)
    union all
    (select * from branches b2 order by 4 desc, 5 desc, 3 limit 1);
end;
$$;

revoke execute on function public.performance_leaderboard(date, uuid), public.performance_titles(date, date), public.performance_tops(date, date, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.performance_leaderboard(date, uuid), public.performance_titles(date, date), public.performance_tops(date, date, uuid)
  to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261219090000', 'performance');

-- ================================ 20261220090000_vouchers ================================
-- Voucher Management V1 — campaigns and voucher generation (owner spec 11 Dec 2026; decisions D-58; T-54).
--
-- A campaign has a fixed, approved voucher quantity. Creating it generates exactly that many vouchers, each with a
-- unique voucher code (printed, typed at a branch) and a unique QR identity (the QR code opens the verification
-- screen). Vouchers are never generated beyond the approved quantity; raising it needs Super Admin, a reason and an
-- audit record. Voucher types (the offers) are kept in Settings. Allocation to agents (V2), printing (V3) and
-- redemption at branches (V4) come later; their statuses already exist so the counters are complete.

-- ---------------------------------------------------------------------------
-- Permissions (Super Admin at release; can be given to other roles in Roles & permissions)
-- ---------------------------------------------------------------------------
insert into public.permissions (key, module, description, sort_order) values
  ('vouchers.read',   'vouchers', 'View voucher campaigns and vouchers', 171),
  ('vouchers.manage', 'vouchers', 'Create voucher campaigns, generate vouchers and raise quantities', 172)
on conflict (key) do nothing;

insert into public.role_permissions (role_key, permission_key, scope) values
  ('super_admin', 'vouchers.read', 'all'),
  ('super_admin', 'vouchers.manage', 'all')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.voucher_types (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique check (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  name       text not null check (length(btrim(name)) between 2 and 80),
  is_active  boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
comment on table public.voucher_types is 'Voucher offers (Settings). Codes never change; names can.';

insert into public.voucher_types (code, name, sort_order) values
  ('pay2_get1', 'Pay 2 Months, Get 1 Month Free', 1),
  ('free_activation', 'Free Activation', 2);

create table public.voucher_campaigns (
  id                uuid primary key default gen_random_uuid(),
  name              text not null unique check (length(btrim(name)) between 3 and 120),
  customer_type     text not null check (customer_type in ('new', 'existing', 'expired')),
  voucher_type_id   uuid not null references public.voucher_types (id),
  start_date        date not null,
  expiry_date       date not null,
  approved_quantity int not null check (approved_quantity between 1 and 50000),
  created_by        uuid references public.user_profiles (id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  updated_by        uuid,
  constraint voucher_campaigns_dates check (expiry_date >= start_date)
);
comment on table public.voucher_campaigns is 'Voucher campaigns with their approved (fixed) voucher quantity.';

create table public.vouchers (
  id          uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.voucher_campaigns (id),
  seq         int not null check (seq >= 1),
  code        text not null unique check (code ~ '^SG-[A-Z2-9]{5}-[A-Z2-9]{5}$'),
  qr_token    text not null unique check (qr_token ~ '^[0-9a-f]{32}$'),
  status      text not null default 'unallocated'
                check (status in ('unallocated', 'allocated', 'distributed', 'redeemed', 'revoked')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid,
  unique (campaign_id, seq)
);
comment on table public.vouchers is
  'One row per generated voucher: unique code and QR identity, never regenerated (reprints keep them). Expired is worked out from the campaign dates.';
create index vouchers_campaign_status_idx on public.vouchers (campaign_id, status);

create table public.voucher_quantity_changes (
  id            uuid primary key default gen_random_uuid(),
  campaign_id   uuid not null references public.voucher_campaigns (id),
  from_quantity int not null,
  to_quantity   int not null check (to_quantity > from_quantity),
  reason        text not null check (length(btrim(reason)) between 5 and 500),
  changed_by    uuid not null references public.user_profiles (id),
  changed_at    timestamptz not null default now()
);
comment on table public.voucher_quantity_changes is 'Append-only: every increase of a campaign''s approved quantity, with reason and who approved it.';

create trigger voucher_types_touch before update on public.voucher_types for each row execute function app.touch_updated();
create trigger voucher_campaigns_touch before update on public.voucher_campaigns for each row execute function app.touch_updated();
create trigger vouchers_touch before update on public.vouchers for each row execute function app.touch_updated();
create trigger voucher_quantity_changes_append_only before update or delete on public.voucher_quantity_changes
  for each row execute function app.prevent_change();
create trigger voucher_quantity_changes_no_truncate before truncate on public.voucher_quantity_changes
  for each statement execute function app.prevent_change();
create trigger vouchers_no_delete before delete on public.vouchers for each row execute function app.prevent_change();

-- ---------------------------------------------------------------------------
-- Row level security: read with vouchers.read (types: also settings.manage); changes only through the functions below
-- ---------------------------------------------------------------------------
alter table public.voucher_types enable row level security;
alter table public.voucher_campaigns enable row level security;
alter table public.vouchers enable row level security;
alter table public.voucher_quantity_changes enable row level security;
revoke all on public.voucher_types, public.voucher_campaigns, public.vouchers, public.voucher_quantity_changes from public, anon, authenticated;
grant select on public.voucher_types, public.voucher_campaigns, public.vouchers, public.voucher_quantity_changes to authenticated;

create policy voucher_types_read on public.voucher_types for select to authenticated
  using (app.is_active_user() and (app.has_permission('vouchers.read') or app.has_permission('settings.manage')));
create policy voucher_campaigns_read on public.voucher_campaigns for select to authenticated
  using (app.is_active_user() and app.has_permission('vouchers.read'));
create policy vouchers_read on public.vouchers for select to authenticated
  using (app.is_active_user() and app.has_permission('vouchers.read'));
create policy voucher_quantity_changes_read on public.voucher_quantity_changes for select to authenticated
  using (app.is_active_user() and app.has_permission('vouchers.read'));

select app.enable_change_log('public.voucher_types');
select app.enable_change_log('public.voucher_campaigns');
select app.enable_change_log('public.vouchers');
select app.enable_change_log('public.voucher_quantity_changes');

-- ---------------------------------------------------------------------------
-- Generation: a readable code (SG-XXXXX-XXXXX, no 0/O/1/I) and a random QR identity, both unique
-- ---------------------------------------------------------------------------
create or replace function app.voucher_code()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';  -- 32 characters
  v_bytes bytea := uuid_send(gen_random_uuid());
  v_out text := '';
begin
  for i in 0..9 loop
    v_out := v_out || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
  end loop;
  return 'SG-' || substr(v_out, 1, 5) || '-' || substr(v_out, 6, 5);
end;
$$;

-- Adds vouchers to a campaign up to p_until (inclusive seq); never beyond the campaign's approved quantity.
create or replace function app.voucher_generate(p_campaign uuid, p_until int)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_approved int;
  v_have int;
  v_made int := 0;
begin
  select approved_quantity into v_approved from public.voucher_campaigns where id = p_campaign for update;
  if v_approved is null then raise exception 'NOT_FOUND'; end if;
  if p_until > v_approved then raise exception 'VOUCHER_OVER_QUANTITY'; end if;
  select coalesce(max(seq), 0) into v_have from public.vouchers where campaign_id = p_campaign;
  for n in (v_have + 1)..p_until loop
    loop
      begin
        insert into public.vouchers (campaign_id, seq, code, qr_token)
        values (p_campaign, n, app.voucher_code(), replace(gen_random_uuid()::text, '-', ''));
        exit;
      exception when unique_violation then
        -- a code or QR identity already exists: draw again (never reuse one)
        null;
      end;
    end loop;
    v_made := v_made + 1;
  end loop;
  return v_made;
end;
$$;

revoke execute on function app.voucher_code(), app.voucher_generate(uuid, int) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Campaigns: create (generates exactly the approved quantity), edit terms before any voucher leaves stock, raise quantity
-- ---------------------------------------------------------------------------
create or replace function app.require_vouchers_manage()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_active_user() or not app.has_permission('vouchers.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
end;
$$;
revoke execute on function app.require_vouchers_manage() from public, anon, authenticated;

create or replace function public.voucher_campaign_create(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_qty int;
  v_type uuid;
begin
  perform app.require_vouchers_manage();
  begin
    v_qty := (p ->> 'quantity')::int;
    v_type := (p ->> 'voucher_type_id')::uuid;
  exception when others then
    raise exception 'VOUCHER_INVALID';
  end;
  if v_qty is null or v_qty < 1 or v_qty > 50000 then raise exception 'VOUCHER_QUANTITY'; end if;
  if not exists (select 1 from public.voucher_types t where t.id = v_type and t.is_active) then raise exception 'VOUCHER_TYPE'; end if;
  begin
    insert into public.voucher_campaigns (name, customer_type, voucher_type_id, start_date, expiry_date, approved_quantity, created_by)
    values (btrim(p ->> 'name'), p ->> 'customer_type', v_type, (p ->> 'start_date')::date, (p ->> 'expiry_date')::date, v_qty, auth.uid())
    returning id into v_id;
  exception
    when unique_violation then raise exception 'VOUCHER_NAME_TAKEN';
    when check_violation or not_null_violation or invalid_datetime_format or datetime_field_overflow then raise exception 'VOUCHER_INVALID';
  end;
  perform app.voucher_generate(v_id, v_qty);
  perform app.log_activity('voucher.campaign_create', 'voucher_campaigns', v_id, jsonb_build_object('quantity', v_qty));
  return v_id;
end;
$$;

-- Name and dates can change at any time; customer type and offer only while no voucher has left stock.
create or replace function public.voucher_campaign_update(p_campaign uuid, p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.voucher_campaigns;
  v_type uuid;
begin
  perform app.require_vouchers_manage();
  select * into v_c from public.voucher_campaigns where id = p_campaign for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  begin
    v_type := coalesce((p ->> 'voucher_type_id')::uuid, v_c.voucher_type_id);
  exception when others then raise exception 'VOUCHER_INVALID';
  end;
  if (coalesce(p ->> 'customer_type', v_c.customer_type) <> v_c.customer_type or v_type <> v_c.voucher_type_id)
     and exists (select 1 from public.vouchers v where v.campaign_id = p_campaign and v.status <> 'unallocated') then
    raise exception 'VOUCHER_TERMS_LOCKED';
  end if;
  if v_type <> v_c.voucher_type_id and not exists (select 1 from public.voucher_types t where t.id = v_type and t.is_active) then
    raise exception 'VOUCHER_TYPE';
  end if;
  begin
    update public.voucher_campaigns set
      name = coalesce(btrim(p ->> 'name'), name),
      customer_type = coalesce(p ->> 'customer_type', customer_type),
      voucher_type_id = v_type,
      start_date = coalesce((p ->> 'start_date')::date, start_date),
      expiry_date = coalesce((p ->> 'expiry_date')::date, expiry_date)
    where id = p_campaign;
  exception
    when unique_violation then raise exception 'VOUCHER_NAME_TAKEN';
    when check_violation or invalid_datetime_format or datetime_field_overflow then raise exception 'VOUCHER_INVALID';
  end;
  perform app.log_activity('voucher.campaign_update', 'voucher_campaigns', p_campaign, '{}'::jsonb);
end;
$$;

-- Raising the approved quantity: Super Admin only, with a reason; recorded and the new vouchers generated at once.
create or replace function public.voucher_campaign_increase(p_campaign uuid, p_quantity int, p_reason text)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old int;
  v_made int;
begin
  perform app.require_vouchers_manage();
  if not exists (select 1 from public.user_roles r where r.user_id = auth.uid() and r.role_key = 'super_admin') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_reason is null or length(btrim(p_reason)) < 5 then raise exception 'VOUCHER_REASON'; end if;
  select approved_quantity into v_old from public.voucher_campaigns where id = p_campaign for update;
  if v_old is null then raise exception 'NOT_FOUND'; end if;
  if p_quantity is null or p_quantity <= v_old or p_quantity > 50000 then raise exception 'VOUCHER_QUANTITY'; end if;
  update public.voucher_campaigns set approved_quantity = p_quantity where id = p_campaign;
  insert into public.voucher_quantity_changes (campaign_id, from_quantity, to_quantity, reason, changed_by)
  values (p_campaign, v_old, p_quantity, btrim(p_reason), auth.uid());
  v_made := app.voucher_generate(p_campaign, p_quantity);
  perform app.log_activity('voucher.quantity_increase', 'voucher_campaigns', p_campaign,
    jsonb_build_object('from', v_old, 'to', p_quantity));
  return v_made;
end;
$$;

-- ---------------------------------------------------------------------------
-- The counters of every campaign (generated, allocated, unallocated, distributed, redeemed, expired, active, remaining)
-- ---------------------------------------------------------------------------
create or replace function public.voucher_campaign_summary()
returns table (
  campaign_id uuid, name text, customer_type text, voucher_type text, start_date date, expiry_date date, approved int,
  generated int, unallocated int, allocated int, distributed int, redeemed int, revoked int, expired int, active int, remaining int,
  phase text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
begin
  if not app.is_active_user() or not app.has_permission('vouchers.read') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    select c.id, c.name, c.customer_type, t.name, c.start_date, c.expiry_date, c.approved_quantity,
           count(v.id)::int,
           (count(v.id) filter (where v.status = 'unallocated'))::int,
           (count(v.id) filter (where v.status = 'allocated'))::int,
           (count(v.id) filter (where v.status = 'distributed'))::int,
           (count(v.id) filter (where v.status = 'redeemed'))::int,
           (count(v.id) filter (where v.status = 'revoked'))::int,
           (count(v.id) filter (where c.expiry_date < v_today and v.status in ('unallocated', 'allocated', 'distributed')))::int,
           (count(v.id) filter (where c.expiry_date >= v_today and v.status = 'distributed'))::int,
           (count(v.id) filter (where c.expiry_date >= v_today and v.status in ('unallocated', 'allocated')))::int,
           case when v_today < c.start_date then 'upcoming' when v_today > c.expiry_date then 'ended' else 'running' end
    from public.voucher_campaigns c
    join public.voucher_types t on t.id = c.voucher_type_id
    left join public.vouchers v on v.campaign_id = c.id
    group by c.id, t.name
    order by c.start_date desc, c.name;
end;
$$;

-- ---------------------------------------------------------------------------
-- Voucher types in Settings (settings.manage)
-- ---------------------------------------------------------------------------
create or replace function public.voucher_type_save(p_id uuid, p_code text, p_name text, p_active boolean)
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
  begin
    if p_id is null then
      insert into public.voucher_types (code, name, is_active, sort_order)
      values (lower(btrim(p_code)), btrim(p_name), coalesce(p_active, true), coalesce((select max(sort_order) from public.voucher_types), 0) + 1)
      returning id into v_id;
    else
      update public.voucher_types set name = btrim(p_name), is_active = coalesce(p_active, is_active) where id = p_id returning id into v_id;
      if v_id is null then raise exception 'NOT_FOUND'; end if;
    end if;
  exception
    when unique_violation then raise exception 'VOUCHER_TYPE_TAKEN';
    when check_violation or not_null_violation then raise exception 'VOUCHER_INVALID';
  end;
  perform app.log_activity('voucher.type_save', 'voucher_types', v_id, '{}'::jsonb);
  return v_id;
end;
$$;

revoke execute on function public.voucher_campaign_create(jsonb), public.voucher_campaign_update(uuid, jsonb),
  public.voucher_campaign_increase(uuid, int, text), public.voucher_campaign_summary(), public.voucher_type_save(uuid, text, text, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.voucher_campaign_create(jsonb), public.voucher_campaign_update(uuid, jsonb),
  public.voucher_campaign_increase(uuid, int, text), public.voucher_campaign_summary(), public.voucher_type_save(uuid, text, text, boolean)
  to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261220090000', 'vouchers');

-- ================================ 20261220100000_voucher_all_customers ================================
-- Voucher Management V1 follow-up (owner, 11 Dec 2026; D-58): a campaign can be for All customers
-- (new, existing and expired), besides one customer type.
alter table public.voucher_campaigns drop constraint voucher_campaigns_customer_type_check;
alter table public.voucher_campaigns add constraint voucher_campaigns_customer_type_check
  check (customer_type in ('all', 'new', 'existing', 'expired'));
comment on column public.voucher_campaigns.customer_type is
  'Who the vouchers are for: all, new (no sale yet), existing (has a sale) or expired (latest follow-up Expire).';

insert into supabase_migrations.schema_migrations (version, name) values ('20261220100000', 'voucher_all_customers');

-- ================================ 20261221090000_voucher_distribution ================================
-- Voucher Management V2 — allocation to agents and handing vouchers to customers (owner, 12 Dec 2026; D-58, T-55).
--  * Super Admin (all) or a Team Leader (own team) allocates a NUMBER of vouchers to an agent: the next N in-stock
--    vouchers in order, so each agent holds a known range of cards.
--  * The agent (or a Team Leader, own) hands a voucher to a customer: name, 063/065 phone, city. The system checks the
--    card is theirs, the campaign has not ended, the customer type matches and one voucher per customer per campaign.
--  * Take back unused cards (allocate scope, reason) · cancel a handout before redemption (allocate scope, reason; the
--    card goes back to the agent) · revoke a lost/stolen card (Super Admin, reason; never usable again).
--  * Every step is one append-only voucher_events row.

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------
insert into public.permissions (key, module, description, sort_order) values
  ('vouchers.allocate',   'vouchers', 'Allocate vouchers to agents, take back unused cards and cancel handouts', 173),
  ('vouchers.distribute', 'vouchers', 'Hand vouchers to customers', 174)
on conflict (key) do nothing;

insert into public.role_permissions (role_key, permission_key, scope) values
  ('super_admin', 'vouchers.allocate',   'all'),
  ('super_admin', 'vouchers.distribute', 'all'),   -- every permission (matrix rule); Super Admins never hold cards (D-37)
  ('team_leader', 'vouchers.allocate',   'team'),
  ('team_leader', 'vouchers.read',       'team'),
  ('team_leader', 'vouchers.distribute', 'own'),
  ('agent',       'vouchers.read',       'own'),
  ('agent',       'vouchers.distribute', 'own')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Who holds a voucher, and to whom it was given
-- ---------------------------------------------------------------------------
alter table public.vouchers
  add column agent_id        uuid references public.user_profiles (id),
  add column allocated_at    timestamptz,
  add column allocated_by    uuid,
  add column customer_id     uuid references public.customers (id),
  add column customer_name   text check (customer_name is null or length(btrim(customer_name)) between 2 and 120),
  add column customer_phone  text check (customer_phone is null or customer_phone ~ '^\+252[1-9][0-9]{6,8}$'),
  add column customer_city_id uuid references public.cities (id),
  add column distributed_at  timestamptz,
  add column revoked_at      timestamptz,
  add column revoked_by      uuid,
  add column revoke_reason   text check (revoke_reason is null or length(btrim(revoke_reason)) between 5 and 500),
  add constraint vouchers_holder check (
    (status = 'unallocated' and agent_id is null and customer_phone is null)
    or (status = 'allocated' and agent_id is not null and customer_phone is null)
    or (status in ('distributed', 'redeemed') and agent_id is not null and customer_phone is not null
        and customer_name is not null and customer_city_id is not null and distributed_at is not null)
    or (status = 'revoked' and revoked_at is not null and revoke_reason is not null));
create index vouchers_agent_idx on public.vouchers (agent_id, campaign_id) where agent_id is not null;
-- One voucher per customer per campaign (D-58 #8); a cancelled handout clears the phone, a revoked card keeps it.
create unique index vouchers_one_per_customer on public.vouchers (campaign_id, customer_phone)
  where customer_phone is not null and status in ('distributed', 'redeemed');
comment on column public.vouchers.agent_id is 'The agent holding the card (allocated) or who handed it out (distributed / redeemed).';

-- ---------------------------------------------------------------------------
-- Voucher history (append-only)
-- ---------------------------------------------------------------------------
create table public.voucher_events (
  id          uuid primary key default gen_random_uuid(),
  voucher_id  uuid not null references public.vouchers (id),
  campaign_id uuid not null references public.voucher_campaigns (id),
  action      text not null check (action in ('allocated', 'taken_back', 'distributed', 'handout_cancelled', 'revoked')),
  agent_id    uuid references public.user_profiles (id),
  reason      text check (reason is null or length(reason) <= 500),
  details     jsonb not null default '{}'::jsonb,
  actor_id    uuid not null,
  occurred_at timestamptz not null default now()
);
create index voucher_events_voucher_idx on public.voucher_events (voucher_id, occurred_at);
create index voucher_events_campaign_idx on public.voucher_events (campaign_id, occurred_at);
create trigger voucher_events_append_only before update or delete on public.voucher_events
  for each row execute function app.prevent_change();
create trigger voucher_events_no_truncate before truncate on public.voucher_events
  for each statement execute function app.prevent_change();
comment on table public.voucher_events is 'Every allocation, take-back, handout, cancelled handout and revocation of a voucher (V2). Append-only.';

alter table public.voucher_events enable row level security;
revoke all on public.voucher_events from public, anon, authenticated;
grant select on public.voucher_events to authenticated;
select app.enable_change_log('public.voucher_events');

-- ---------------------------------------------------------------------------
-- Reading: Super Admin sees everything; a Team Leader their team's cards; an agent their own
-- ---------------------------------------------------------------------------
drop policy vouchers_read on public.vouchers;
create policy vouchers_read on public.vouchers for select to authenticated
  using (app.is_active_user() and (app.permission_scope('vouchers.read') = 'all'
         or (agent_id is not null and app.in_scope('vouchers.read', agent_id))));
create policy voucher_events_read on public.voucher_events for select to authenticated
  using (app.is_active_user() and (app.permission_scope('vouchers.read') = 'all'
         or (agent_id is not null and app.in_scope('vouchers.read', agent_id))));
-- Campaigns: managers and allocators see all; anyone else only campaigns they hold or handed out cards of.
drop policy voucher_campaigns_read on public.voucher_campaigns;
create policy voucher_campaigns_read on public.voucher_campaigns for select to authenticated
  using (app.is_active_user() and (app.has_permission('vouchers.manage') or app.has_permission('vouchers.allocate')
         or exists (select 1 from public.vouchers v where v.campaign_id = voucher_campaigns.id and v.agent_id = auth.uid())));
drop policy voucher_quantity_changes_read on public.voucher_quantity_changes;
create policy voucher_quantity_changes_read on public.voucher_quantity_changes for select to authenticated
  using (app.is_active_user() and (app.has_permission('vouchers.manage') or app.has_permission('vouchers.allocate')));

-- Campaign counters: for the people who manage or allocate (an agent sees only their own, below).
create or replace function public.voucher_campaign_summary()
returns table (
  campaign_id uuid, name text, customer_type text, voucher_type text, start_date date, expiry_date date, approved int,
  generated int, unallocated int, allocated int, distributed int, redeemed int, revoked int, expired int, active int, remaining int,
  phase text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
begin
  if not app.is_active_user() or not (app.has_permission('vouchers.manage') or app.has_permission('vouchers.allocate')) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    select c.id, c.name, c.customer_type, t.name, c.start_date, c.expiry_date, c.approved_quantity,
           count(v.id)::int,
           (count(v.id) filter (where v.status = 'unallocated'))::int,
           (count(v.id) filter (where v.status = 'allocated'))::int,
           (count(v.id) filter (where v.status = 'distributed'))::int,
           (count(v.id) filter (where v.status = 'redeemed'))::int,
           (count(v.id) filter (where v.status = 'revoked'))::int,
           (count(v.id) filter (where c.expiry_date < v_today and v.status in ('unallocated', 'allocated', 'distributed')))::int,
           (count(v.id) filter (where c.expiry_date >= v_today and v.status = 'distributed'))::int,
           (count(v.id) filter (where c.expiry_date >= v_today and v.status in ('unallocated', 'allocated')))::int,
           case when v_today < c.start_date then 'upcoming' when v_today > c.expiry_date then 'ended' else 'running' end
    from public.voucher_campaigns c
    join public.voucher_types t on t.id = c.voucher_type_id
    left join public.vouchers v on v.campaign_id = c.id
    group by c.id, t.name
    order by c.start_date desc, c.name;
end;
$$;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
-- Does this (active) user hold the permission at any scope?
create or replace function app.user_holds(p_user uuid, p_permission text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.user_profiles p
    join public.user_roles ur on ur.user_id = p.id
    join public.role_permissions rp on rp.role_key = ur.role_key and rp.permission_key = p_permission
    where p.id = p_user and p.is_active)
$$;

-- "sg7kq4mx2phd", "SG 7KQ4M X2PHD" → "SG-7KQ4M-X2PHD" (null when it cannot be a voucher code).
create or replace function app.voucher_code_norm(p_input text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when s ~ '^SG[A-Z0-9]{10}$' then 'SG-' || substr(s, 3, 5) || '-' || substr(s, 8, 5) end
  from (select upper(regexp_replace(coalesce(p_input, ''), '[^A-Za-z0-9]', '', 'g')) as s) x
$$;

-- What the system knows about a phone: 'new' (no sale yet), 'existing' (has an approved sale), and expired when the
-- latest completed follow-up says Expire (D-58 #4).
create or replace function app.voucher_customer_kind(p_phone text)
returns table (customer_id uuid, is_existing boolean, is_expired boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with c as (select ci.customer_id from public.customer_identifiers ci where ci.kind = 'phone' and ci.value = p_phone limit 1)
  select c.customer_id,
         exists (select 1 from public.sales s where s.customer_id = c.customer_id and s.status = 'approved'),
         coalesce((select f.outcome = 'expire' from public.follow_ups f
                   where f.customer_id = c.customer_id and f.outcome is not null
                   order by f.due_month desc, f.completed_at desc limit 1), false)
  from (select 1) one left join c on true
$$;

-- ---------------------------------------------------------------------------
-- Allocate the next N in-stock vouchers of a campaign to an agent
-- ---------------------------------------------------------------------------
create or replace function public.voucher_allocate(p_campaign uuid, p_agent uuid, p_count int)
returns table (first_seq int, last_seq int)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.voucher_campaigns;
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
  v_ids uuid[];
begin
  if not app.is_active_user() or not app.has_permission('vouchers.allocate') or not app.in_scope('vouchers.allocate', p_agent) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_count is null or p_count < 1 or p_count > 50000 then raise exception 'VOUCHER_QUANTITY'; end if;
  select * into v_c from public.voucher_campaigns where id = p_campaign for update;
  if not found then raise exception 'VOUCHER_INVALID'; end if;
  if v_c.expiry_date < v_today then raise exception 'VOUCHER_CAMPAIGN_ENDED'; end if;
  -- Super Admins do not sell (D-37, D-38), so they never hold cards.
  if not app.user_holds(p_agent, 'vouchers.distribute') or app.is_super_admin(p_agent) then raise exception 'VOUCHER_AGENT'; end if;

  select array_agg(id order by seq) into v_ids from (
    select id, seq from public.vouchers where campaign_id = p_campaign and status = 'unallocated' order by seq limit p_count) x;
  if coalesce(array_length(v_ids, 1), 0) < p_count then raise exception 'VOUCHER_NOT_ENOUGH'; end if;

  update public.vouchers set status = 'allocated', agent_id = p_agent, allocated_at = now(), allocated_by = auth.uid()
   where id = any (v_ids);
  insert into public.voucher_events (voucher_id, campaign_id, action, agent_id, actor_id)
    select id, p_campaign, 'allocated', p_agent, auth.uid() from unnest(v_ids) id;
  perform app.log_activity('voucher.allocate', 'voucher_campaigns', p_campaign,
    jsonb_build_object('agent', p_agent, 'count', p_count));
  return query select min(seq)::int, max(seq)::int from public.vouchers where id = any (v_ids);
end;
$$;

-- ---------------------------------------------------------------------------
-- Take back unused cards from an agent (latest cards first); they go back to stock
-- ---------------------------------------------------------------------------
create or replace function public.voucher_take_back(p_campaign uuid, p_agent uuid, p_count int, p_reason text)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
begin
  if not app.is_active_user() or not app.has_permission('vouchers.allocate') or not app.in_scope('vouchers.allocate', p_agent) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'VOUCHER_REASON'; end if;
  if p_count is null or p_count < 1 then raise exception 'VOUCHER_QUANTITY'; end if;
  perform 1 from public.voucher_campaigns where id = p_campaign for update;

  select array_agg(id) into v_ids from (
    select id from public.vouchers where campaign_id = p_campaign and agent_id = p_agent and status = 'allocated'
    order by seq desc limit p_count) x;
  if coalesce(array_length(v_ids, 1), 0) < p_count then raise exception 'VOUCHER_NOT_ENOUGH'; end if;

  insert into public.voucher_events (voucher_id, campaign_id, action, agent_id, reason, actor_id)
    select id, p_campaign, 'taken_back', p_agent, btrim(p_reason), auth.uid() from unnest(v_ids) id;
  update public.vouchers set status = 'unallocated', agent_id = null, allocated_at = null, allocated_by = null
   where id = any (v_ids);
  perform app.log_activity('voucher.take_back', 'voucher_campaigns', p_campaign,
    jsonb_build_object('agent', p_agent, 'count', p_count));
  return p_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- Hand a voucher to a customer (the holding agent)
-- ---------------------------------------------------------------------------
create or replace function public.voucher_distribute(p_code text, p_name text, p_phone text, p_city uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := app.voucher_code_norm(p_code);
  v_v public.vouchers;
  v_c public.voucher_campaigns;
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
  v_phone text;
  v_k record;
begin
  if not app.is_active_user() or not app.has_permission('vouchers.distribute') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select * into v_v from public.vouchers where code = v_code for update;
  if not found or v_v.agent_id is distinct from auth.uid() then raise exception 'VOUCHER_NOT_YOURS'; end if;
  if v_v.status <> 'allocated' then raise exception 'VOUCHER_NOT_HELD'; end if;
  select * into v_c from public.voucher_campaigns where id = v_v.campaign_id;
  if v_c.expiry_date < v_today then raise exception 'VOUCHER_CAMPAIGN_ENDED'; end if;
  if length(btrim(coalesce(p_name, ''))) < 2 or length(btrim(p_name)) > 120 then raise exception 'VOUCHER_CUSTOMER_NAME'; end if;
  if not exists (select 1 from public.cities where id = p_city and is_active) then raise exception 'VOUCHER_CITY'; end if;
  v_phone := app.customer_phone(p_phone);   -- INVALID_PHONE / PHONE_PREFIX

  select * into v_k from app.voucher_customer_kind(v_phone);
  if (v_c.customer_type = 'new' and v_k.is_existing)
     or (v_c.customer_type = 'existing' and not v_k.is_existing)
     or (v_c.customer_type = 'expired' and not v_k.is_expired) then
    raise exception 'VOUCHER_CUSTOMER_TYPE';
  end if;
  if exists (select 1 from public.vouchers where campaign_id = v_v.campaign_id and customer_phone = v_phone
             and status in ('distributed', 'redeemed')) then
    raise exception 'VOUCHER_ALREADY_GIVEN';
  end if;

  update public.vouchers set status = 'distributed', customer_id = v_k.customer_id, customer_name = btrim(p_name),
         customer_phone = v_phone, customer_city_id = p_city, distributed_at = now()
   where id = v_v.id;
  insert into public.voucher_events (voucher_id, campaign_id, action, agent_id, actor_id, details)
    values (v_v.id, v_v.campaign_id, 'distributed', v_v.agent_id, auth.uid(),
            jsonb_build_object('customer_id', v_k.customer_id, 'city_id', p_city));
  perform app.log_activity('voucher.distribute', 'vouchers', v_v.id, jsonb_build_object('campaign', v_v.campaign_id));
  return v_v.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Cancel a handout (wrong customer) before redemption: the card goes back to the agent
-- ---------------------------------------------------------------------------
create or replace function public.voucher_cancel_handout(p_voucher uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_v public.vouchers;
begin
  select * into v_v from public.vouchers where id = p_voucher for update;
  if not found or not app.is_active_user() or not app.has_permission('vouchers.allocate')
     or not app.in_scope('vouchers.allocate', v_v.agent_id) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if v_v.status <> 'distributed' then raise exception 'VOUCHER_NOT_DISTRIBUTED'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'VOUCHER_REASON'; end if;

  insert into public.voucher_events (voucher_id, campaign_id, action, agent_id, reason, actor_id, details)
    values (v_v.id, v_v.campaign_id, 'handout_cancelled', v_v.agent_id, btrim(p_reason), auth.uid(),
            jsonb_build_object('customer_name', v_v.customer_name, 'customer_phone', v_v.customer_phone,
                               'customer_id', v_v.customer_id, 'distributed_at', v_v.distributed_at));
  update public.vouchers set status = 'allocated', customer_id = null, customer_name = null, customer_phone = null,
         customer_city_id = null, distributed_at = null
   where id = v_v.id;
  perform app.log_activity('voucher.cancel_handout', 'vouchers', v_v.id, jsonb_build_object('campaign', v_v.campaign_id));
end;
$$;

-- ---------------------------------------------------------------------------
-- Revoke a lost or stolen card (Super Admin): never usable again
-- ---------------------------------------------------------------------------
create or replace function public.voucher_revoke(p_voucher uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_v public.vouchers;
begin
  if not app.is_active_user() or not app.is_super_admin(auth.uid()) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'VOUCHER_REASON'; end if;
  select * into v_v from public.vouchers where id = p_voucher for update;
  if not found then raise exception 'VOUCHER_INVALID'; end if;
  if v_v.status not in ('unallocated', 'allocated', 'distributed') then raise exception 'VOUCHER_NOT_REVOCABLE'; end if;

  update public.vouchers set status = 'revoked', revoked_at = now(), revoked_by = auth.uid(), revoke_reason = btrim(p_reason)
   where id = v_v.id;
  insert into public.voucher_events (voucher_id, campaign_id, action, agent_id, reason, actor_id, details)
    values (v_v.id, v_v.campaign_id, 'revoked', v_v.agent_id, btrim(p_reason), auth.uid(), jsonb_build_object('from', v_v.status));
  perform app.log_activity('voucher.revoke', 'vouchers', v_v.id, jsonb_build_object('campaign', v_v.campaign_id, 'from', v_v.status));
end;
$$;

-- ---------------------------------------------------------------------------
-- Per-agent counts of a campaign (people in the caller's allocate scope)
-- ---------------------------------------------------------------------------
create or replace function public.voucher_campaign_agents(p_campaign uuid)
returns table (agent_id uuid, full_name text, team_name text, holding int, distributed int, redeemed int, revoked int,
               first_held int, last_held int)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.is_active_user() or not app.has_permission('vouchers.allocate') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    select v.agent_id, p.full_name, t.name,
           (count(*) filter (where v.status = 'allocated'))::int,
           (count(*) filter (where v.status = 'distributed'))::int,
           (count(*) filter (where v.status = 'redeemed'))::int,
           (count(*) filter (where v.status = 'revoked'))::int,
           (min(v.seq) filter (where v.status = 'allocated'))::int,
           (max(v.seq) filter (where v.status = 'allocated'))::int
    from public.vouchers v
    join public.user_profiles p on p.id = v.agent_id
    left join public.team_members tm on tm.user_id = v.agent_id
    left join public.teams t on t.id = tm.team_id
    where v.campaign_id = p_campaign and v.agent_id is not null and app.in_scope('vouchers.allocate', v.agent_id)
    group by v.agent_id, p.full_name, t.name
    order by p.full_name;
end;
$$;

-- People the caller may allocate to: active, in scope, and able to hand vouchers out.
create or replace function public.voucher_allocatable_agents()
returns table (id uuid, full_name text, team_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.is_active_user() or not app.has_permission('vouchers.allocate') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    select p.id, p.full_name, t.name
    from app.scope_users('vouchers.allocate') s
    join public.user_profiles p on p.id = s.user_id
    left join public.team_members tm on tm.user_id = p.id
    left join public.teams t on t.id = tm.team_id
    where p.is_active and app.user_holds(p.id, 'vouchers.distribute') and not app.is_super_admin(p.id)
    order by p.full_name;
end;
$$;

-- ---------------------------------------------------------------------------
-- The caller's own vouchers (My Vouchers)
-- ---------------------------------------------------------------------------
create or replace function public.voucher_my_campaigns()
returns table (campaign_id uuid, name text, customer_type text, voucher_type text, start_date date, expiry_date date, phase text,
               holding int, distributed int, redeemed int, first_held int, last_held int)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
begin
  if not app.is_active_user() or not app.has_permission('vouchers.distribute') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    select c.id, c.name, c.customer_type, t.name, c.start_date, c.expiry_date,
           case when v_today < c.start_date then 'upcoming' when v_today > c.expiry_date then 'ended' else 'running' end,
           (count(*) filter (where v.status = 'allocated'))::int,
           (count(*) filter (where v.status = 'distributed'))::int,
           (count(*) filter (where v.status = 'redeemed'))::int,
           (min(v.seq) filter (where v.status = 'allocated'))::int,
           (max(v.seq) filter (where v.status = 'allocated'))::int
    from public.vouchers v
    join public.voucher_campaigns c on c.id = v.campaign_id
    join public.voucher_types t on t.id = c.voucher_type_id
    where v.agent_id = auth.uid() and v.status in ('allocated', 'distributed', 'redeemed')
    group by c.id, t.name
    order by c.expiry_date desc, c.name;
end;
$$;

create or replace function public.voucher_my_list()
returns table (id uuid, campaign_id uuid, seq int, code text, status text, customer_name text, customer_phone text,
               city text, distributed_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.is_active_user() or not app.has_permission('vouchers.distribute') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    select v.id, v.campaign_id, v.seq, v.code, v.status, v.customer_name, v.customer_phone, ci.name, v.distributed_at
    from public.vouchers v
    left join public.cities ci on ci.id = v.customer_city_id
    where v.agent_id = auth.uid() and v.status in ('allocated', 'distributed', 'redeemed')
    order by v.campaign_id, v.seq;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke all on function public.voucher_allocate(uuid, uuid, int), public.voucher_take_back(uuid, uuid, int, text),
  public.voucher_distribute(text, text, text, uuid), public.voucher_cancel_handout(uuid, text), public.voucher_revoke(uuid, text),
  public.voucher_campaign_agents(uuid), public.voucher_allocatable_agents(), public.voucher_my_campaigns(), public.voucher_my_list()
  from public, anon;
grant execute on function public.voucher_allocate(uuid, uuid, int), public.voucher_take_back(uuid, uuid, int, text),
  public.voucher_distribute(text, text, text, uuid), public.voucher_cancel_handout(uuid, text), public.voucher_revoke(uuid, text),
  public.voucher_campaign_agents(uuid), public.voucher_allocatable_agents(), public.voucher_my_campaigns(), public.voucher_my_list()
  to authenticated;
revoke all on function app.user_holds(uuid, text), app.voucher_code_norm(text), app.voucher_customer_kind(text) from public, anon;

insert into supabase_migrations.schema_migrations (version, name) values ('20261221090000', 'voucher_distribution');

-- ================================ 20261222090000_voucher_print ================================
-- Voucher Management V3 — Design & Print and print batches (owner, 12 Dec 2026; D-58, T-56).
--  * Super Admin (vouchers.print) makes a print batch for a campaign: blank cards (any card not yet printed) or
--    personalised cards (cards already handed to a customer, not yet printed). The design, card size, print layout and
--    the campaign wording are frozen in the batch, so its PDF can be downloaded again at any time and is always the same.
--  * Status: generated → sent to printer → printed (with the quantity really printed); cancelled before printing frees
--    its cards for a new batch.
--  * Reprints keep the original voucher codes and QR identities: a reprint batch copies the original batch's look and
--    lists the chosen cards again, with a reason. New voucher identities are never made for a reprint.
--  * Printing is separate from the voucher status (stock / allocated / given / redeemed); nothing here changes a voucher.
--  * The QR code holds <QR web address>/vouchers/verify/<QR identity>. The address is set in Print settings; a final
--    batch cannot be made without it (the preview can).
--  * At most 2,000 cards in one batch (one PDF a browser and a printing company can handle); bigger runs are split.
--  * Campaign artwork (optional, PNG / JPG ≤ 5 MB) lives in the private Storage bucket voucher-artwork.

-- ---------------------------------------------------------------------------
-- Permission (Super Admin at release; can be given to other roles in Roles & permissions)
-- ---------------------------------------------------------------------------
insert into public.permissions (key, module, description, sort_order) values
  ('vouchers.print', 'vouchers', 'Design and print voucher cards and manage print batches', 175)
on conflict (key) do nothing;

insert into public.role_permissions (role_key, permission_key, scope) values
  ('super_admin', 'vouchers.print', 'all')
on conflict do nothing;

create or replace function app.require_vouchers_print()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_active_user() or not app.has_permission('vouchers.print') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
end;
$$;
revoke execute on function app.require_vouchers_print() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Print settings (one row): QR web address and the default print layout for new batches
-- ---------------------------------------------------------------------------
create table public.voucher_print_settings (
  id          boolean primary key default true check (id),
  qr_base_url text check (qr_base_url is null
                 or qr_base_url ~ '^https://[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:[0-9]{2,5})?$'),
  bleed_mm    numeric(3, 1) not null default 3 check (bleed_mm between 0 and 5),
  safe_mm     numeric(3, 1) not null default 3 check (safe_mm between 2 and 6),
  gap_mm      numeric(3, 1) not null default 4 check (gap_mm between 0 and 10),
  crop_marks  boolean not null default true,
  updated_at  timestamptz not null default now(),
  updated_by  uuid
);
comment on table public.voucher_print_settings is
  'Voucher printing: the QR web address printed in every QR code, and the default bleed, safe margin, gap and cutting marks.';
insert into public.voucher_print_settings (id) values (true);

create trigger voucher_print_settings_touch before update on public.voucher_print_settings
  for each row execute function app.touch_updated();
create trigger voucher_print_settings_no_delete before delete on public.voucher_print_settings
  for each row execute function app.prevent_change();

-- ---------------------------------------------------------------------------
-- Campaign artwork (optional picture for the front of the card)
-- ---------------------------------------------------------------------------
alter table public.voucher_campaigns
  add column artwork_path text check (artwork_path is null or artwork_path ~ '^campaign/[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg)$');

-- ---------------------------------------------------------------------------
-- Print batches and the cards in each batch
-- ---------------------------------------------------------------------------
create table public.voucher_print_batches (
  id               uuid primary key default gen_random_uuid(),
  batch_no         int generated always as identity unique,
  campaign_id      uuid not null references public.voucher_campaigns (id),
  kind             text not null check (kind in ('original', 'reprint')),
  reprint_of       uuid references public.voucher_print_batches (id),
  reprint_reason   text check (reprint_reason is null or length(btrim(reprint_reason)) between 5 and 500),
  personalised     boolean not null,
  design           jsonb not null,
  layout           jsonb not null,
  content          jsonb not null,
  card_count       int not null check (card_count between 1 and 2000),
  status           text not null default 'generated' check (status in ('generated', 'sent', 'printed', 'cancelled')),
  printed_quantity int check (printed_quantity is null or printed_quantity >= 0),
  sent_at          timestamptz,
  sent_by          uuid references public.user_profiles (id),
  printed_at       timestamptz,
  printed_by       uuid references public.user_profiles (id),
  cancelled_at     timestamptz,
  cancelled_by     uuid references public.user_profiles (id),
  cancel_reason    text check (cancel_reason is null or length(btrim(cancel_reason)) between 5 and 500),
  created_by       uuid not null references public.user_profiles (id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  updated_by       uuid,
  constraint voucher_print_batches_reprint check ((kind = 'reprint') = (reprint_of is not null and reprint_reason is not null)),
  constraint voucher_print_batches_status check (
    (status = 'printed') = (printed_at is not null and printed_quantity is not null)
    and (status = 'cancelled') = (cancelled_at is not null and cancel_reason is not null))
);
comment on table public.voucher_print_batches is
  'Voucher print batches (V3): frozen design, card size, layout and wording; status generated → sent → printed, or cancelled.';
create index voucher_print_batches_campaign_idx on public.voucher_print_batches (campaign_id, created_at desc);

create table public.voucher_print_items (
  batch_id      uuid not null references public.voucher_print_batches (id),
  voucher_id    uuid not null references public.vouchers (id),
  print_order   int not null check (print_order >= 1),
  customer_name text,
  phone_masked  text,
  city_name     text,
  agent_name    text,
  primary key (batch_id, voucher_id),
  unique (batch_id, print_order)
);
comment on table public.voucher_print_items is
  'Append-only: the cards in a print batch, in print order. Personalised batches keep the printed customer details (phone masked).';
create index voucher_print_items_voucher_idx on public.voucher_print_items (voucher_id);

create trigger voucher_print_batches_touch before update on public.voucher_print_batches
  for each row execute function app.touch_updated();
create trigger voucher_print_batches_no_delete before delete on public.voucher_print_batches
  for each row execute function app.prevent_change();
create trigger voucher_print_items_append_only before update or delete on public.voucher_print_items
  for each row execute function app.prevent_change();
create trigger voucher_print_items_no_truncate before truncate on public.voucher_print_items
  for each statement execute function app.prevent_change();

-- ---------------------------------------------------------------------------
-- Row level security: read with vouchers.print; every change goes through the functions below
-- ---------------------------------------------------------------------------
alter table public.voucher_print_settings enable row level security;
alter table public.voucher_print_batches enable row level security;
alter table public.voucher_print_items enable row level security;
revoke all on public.voucher_print_settings, public.voucher_print_batches, public.voucher_print_items from public, anon, authenticated;
grant select on public.voucher_print_settings, public.voucher_print_batches, public.voucher_print_items to authenticated;

create policy voucher_print_settings_read on public.voucher_print_settings for select to authenticated
  using (app.is_active_user() and app.has_permission('vouchers.print'));
create policy voucher_print_batches_read on public.voucher_print_batches for select to authenticated
  using (app.is_active_user() and app.has_permission('vouchers.print'));
create policy voucher_print_items_read on public.voucher_print_items for select to authenticated
  using (app.is_active_user() and app.has_permission('vouchers.print'));

select app.enable_change_log('public.voucher_print_settings');
select app.enable_change_log('public.voucher_print_batches');
select app.enable_change_log('public.voucher_print_items');

-- ---------------------------------------------------------------------------
-- Print settings
-- ---------------------------------------------------------------------------
create or replace function public.voucher_print_settings_save(p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text := nullif(lower(btrim(coalesce(p ->> 'qr_base_url', ''))), '');
begin
  perform app.require_vouchers_print();
  v_url := rtrim(v_url, '/');
  begin
    update public.voucher_print_settings
       set qr_base_url = v_url,
           bleed_mm = (p ->> 'bleed_mm')::numeric,
           safe_mm = (p ->> 'safe_mm')::numeric,
           gap_mm = (p ->> 'gap_mm')::numeric,
           crop_marks = coalesce((p ->> 'crop_marks')::boolean, true),
           updated_by = auth.uid()
     where id;
  exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
    raise exception 'VOUCHER_PRINT_SETTINGS';
  end;
  perform app.log_activity('voucher.print_settings', 'voucher_print_settings', null, jsonb_build_object('qr_base_url', v_url));
end;
$$;

-- ---------------------------------------------------------------------------
-- Campaign artwork: the file is uploaded to the private bucket first, then recorded here (checked again)
-- ---------------------------------------------------------------------------
create or replace function public.voucher_campaign_artwork_set(p_campaign uuid, p_path text, p_mime text, p_size int)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_found boolean := true;
begin
  perform app.require_vouchers_print();
  if not exists (select 1 from public.voucher_campaigns where id = p_campaign) then raise exception 'NOT_FOUND'; end if;
  if p_path is null or p_path !~ ('^campaign/' || p_campaign::text || '/[0-9a-f-]{36}\.(png|jpg)$') then raise exception 'FILE_INVALID'; end if;
  if p_mime is null or p_mime not in ('image/png', 'image/jpeg') or (p_mime = 'image/png') <> (p_path like '%.png') then
    raise exception 'FILE_TYPE';
  end if;
  if p_size is null or p_size < 1 or p_size > 5242880 then raise exception 'FILE_SIZE'; end if;
  if to_regclass('storage.objects') is not null then
    execute 'select exists (select 1 from storage.objects o where o.bucket_id = $1 and o.name = $2)' into v_found using 'voucher-artwork', p_path;
    if not v_found then raise exception 'FILE_MISSING'; end if;
  end if;
  update public.voucher_campaigns set artwork_path = p_path, updated_by = auth.uid() where id = p_campaign;
  perform app.log_activity('voucher.artwork_set', 'voucher_campaigns', p_campaign, jsonb_build_object('size', p_size));
end;
$$;

create or replace function public.voucher_campaign_artwork_clear(p_campaign uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_vouchers_print();
  update public.voucher_campaigns set artwork_path = null, updated_by = auth.uid() where id = p_campaign;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform app.log_activity('voucher.artwork_clear', 'voucher_campaigns', p_campaign, '{}'::jsonb);
end;
$$;

-- The private bucket and its policies (Supabase Storage). Old artwork files are kept: batches made earlier point to them.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public) values ('voucher-artwork', 'voucher-artwork', false)
    on conflict (id) do update set public = false;
    if exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'buckets' and column_name = 'file_size_limit')
       and exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'buckets' and column_name = 'allowed_mime_types') then
      execute $q$update storage.buckets set file_size_limit = 5242880, allowed_mime_types = array['image/jpeg', 'image/png']
                 where id = 'voucher-artwork'$q$;
    end if;
  end if;
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists voucher_artwork_read on storage.objects';
    execute $q$create policy voucher_artwork_read on storage.objects for select to authenticated
                 using (bucket_id = 'voucher-artwork' and app.is_active_user() and app.has_permission('vouchers.print'))$q$;
    execute 'drop policy if exists voucher_artwork_upload on storage.objects';
    execute $q$create policy voucher_artwork_upload on storage.objects for insert to authenticated
                 with check (bucket_id = 'voucher-artwork' and app.is_active_user() and app.has_permission('vouchers.print')
                             and name ~ '^campaign/[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg)$')$q$;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Campaigns as the print page sees them: how many cards are printed and how many can still be printed
-- ---------------------------------------------------------------------------
create or replace function public.voucher_print_campaigns()
returns table (
  campaign_id uuid, name text, offer text, start_date date, expiry_date date, ended boolean, generated int,
  printed int, blank_ready int, personal_ready int, artwork_path text, last_design jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
begin
  perform app.require_vouchers_print();
  return query
    select c.id, c.name, t.name, c.start_date, c.expiry_date, c.expiry_date < v_today,
           count(v.id)::int,
           count(v.id) filter (where pr.voucher_id is not null)::int,
           count(v.id) filter (where pr.voucher_id is null and v.status in ('unallocated', 'allocated', 'distributed'))::int,
           count(v.id) filter (where pr.voucher_id is null and v.status = 'distributed')::int,
           c.artwork_path,
           (select b.design from public.voucher_print_batches b where b.campaign_id = c.id and b.kind = 'original'
             order by b.created_at desc limit 1)
    from public.voucher_campaigns c
    join public.voucher_types t on t.id = c.voucher_type_id
    left join public.vouchers v on v.campaign_id = c.id
    left join lateral (
      select i.voucher_id from public.voucher_print_items i
      join public.voucher_print_batches b on b.id = i.batch_id and b.status <> 'cancelled'
      where i.voucher_id = v.id limit 1
    ) pr on true
    group by c.id, t.name
    order by c.expiry_date < v_today, c.start_date desc, c.name;
end;
$$;

-- The cards that can go in a new batch: not yet in a batch that is still going (any not cancelled), in card-number
-- order between p_from and p_to. Blank: any card not redeemed or revoked. Personalised: cards handed to a customer.
create or replace function app.voucher_print_candidates(p_campaign uuid, p_personalised boolean, p_from int, p_to int)
returns table (voucher_id uuid, seq int, code text, qr_token text, customer_name text, phone_masked text, city_name text, agent_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select v.id, v.seq, v.code, v.qr_token,
         case when p_personalised then v.customer_name end,
         case when p_personalised and v.customer_phone is not null
              then '0' || substr(v.customer_phone, 5, 2) || ' ••• ' || right(v.customer_phone, 4) end,
         case when p_personalised then ci.name end,
         case when p_personalised then ag.full_name end
  from public.vouchers v
  left join public.cities ci on ci.id = v.customer_city_id
  left join public.user_profiles ag on ag.id = v.agent_id
  where v.campaign_id = p_campaign
    and v.seq between coalesce(p_from, 1) and coalesce(p_to, 2147483647)
    and (case when p_personalised then v.status = 'distributed' else v.status in ('unallocated', 'allocated', 'distributed') end)
    and not exists (
      select 1 from public.voucher_print_items i
      join public.voucher_print_batches b on b.id = i.batch_id and b.status <> 'cancelled'
      where i.voucher_id = v.id)
  order by v.seq
$$;
revoke execute on function app.voucher_print_candidates(uuid, boolean, int, int) from public, anon, authenticated;

-- For the form and the preview: how many cards the choice gives, and the first p_limit of them.
create or replace function public.voucher_print_select(p_campaign uuid, p_personalised boolean, p_from int, p_to int, p_limit int)
returns table (total int, voucher_id uuid, seq int, code text, qr_token text, customer_name text, phone_masked text, city_name text, agent_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_vouchers_print();
  return query
    select (count(*) over ())::int, c.* from app.voucher_print_candidates(p_campaign, p_personalised, p_from, p_to) c
    order by c.seq
    limit greatest(least(coalesce(p_limit, 1), 100), 1);
end;
$$;

-- ---------------------------------------------------------------------------
-- Checking the design and layout sent by the form
-- ---------------------------------------------------------------------------
create or replace function app.voucher_print_design(p jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_fields jsonb := coalesce(p -> 'fields', '[]'::jsonb);
  v_headline text := btrim(coalesce(p ->> 'headline', ''));
  v_description text := btrim(coalesce(p ->> 'description', ''));
begin
  if jsonb_typeof(p) is distinct from 'object'
     or coalesce(p ->> 'template', '') not in ('ticket', 'form', 'artwork')
     or coalesce(p ->> 'color', '') not in ('green900', 'green700', 'blue700', 'purple700', 'pink700', 'orange700')
     or jsonb_typeof(v_fields) <> 'array'
     or exists (select 1 from jsonb_array_elements_text(v_fields) f where f not in ('name', 'phone', 'city', 'agent'))
     or length(v_headline) not between 2 and 60
     or length(v_description) > 160
     or jsonb_typeof(coalesce(p -> 'back', 'true'::jsonb)) <> 'boolean' then
    raise exception 'VOUCHER_PRINT_DESIGN';
  end if;
  return jsonb_build_object(
    'template', p ->> 'template', 'color', p ->> 'color',
    'fields', (select coalesce(jsonb_agg(distinct f), '[]'::jsonb) from jsonb_array_elements_text(v_fields) f),
    'headline', v_headline, 'description', v_description, 'back', coalesce((p ->> 'back')::boolean, true));
end;
$$;

create or replace function app.voucher_print_layout(p jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_bleed numeric;
  v_safe numeric;
  v_gap numeric;
begin
  begin
    v_bleed := round((p ->> 'bleed_mm')::numeric, 1);
    v_safe := round((p ->> 'safe_mm')::numeric, 1);
    v_gap := round((p ->> 'gap_mm')::numeric, 1);
  exception when others then
    raise exception 'VOUCHER_PRINT_LAYOUT';
  end;
  if jsonb_typeof(p) is distinct from 'object' or coalesce(p ->> 'size', '') not in ('iso', 'us')
     or v_bleed is null or v_bleed not between 0 and 5 or v_safe is null or v_safe not between 2 and 6
     or v_gap is null or v_gap not between 0 and 10 or jsonb_typeof(p -> 'crop_marks') is distinct from 'boolean' then
    raise exception 'VOUCHER_PRINT_LAYOUT';
  end if;
  return jsonb_build_object('size', p ->> 'size', 'bleed_mm', v_bleed, 'safe_mm', v_safe, 'gap_mm', v_gap,
                            'crop_marks', (p ->> 'crop_marks')::boolean);
end;
$$;
revoke execute on function app.voucher_print_design(jsonb), app.voucher_print_layout(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Make a batch (after the preview): the chosen cards, the frozen design, layout and wording
-- ---------------------------------------------------------------------------
create or replace function public.voucher_print_batch_create(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
  v_campaign uuid;
  v_personalised boolean;
  v_from int;
  v_to int;
  v_c record;
  v_design jsonb;
  v_layout jsonb;
  v_url text;
  v_id uuid;
  v_count int;
begin
  perform app.require_vouchers_print();
  begin
    v_campaign := (p ->> 'campaign_id')::uuid;
    v_personalised := coalesce((p ->> 'personalised')::boolean, false);
    v_from := (p ->> 'from_seq')::int;
    v_to := (p ->> 'to_seq')::int;
  exception when others then
    raise exception 'VOUCHER_INVALID';
  end;
  if v_from is not null and v_to is not null and v_from > v_to then raise exception 'VOUCHER_PRINT_RANGE'; end if;
  -- one batch at a time per campaign, so two batches never take the same card
  select c.id, c.name, c.start_date, c.expiry_date, c.artwork_path, t.name as offer
    into v_c
    from public.voucher_campaigns c join public.voucher_types t on t.id = c.voucher_type_id
   where c.id = v_campaign
   for update of c;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_c.expiry_date < v_today then raise exception 'VOUCHER_CAMPAIGN_ENDED'; end if;
  select qr_base_url into v_url from public.voucher_print_settings where id;
  if v_url is null then raise exception 'VOUCHER_QR_ADDRESS'; end if;
  v_design := app.voucher_print_design(p -> 'design');
  v_layout := app.voucher_print_layout(p -> 'layout');

  insert into public.voucher_print_batches (campaign_id, kind, personalised, design, layout, content, card_count, created_by)
  values (v_campaign, 'original', v_personalised, v_design, v_layout,
          jsonb_build_object('campaign_name', v_c.name, 'offer', v_c.offer, 'start_date', v_c.start_date,
                             'expiry_date', v_c.expiry_date, 'qr_base_url', v_url,
                             'artwork_path', case when v_design ->> 'template' = 'artwork' then v_c.artwork_path end),
          1, v_me)
  returning id into v_id;

  insert into public.voucher_print_items (batch_id, voucher_id, print_order, customer_name, phone_masked, city_name, agent_name)
  select v_id, c.voucher_id, row_number() over (order by c.seq), c.customer_name, c.phone_masked, c.city_name, c.agent_name
  from app.voucher_print_candidates(v_campaign, v_personalised, v_from, v_to) c;
  get diagnostics v_count = row_count;
  if v_count = 0 then raise exception 'VOUCHER_PRINT_EMPTY'; end if;
  -- one PDF stays a size a browser and a printing company can handle
  if v_count > 2000 then raise exception 'VOUCHER_PRINT_TOO_MANY'; end if;

  update public.voucher_print_batches set card_count = v_count where id = v_id;
  perform app.log_activity('voucher.print_batch', 'voucher_print_batches', v_id,
    jsonb_build_object('campaign', v_campaign, 'cards', v_count, 'personalised', v_personalised));
  return v_id;
end;
$$;

-- Reprint chosen cards of a batch with the same codes, QR identities, look and wording. p_seqs = card numbers.
create or replace function public.voucher_print_reprint(p_batch uuid, p_seqs int[], p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_b public.voucher_print_batches;
  v_id uuid;
  v_count int;
  v_wanted int;
begin
  perform app.require_vouchers_print();
  select * into v_b from public.voucher_print_batches where id = p_batch for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_b.status = 'cancelled' then raise exception 'VOUCHER_PRINT_STATUS'; end if;
  if length(btrim(coalesce(p_reason, ''))) not between 5 and 500 then raise exception 'VOUCHER_REASON'; end if;
  select count(distinct s) into v_wanted from unnest(coalesce(p_seqs, '{}'::int[])) s;
  if v_wanted = 0 then raise exception 'VOUCHER_PRINT_EMPTY'; end if;
  if v_wanted > 2000 then raise exception 'VOUCHER_PRINT_TOO_MANY'; end if;
  -- every chosen card must be in this batch
  if exists (
    select 1 from unnest(p_seqs) s
    where not exists (select 1 from public.voucher_print_items i join public.vouchers v on v.id = i.voucher_id
                      where i.batch_id = p_batch and v.seq = s)
  ) then
    raise exception 'VOUCHER_PRINT_NOT_IN_BATCH';
  end if;

  insert into public.voucher_print_batches (campaign_id, kind, reprint_of, reprint_reason, personalised, design, layout, content, card_count, created_by)
  values (v_b.campaign_id, 'reprint', v_b.id, btrim(p_reason), v_b.personalised, v_b.design, v_b.layout, v_b.content, 1, auth.uid())
  returning id into v_id;

  insert into public.voucher_print_items (batch_id, voucher_id, print_order, customer_name, phone_masked, city_name, agent_name)
  select v_id, i.voucher_id, row_number() over (order by v.seq), i.customer_name, i.phone_masked, i.city_name, i.agent_name
  from public.voucher_print_items i join public.vouchers v on v.id = i.voucher_id
  where i.batch_id = p_batch and v.seq = any (p_seqs);
  get diagnostics v_count = row_count;

  update public.voucher_print_batches set card_count = v_count where id = v_id;
  perform app.log_activity('voucher.print_reprint', 'voucher_print_batches', v_id,
    jsonb_build_object('reprint_of', v_b.id, 'cards', v_count));
  return v_id;
end;
$$;

-- generated → sent → printed (with the quantity printed); cancelled (with a reason) before it is printed.
create or replace function public.voucher_print_batch_mark(p_batch uuid, p_action text, p_quantity int default null, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_b public.voucher_print_batches;
begin
  perform app.require_vouchers_print();
  select * into v_b from public.voucher_print_batches where id = p_batch for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  case p_action
    when 'sent' then
      if v_b.status <> 'generated' then raise exception 'VOUCHER_PRINT_STATUS'; end if;
      update public.voucher_print_batches set status = 'sent', sent_at = now(), sent_by = auth.uid(), updated_by = auth.uid() where id = p_batch;
    when 'printed' then
      if v_b.status not in ('generated', 'sent') then raise exception 'VOUCHER_PRINT_STATUS'; end if;
      if p_quantity is null or p_quantity < 0 or p_quantity > v_b.card_count then raise exception 'VOUCHER_PRINT_QUANTITY'; end if;
      update public.voucher_print_batches
         set status = 'printed', printed_at = now(), printed_by = auth.uid(), printed_quantity = p_quantity, updated_by = auth.uid()
       where id = p_batch;
    when 'cancel' then
      if v_b.status not in ('generated', 'sent') then raise exception 'VOUCHER_PRINT_STATUS'; end if;
      if length(btrim(coalesce(p_reason, ''))) not between 5 and 500 then raise exception 'VOUCHER_REASON'; end if;
      update public.voucher_print_batches
         set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = btrim(p_reason), updated_by = auth.uid()
       where id = p_batch;
    else
      raise exception 'VOUCHER_INVALID';
  end case;
  perform app.log_activity('voucher.print_' || p_action, 'voucher_print_batches', p_batch,
    jsonb_strip_nulls(jsonb_build_object('quantity', p_quantity)));
end;
$$;

-- ---------------------------------------------------------------------------
-- Lists for the pages, and the cards of a batch for its PDF (each download is logged)
-- ---------------------------------------------------------------------------
create or replace function public.voucher_print_batches_list(p_campaign uuid default null)
returns table (
  batch_id uuid, batch_no int, campaign_id uuid, campaign_name text, kind text, reprint_of_no int, personalised boolean,
  design jsonb, layout jsonb, card_count int, first_seq int, last_seq int, status text, printed_quantity int,
  created_at timestamptz, created_by_name text, reprints int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_vouchers_print();
  return query
    select b.id, b.batch_no, b.campaign_id, c.name, b.kind, o.batch_no, b.personalised, b.design, b.layout, b.card_count,
           (select min(v.seq) from public.voucher_print_items i join public.vouchers v on v.id = i.voucher_id where i.batch_id = b.id),
           (select max(v.seq) from public.voucher_print_items i join public.vouchers v on v.id = i.voucher_id where i.batch_id = b.id),
           b.status, b.printed_quantity, b.created_at, u.full_name,
           (select count(*)::int from public.voucher_print_batches r where r.reprint_of = b.id)
    from public.voucher_print_batches b
    join public.voucher_campaigns c on c.id = b.campaign_id
    left join public.voucher_print_batches o on o.id = b.reprint_of
    left join public.user_profiles u on u.id = b.created_by
    where p_campaign is null or b.campaign_id = p_campaign
    order by b.created_at desc, b.batch_no desc;
end;
$$;

create or replace function public.voucher_print_batch_get(p_batch uuid)
returns table (
  batch_id uuid, batch_no int, campaign_id uuid, campaign_name text, kind text, reprint_of uuid, reprint_of_no int, reprint_reason text,
  personalised boolean, design jsonb, layout jsonb, content jsonb, card_count int, status text, printed_quantity int,
  created_at timestamptz, created_by_name text, sent_at timestamptz, sent_by_name text, printed_at timestamptz, printed_by_name text,
  cancelled_at timestamptz, cancelled_by_name text, cancel_reason text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_vouchers_print();
  return query
    select b.id, b.batch_no, b.campaign_id, c.name, b.kind, b.reprint_of, o.batch_no, b.reprint_reason, b.personalised, b.design,
           b.layout, b.content, b.card_count, b.status, b.printed_quantity, b.created_at, cu.full_name, b.sent_at, su.full_name,
           b.printed_at, pu.full_name, b.cancelled_at, xu.full_name, b.cancel_reason
    from public.voucher_print_batches b
    join public.voucher_campaigns c on c.id = b.campaign_id
    left join public.voucher_print_batches o on o.id = b.reprint_of
    left join public.user_profiles cu on cu.id = b.created_by
    left join public.user_profiles su on su.id = b.sent_by
    left join public.user_profiles pu on pu.id = b.printed_by
    left join public.user_profiles xu on xu.id = b.cancelled_by
    where b.id = p_batch;
end;
$$;

-- The cards of a batch in print order, with how many times each card has been in a reprint.
create or replace function public.voucher_print_batch_cards(p_batch uuid)
returns table (print_order int, voucher_id uuid, seq int, code text, qr_token text, status text, customer_name text, phone_masked text,
               city_name text, agent_name text, times_reprinted int)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_vouchers_print();
  return query
    select i.print_order, v.id, v.seq, v.code, v.qr_token, v.status, i.customer_name, i.phone_masked, i.city_name, i.agent_name,
           (select count(*)::int from public.voucher_print_items ri
              join public.voucher_print_batches rb on rb.id = ri.batch_id and rb.kind = 'reprint' and rb.status <> 'cancelled'
             where ri.voucher_id = v.id)
    from public.voucher_print_items i join public.vouchers v on v.id = i.voucher_id
    where i.batch_id = p_batch
    order by i.print_order;
end;
$$;

-- Called by the PDF download, after the access check: records who downloaded which batch.
create or replace function public.voucher_print_log_download(p_batch uuid, p_preview boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_vouchers_print();
  if not exists (select 1 from public.voucher_print_batches where id = p_batch and status <> 'cancelled') then
    raise exception 'VOUCHER_PRINT_STATUS';
  end if;
  perform app.log_activity('voucher.print_download', 'voucher_print_batches', p_batch, jsonb_build_object('preview', p_preview));
end;
$$;

revoke execute on function
  public.voucher_print_settings_save(jsonb), public.voucher_campaign_artwork_set(uuid, text, text, int),
  public.voucher_campaign_artwork_clear(uuid), public.voucher_print_campaigns(),
  public.voucher_print_select(uuid, boolean, int, int, int), public.voucher_print_batch_create(jsonb),
  public.voucher_print_reprint(uuid, int[], text), public.voucher_print_batch_mark(uuid, text, int, text),
  public.voucher_print_batches_list(uuid), public.voucher_print_batch_get(uuid), public.voucher_print_batch_cards(uuid),
  public.voucher_print_log_download(uuid, boolean)
from public, anon;
grant execute on function
  public.voucher_print_settings_save(jsonb), public.voucher_campaign_artwork_set(uuid, text, text, int),
  public.voucher_campaign_artwork_clear(uuid), public.voucher_print_campaigns(),
  public.voucher_print_select(uuid, boolean, int, int, int), public.voucher_print_batch_create(jsonb),
  public.voucher_print_reprint(uuid, int[], text), public.voucher_print_batch_mark(uuid, text, int, text),
  public.voucher_print_batches_list(uuid), public.voucher_print_batch_get(uuid), public.voucher_print_batch_cards(uuid),
  public.voucher_print_log_download(uuid, boolean)
to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261222090000', 'voucher_print');

-- ================================ 20261223090000_voucher_redemption ================================
-- Voucher Management V4 — branch staff, redemption, undoing a redemption and the sale from a redeemed voucher
-- (owner "Agree, build V4", 12 Dec 2026; D-58, T-57).
--  * New roles Branch Staff and Branch Manager, each linked to one branch (user_branches). Branch Staff check and
--    redeem vouchers at their branch; a Branch Manager also sees all of the branch's redemptions and can undo one.
--    Super Admin: every branch. Nobody redeems a voucher they handed out themselves.
--  * A campaign is accepted at all branches (default) or at chosen branches.
--  * Verify (QR identity or typed code) shows Valid or the reason it is not; redeeming needs the customer's phone to
--    match, and checks again the dates, the branch and the customer type (e.g. a New-customer voucher is refused
--    once that customer has bought).
--  * Undo (reason) only while no sale has been registered from the voucher; the card goes back to "with customer".
--  * After redemption the agent who handed the voucher out registers ONE sale from it through New Sale, pre-filled
--    and linked (voucher_sales): New voucher → New sale, Existing / Expired → Retention; branch = where redeemed;
--    no Free month; paid at the branch; deadline = the last day (EAT) of the redemption month. Normal approval and
--    every sale rule apply (create_sale itself is unchanged). Redemption itself creates no sale and changes no payroll.

-- ---------------------------------------------------------------------------
-- Roles and permissions
-- ---------------------------------------------------------------------------
insert into public.roles (key, name, description, sort_order) values
  ('branch_staff',   'Branch Staff',   'Checks and redeems vouchers at their own branch.', 8),
  ('branch_manager', 'Branch Manager', 'Checks and redeems vouchers at their own branch, sees all its redemptions and can undo one.', 9)
on conflict (key) do nothing;

insert into public.permissions (key, module, description, sort_order) values
  ('vouchers.redeem',  'vouchers', 'Check and redeem vouchers at a branch', 176),
  ('vouchers.reverse', 'vouchers', 'Undo a voucher redemption (with a reason)', 177)
on conflict (key) do nothing;

insert into public.role_permissions (role_key, permission_key, scope) values
  ('super_admin',    'vouchers.redeem',  'all'),
  ('super_admin',    'vouchers.reverse', 'all'),
  ('branch_staff',   'vouchers.redeem',  'own'),
  ('branch_manager', 'vouchers.redeem',  'own'),
  ('branch_manager', 'vouchers.reverse', 'own')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- The branch of a branch user (one each)
-- ---------------------------------------------------------------------------
create table public.user_branches (
  user_id    uuid primary key references public.user_profiles (id),
  branch_id  uuid not null references public.branches (id),
  created_at timestamptz not null default now(),
  created_by uuid
);
create index user_branches_branch_idx on public.user_branches (branch_id);
comment on table public.user_branches is 'The one branch of a Branch Staff / Branch Manager user (V4, D-58). Agents have no branch (D-31).';

alter table public.user_branches enable row level security;
revoke all on public.user_branches from public, anon, authenticated;
grant select on public.user_branches to authenticated;
create policy user_branches_read on public.user_branches for select to authenticated
  using (app.is_active_user() and (user_id = auth.uid() or app.in_scope('users.read', user_id)));
select app.enable_change_log('public.user_branches');

create or replace function app.my_branch()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select ub.branch_id from public.user_branches ub join public.branches b on b.id = ub.branch_id
  where ub.user_id = auth.uid() and b.is_active
$$;
revoke all on function app.my_branch() from public, anon;

-- Set (or clear) a user's branch (users.manage).
create or replace function public.admin_set_user_branch(p_user uuid, p_branch uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_active_user() or not app.has_permission('users.manage') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.user_profiles where id = p_user) then raise exception 'USER_NOT_FOUND'; end if;
  if p_branch is null then
    delete from public.user_branches where user_id = p_user;
  else
    if not exists (select 1 from public.branches where id = p_branch and is_active) then raise exception 'BRANCH_NOT_FOUND'; end if;
    insert into public.user_branches (user_id, branch_id, created_by) values (p_user, p_branch, auth.uid())
    on conflict (user_id) do update set branch_id = excluded.branch_id, created_by = excluded.created_by, created_at = now()
    where public.user_branches.branch_id is distinct from excluded.branch_id;
  end if;
  perform app.log_activity('users.set_branch', 'user_profiles', p_user, jsonb_build_object('branch', p_branch));
end;
$$;

-- ---------------------------------------------------------------------------
-- Branches that accept a campaign (all by default)
-- ---------------------------------------------------------------------------
alter table public.voucher_campaigns add column all_branches boolean not null default true;
comment on column public.voucher_campaigns.all_branches is 'True: every branch accepts the vouchers; false: only the branches in voucher_campaign_branches.';

create table public.voucher_campaign_branches (
  campaign_id uuid not null references public.voucher_campaigns (id),
  branch_id   uuid not null references public.branches (id),
  created_at  timestamptz not null default now(),
  created_by  uuid,
  primary key (campaign_id, branch_id)
);
comment on table public.voucher_campaign_branches is 'Branches that accept a campaign''s vouchers when it is not accepted at all branches (V4).';
alter table public.voucher_campaign_branches enable row level security;
revoke all on public.voucher_campaign_branches from public, anon, authenticated;
grant select on public.voucher_campaign_branches to authenticated;
create policy voucher_campaign_branches_read on public.voucher_campaign_branches for select to authenticated
  using (app.is_active_user() and (app.has_permission('vouchers.read') or app.has_permission('vouchers.manage')
         or app.has_permission('vouchers.redeem')));
select app.enable_change_log('public.voucher_campaign_branches');

create or replace function app.voucher_branch_ok(p_campaign uuid, p_branch uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select c.all_branches from public.voucher_campaigns c where c.id = p_campaign), false)
      or exists (select 1 from public.voucher_campaign_branches cb where cb.campaign_id = p_campaign and cb.branch_id = p_branch)
$$;
revoke all on function app.voucher_branch_ok(uuid, uuid) from public, anon;

create or replace function public.voucher_campaign_set_branches(p_campaign uuid, p_all boolean, p_branches uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_vouchers_manage();
  perform 1 from public.voucher_campaigns where id = p_campaign for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if p_all is null then raise exception 'VOUCHER_INVALID'; end if;
  if not p_all then
    if coalesce(cardinality(p_branches), 0) = 0 then raise exception 'VOUCHER_BRANCHES'; end if;
    if exists (select 1 from unnest(p_branches) b where not exists (select 1 from public.branches x where x.id = b and x.is_active)) then
      raise exception 'VOUCHER_BRANCHES';
    end if;
  end if;
  update public.voucher_campaigns set all_branches = p_all where id = p_campaign and all_branches is distinct from p_all;
  delete from public.voucher_campaign_branches
   where campaign_id = p_campaign and (p_all or not (branch_id = any (p_branches)));
  if not p_all then
    insert into public.voucher_campaign_branches (campaign_id, branch_id, created_by)
      select distinct p_campaign, b, auth.uid() from unnest(p_branches) b
    on conflict do nothing;
  end if;
  perform app.log_activity('voucher.campaign_branches', 'voucher_campaigns', p_campaign,
    jsonb_build_object('all', p_all, 'branches', case when p_all then '[]'::jsonb else to_jsonb(p_branches) end));
end;
$$;

-- ---------------------------------------------------------------------------
-- Redemption on the voucher, its history and the sale registered from it
-- ---------------------------------------------------------------------------
alter table public.vouchers
  add column redeemed_at        timestamptz,
  add column redeemed_by        uuid references public.user_profiles (id),
  add column redeemed_branch_id uuid references public.branches (id),
  add constraint vouchers_redeemed check (
    (status = 'redeemed' and redeemed_at is not null and redeemed_by is not null and redeemed_branch_id is not null)
    or (status <> 'redeemed' and redeemed_at is null and redeemed_by is null and redeemed_branch_id is null));
create index vouchers_redeemed_idx on public.vouchers (redeemed_branch_id, redeemed_at) where status = 'redeemed';

alter table public.voucher_events drop constraint voucher_events_action_check;
alter table public.voucher_events add constraint voucher_events_action_check
  check (action in ('allocated', 'taken_back', 'distributed', 'handout_cancelled', 'revoked', 'redeemed', 'redemption_reversed'));

create table public.voucher_sales (
  sale_id    uuid primary key references public.sales (id),
  voucher_id uuid not null references public.vouchers (id),
  created_at timestamptz not null default now(),
  created_by uuid not null
);
create index voucher_sales_voucher_idx on public.voucher_sales (voucher_id);
create trigger voucher_sales_append_only before update or delete on public.voucher_sales
  for each row execute function app.prevent_change();
create trigger voucher_sales_no_truncate before truncate on public.voucher_sales
  for each statement execute function app.prevent_change();
comment on table public.voucher_sales is
  'A sale registered from a redeemed voucher (V4): paid at the branch, no Free month. Append-only; a rejected sale stays linked.';
alter table public.voucher_sales enable row level security;
revoke all on public.voucher_sales from public, anon, authenticated;
grant select on public.voucher_sales to authenticated;
-- Visible to whoever may see the sale (the sales policy applies inside the sub-query).
create policy voucher_sales_read on public.voucher_sales for select to authenticated
  using (app.is_active_user() and exists (select 1 from public.sales s where s.id = voucher_sales.sale_id));
select app.enable_change_log('public.voucher_sales');

-- The live (waiting or approved) sale of a voucher, if any.
create or replace function app.voucher_live_sale(p_voucher uuid)
returns table (sale_id uuid, status text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.status from public.voucher_sales vs join public.sales s on s.id = vs.sale_id
  where vs.voucher_id = p_voucher and s.status in ('pending_approval', 'approved')
  order by s.submitted_at desc limit 1
$$;
revoke all on function app.voucher_live_sale(uuid) from public, anon;

-- In-app message to the agent when their voucher is redeemed.
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in ('sale_pending', 'sale_approved',
  'sale_rejected', 'switch_pending', 'switch_approved', 'switch_rejected', 'stock_to_accept', 'audit_alert', 'audit_case_assigned',
  'refund_pending', 'refund_approved', 'refund_rejected', 'refund_return',
  'leave_pending', 'leave_approved', 'leave_rejected', 'leave_cancelled', 'voucher_redeemed'));
alter table public.notifications drop constraint notifications_entity_type_check;
alter table public.notifications add constraint notifications_entity_type_check
  check (entity_type in ('sales', 'product_switches', 'stock_transfers', 'audit_cases', 'refunds', 'leave_requests', 'vouchers'));

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
-- Does the customer behind this phone still fit the campaign's customer type?
create or replace function app.voucher_customer_fits(p_type text, p_phone text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case p_type
    when 'new' then not k.is_existing
    when 'existing' then k.is_existing
    when 'expired' then k.is_expired
    else true end
  from app.voucher_customer_kind(p_phone) k
$$;

-- Valid, or why not: revoked · redeemed · not_given · not_started · ended · wrong_branch · customer_type.
create or replace function app.voucher_verdict(p_voucher uuid, p_branch uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when v.status = 'revoked' then 'revoked'
    when v.status = 'redeemed' then 'redeemed'
    when v.status in ('unallocated', 'allocated') then 'not_given'
    when (now() at time zone 'Africa/Mogadishu')::date < c.start_date then 'not_started'
    when (now() at time zone 'Africa/Mogadishu')::date > c.expiry_date then 'ended'
    when p_branch is not null and not app.voucher_branch_ok(c.id, p_branch) then 'wrong_branch'
    when not app.voucher_customer_fits(c.customer_type, v.customer_phone) then 'customer_type'
    else 'valid' end
  from public.vouchers v join public.voucher_campaigns c on c.id = v.campaign_id
  where v.id = p_voucher
$$;

create or replace function app.voucher_phone_masked(p_phone text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_phone is null then null else '0' || substr(p_phone, 5, 2) || ' ••• ' || right(p_phone, 4) end
$$;

-- Last day (EAT) of the month in which the voucher was redeemed: the deadline for its sale.
create or replace function app.voucher_sale_deadline(p_redeemed timestamptz)
returns date
language sql
immutable
set search_path = ''
as $$
  select (app.business_month(p_redeemed) + interval '1 month' - interval '1 day')::date
$$;

-- New voucher → New sale; Existing / Expired → Retention; All customers → Retention when the phone is already a customer's.
create or replace function app.voucher_sale_type(p_campaign_type text, p_phone text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_campaign_type = 'new' then 'new'
    when p_campaign_type in ('existing', 'expired') then 'retention'
    when exists (select 1 from public.customer_identifiers ci where ci.kind = 'phone' and ci.value = p_phone and ci.released_at is null)
      then 'retention'
    else 'new' end
$$;

revoke all on function app.voucher_customer_fits(text, text), app.voucher_verdict(uuid, uuid), app.voucher_phone_masked(text),
  app.voucher_sale_deadline(timestamptz), app.voucher_sale_type(text, text) from public, anon;

create or replace function app.require_vouchers_redeem()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_active_user() or not app.has_permission('vouchers.redeem') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
end;
$$;
revoke all on function app.require_vouchers_redeem() from public, anon;

-- ---------------------------------------------------------------------------
-- Verify: by QR identity (32 hex) or typed code
-- ---------------------------------------------------------------------------
create or replace function public.voucher_verify(p_input text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_in text := btrim(coalesce(p_input, ''));
  v_v public.vouchers;
  v_branch uuid;
  v_all boolean := coalesce(app.permission_scope('vouchers.redeem') = 'all', false);
  v_out jsonb;
begin
  perform app.require_vouchers_redeem();
  v_branch := app.my_branch();
  if lower(v_in) ~ '^[0-9a-f]{32}$' then
    select * into v_v from public.vouchers where qr_token = lower(v_in);
  else
    select * into v_v from public.vouchers where code = app.voucher_code_norm(v_in);
  end if;
  if not found then
    perform app.log_activity('voucher.verify', 'vouchers', null, jsonb_build_object('found', false));
    return jsonb_build_object('found', false);
  end if;

  select jsonb_build_object(
      'found', true,
      'id', v_v.id, 'code', v_v.code, 'seq', v_v.seq, 'status', v_v.status,
      'verdict', app.voucher_verdict(v_v.id, v_branch),
      'campaign', c.name, 'offer', t.name, 'customer_type', c.customer_type,
      'start_date', c.start_date, 'expiry_date', c.expiry_date,
      'customer_name', case when v_v.status in ('distributed', 'redeemed') then v_v.customer_name end,
      'phone_masked', case when v_v.status in ('distributed', 'redeemed') then app.voucher_phone_masked(v_v.customer_phone) end,
      'city', case when v_v.status in ('distributed', 'redeemed') then ci.name end,
      'agent', case when v_v.status in ('distributed', 'redeemed') then ag.full_name end,
      'own_card', v_v.agent_id = auth.uid(),
      'redeemed_at', v_v.redeemed_at, 'redeemed_branch', rb.name, 'redeemed_by', rp.full_name,
      'my_branch', v_branch, 'my_branch_name', (select b.name from public.branches b where b.id = v_branch),
      'choose_branch', v_all and v_branch is null,
      'all_branches', c.all_branches,
      'branches', case when c.all_branches then '[]'::jsonb else coalesce((
        select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) order by b.name)
        from public.voucher_campaign_branches cb join public.branches b on b.id = cb.branch_id
        where cb.campaign_id = c.id and b.is_active), '[]'::jsonb) end)
    into v_out
  from public.voucher_campaigns c
  join public.voucher_types t on t.id = c.voucher_type_id
  left join public.cities ci on ci.id = v_v.customer_city_id
  left join public.user_profiles ag on ag.id = v_v.agent_id
  left join public.branches rb on rb.id = v_v.redeemed_branch_id
  left join public.user_profiles rp on rp.id = v_v.redeemed_by
  where c.id = v_v.campaign_id;

  perform app.log_activity('voucher.verify', 'vouchers', v_v.id, jsonb_build_object('found', true, 'verdict', v_out ->> 'verdict'));
  return v_out;
end;
$$;

-- ---------------------------------------------------------------------------
-- Redeem (the customer's phone must match)
-- ---------------------------------------------------------------------------
create or replace function public.voucher_redeem(p_voucher uuid, p_phone text, p_branch uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_v public.vouchers;
  v_branch uuid;
  v_verdict text;
  v_phone text;
  v_branch_name text;
begin
  perform app.require_vouchers_redeem();
  -- Branch users redeem at their own branch; a Super Admin (all branches) picks the branch.
  if coalesce(app.permission_scope('vouchers.redeem') = 'all', false) then
    v_branch := coalesce(p_branch, app.my_branch());
  else
    v_branch := app.my_branch();
    if p_branch is not null and p_branch is distinct from v_branch then
      raise exception 'not allowed' using errcode = 'insufficient_privilege';
    end if;
  end if;
  select name into v_branch_name from public.branches where id = v_branch and is_active;
  if v_branch is null or v_branch_name is null then raise exception 'VOUCHER_NO_BRANCH'; end if;

  select * into v_v from public.vouchers where id = p_voucher for update;
  if not found then raise exception 'VOUCHER_INVALID'; end if;
  if v_v.agent_id = auth.uid() then raise exception 'VOUCHER_SELF'; end if;
  v_verdict := app.voucher_verdict(v_v.id, v_branch);
  if v_verdict <> 'valid' then
    raise exception '%', case v_verdict
      when 'revoked' then 'VOUCHER_REVOKED'
      when 'redeemed' then 'VOUCHER_ALREADY_REDEEMED'
      when 'not_given' then 'VOUCHER_NOT_GIVEN'
      when 'not_started' then 'VOUCHER_NOT_STARTED'
      when 'ended' then 'VOUCHER_CAMPAIGN_ENDED'
      when 'wrong_branch' then 'VOUCHER_WRONG_BRANCH'
      else 'VOUCHER_CUSTOMER_TYPE' end;
  end if;
  v_phone := app.customer_phone(p_phone);   -- INVALID_PHONE / PHONE_PREFIX
  if v_phone <> v_v.customer_phone then raise exception 'VOUCHER_PHONE_MISMATCH'; end if;

  update public.vouchers set status = 'redeemed', redeemed_at = now(), redeemed_by = auth.uid(), redeemed_branch_id = v_branch
   where id = v_v.id;
  insert into public.voucher_events (voucher_id, campaign_id, action, agent_id, actor_id, details)
    values (v_v.id, v_v.campaign_id, 'redeemed', v_v.agent_id, auth.uid(), jsonb_build_object('branch_id', v_branch));
  perform app.notify(v_v.agent_id, 'voucher_redeemed', 'vouchers', v_v.id, jsonb_build_object(
    'customer', v_v.customer_name, 'code', v_v.code, 'branch', v_branch_name,
    'deadline', to_char(app.voucher_sale_deadline(now()), 'FMDD Mon YYYY')));
  perform app.log_activity('voucher.redeem', 'vouchers', v_v.id, jsonb_build_object('campaign', v_v.campaign_id, 'branch', v_branch));
  return jsonb_build_object('redeemed_at', now(), 'branch', v_branch_name, 'code', v_v.code);
end;
$$;

-- ---------------------------------------------------------------------------
-- Undo a redemption (Branch Manager of that branch, or Super Admin), only while no sale was registered from it
-- ---------------------------------------------------------------------------
create or replace function public.voucher_redemption_reverse(p_voucher uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_v public.vouchers;
begin
  if not app.is_active_user() or not app.has_permission('vouchers.reverse') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select * into v_v from public.vouchers where id = p_voucher for update;
  if not found then raise exception 'VOUCHER_INVALID'; end if;
  if coalesce(app.permission_scope('vouchers.reverse'), '') <> 'all' and v_v.redeemed_branch_id is distinct from app.my_branch() then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if v_v.status <> 'redeemed' then raise exception 'VOUCHER_NOT_REDEEMED'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'VOUCHER_REASON'; end if;
  if exists (select 1 from app.voucher_live_sale(v_v.id)) then raise exception 'VOUCHER_HAS_SALE'; end if;

  insert into public.voucher_events (voucher_id, campaign_id, action, agent_id, reason, actor_id, details)
    values (v_v.id, v_v.campaign_id, 'redemption_reversed', v_v.agent_id, btrim(p_reason), auth.uid(),
            jsonb_build_object('redeemed_at', v_v.redeemed_at, 'branch_id', v_v.redeemed_branch_id, 'redeemed_by', v_v.redeemed_by));
  update public.vouchers set status = 'distributed', redeemed_at = null, redeemed_by = null, redeemed_branch_id = null
   where id = v_v.id;
  perform app.log_activity('voucher.redemption_reverse', 'vouchers', v_v.id,
    jsonb_build_object('campaign', v_v.campaign_id, 'reason', btrim(p_reason)));
end;
$$;

-- ---------------------------------------------------------------------------
-- Redemptions list: Super Admin all branches · Branch Manager their branch · Branch Staff their own
-- ---------------------------------------------------------------------------
create or replace function public.voucher_redemptions(p_from date, p_to date)
returns table (voucher_id uuid, code text, seq int, campaign text, offer text, customer_name text, phone_masked text, city text,
               branch text, redeemed_at timestamptz, redeemed_by text, agent text, sale_state text, deadline date, can_reverse boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_all boolean := coalesce(app.permission_scope('vouchers.redeem') = 'all', false);
  v_manager boolean := app.has_permission('vouchers.reverse');
  v_reverse_all boolean := coalesce(app.permission_scope('vouchers.reverse') = 'all', false);
  v_branch uuid := app.my_branch();
  v_month date := app.business_month(now());
begin
  perform app.require_vouchers_redeem();
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'VOUCHER_INVALID'; end if;
  return query
    select v.id, v.code, v.seq, c.name, t.name, v.customer_name, app.voucher_phone_masked(v.customer_phone), ci.name,
           b.name, v.redeemed_at, rp.full_name, ag.full_name,
           case when ls.status = 'approved' then 'approved' when ls.status = 'pending_approval' then 'pending'
                when app.business_month(v.redeemed_at) < v_month then 'missed' else 'open' end,
           app.voucher_sale_deadline(v.redeemed_at),
           v_manager and ls.sale_id is null and (v_reverse_all or v.redeemed_branch_id = v_branch)
    from public.vouchers v
    join public.voucher_campaigns c on c.id = v.campaign_id
    join public.voucher_types t on t.id = c.voucher_type_id
    join public.branches b on b.id = v.redeemed_branch_id
    left join public.cities ci on ci.id = v.customer_city_id
    left join public.user_profiles rp on rp.id = v.redeemed_by
    left join public.user_profiles ag on ag.id = v.agent_id
    left join lateral app.voucher_live_sale(v.id) ls on true
    where v.status = 'redeemed'
      and (v.redeemed_at at time zone 'Africa/Mogadishu')::date between p_from and p_to
      and (v_all or (v_manager and v.redeemed_branch_id = v_branch) or v.redeemed_by = auth.uid())
    order by v.redeemed_at desc
    limit 2000;
end;
$$;

-- Redeemed vouchers of a campaign by branch (campaign page).
create or replace function public.voucher_campaign_branch_counts(p_campaign uuid)
returns table (branch text, redeemed int)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.is_active_user() or not (app.has_permission('vouchers.manage') or app.has_permission('vouchers.allocate')) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    select b.name, count(*)::int
    from public.vouchers v join public.branches b on b.id = v.redeemed_branch_id
    where v.campaign_id = p_campaign and v.status = 'redeemed'
      and (app.permission_scope('vouchers.allocate') = 'all' or app.has_permission('vouchers.manage') or app.in_scope('vouchers.allocate', v.agent_id))
    group by b.name
    order by count(*) desc, b.name;
end;
$$;

-- ---------------------------------------------------------------------------
-- The agent's redeemed vouchers ("Redeemed — register sale")
-- ---------------------------------------------------------------------------
create or replace function public.voucher_my_redeemed()
returns table (voucher_id uuid, code text, seq int, campaign text, offer text, customer_name text, customer_phone text,
               branch text, redeemed_at timestamptz, deadline date, sale_id uuid, state text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_month date := app.business_month(now());
begin
  if not app.is_active_user() or not app.has_permission('vouchers.distribute') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    select v.id, v.code, v.seq, c.name, t.name, v.customer_name, v.customer_phone, b.name, v.redeemed_at,
           app.voucher_sale_deadline(v.redeemed_at), ls.sale_id,
           case when ls.status = 'approved' then 'approved' when ls.status = 'pending_approval' then 'pending'
                when app.business_month(v.redeemed_at) < v_month then 'missed' else 'open' end
    from public.vouchers v
    join public.voucher_campaigns c on c.id = v.campaign_id
    join public.voucher_types t on t.id = c.voucher_type_id
    join public.branches b on b.id = v.redeemed_branch_id
    left join lateral app.voucher_live_sale(v.id) ls on true
    where v.agent_id = auth.uid() and v.status = 'redeemed'
    order by v.redeemed_at desc;
end;
$$;

-- What New Sale is filled with (the agent who handed it out; redeemed; this month; no live sale).
create or replace function app.voucher_for_sale(p_voucher uuid, p_lock boolean)
returns public.vouchers
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_v public.vouchers;
begin
  if p_lock then
    select * into v_v from public.vouchers where id = p_voucher for update;
  else
    select * into v_v from public.vouchers where id = p_voucher;
  end if;
  if not found or v_v.agent_id is distinct from auth.uid() then raise exception 'VOUCHER_NOT_YOURS'; end if;
  if v_v.status <> 'redeemed' then raise exception 'VOUCHER_NOT_REDEEMED'; end if;
  if app.business_month(now()) <> app.business_month(v_v.redeemed_at) then raise exception 'VOUCHER_SALE_DEADLINE'; end if;
  if exists (select 1 from app.voucher_live_sale(v_v.id)) then raise exception 'VOUCHER_SALE_EXISTS'; end if;
  return v_v;
end;
$$;
revoke all on function app.voucher_for_sale(uuid, boolean) from public, anon;

create or replace function public.voucher_sale_prefill(p_voucher uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_v public.vouchers;
  v_c public.voucher_campaigns;
  v_type text;
  v_customer uuid;
begin
  if not app.is_active_user() or not app.has_permission('sales.create') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  v_v := app.voucher_for_sale(p_voucher, false);
  select * into v_c from public.voucher_campaigns where id = v_v.campaign_id;
  v_type := app.voucher_sale_type(v_c.customer_type, v_v.customer_phone);
  select customer_id into v_customer from public.customer_identifiers
   where kind = 'phone' and value = v_v.customer_phone and released_at is null limit 1;
  return jsonb_build_object(
    'voucher_id', v_v.id, 'code', v_v.code, 'campaign', v_c.name,
    'offer', (select t.name from public.voucher_types t where t.id = v_c.voucher_type_id),
    'customer_type', v_type,
    'full_name', coalesce(case when v_type = 'retention' then (select full_name from public.customers where id = v_customer) end, v_v.customer_name),
    'phone', v_v.customer_phone,
    'index', case when v_customer is not null then app.current_identifier(v_customer, 'index') end,
    'city_id', v_v.customer_city_id,
    'branch_id', v_v.redeemed_branch_id,
    'branch', (select b.name from public.branches b where b.id = v_v.redeemed_branch_id),
    'deadline', app.voucher_sale_deadline(v_v.redeemed_at));
end;
$$;

-- Register the sale: the voucher fixes the customer type, phone, branch and "no Free month"; everything else is the
-- normal New Sale (public.create_sale runs every rule). The sale is linked to the voucher in the same transaction.
create or replace function public.voucher_create_sale(p_voucher uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_v public.vouchers;
  v_c public.voucher_campaigns;
  v_request uuid;
  v_linked uuid;
  v_result jsonb;
begin
  if not app.is_active_user() or not app.has_permission('sales.create') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  begin
    v_request := (p ->> 'client_request_id')::uuid;
  exception when others then
    raise exception 'INVALID_REQUEST';
  end;
  if v_request is null then raise exception 'INVALID_REQUEST'; end if;
  -- The same form sent again returns the first result.
  select vs.voucher_id into v_linked from public.sales s join public.voucher_sales vs on vs.sale_id = s.id
   where s.client_request_id = v_request and s.agent_id = auth.uid();
  if found then
    if v_linked <> p_voucher then raise exception 'INVALID_REQUEST'; end if;
    return public.create_sale(p);
  end if;

  v_v := app.voucher_for_sale(p_voucher, true);
  select * into v_c from public.voucher_campaigns where id = v_v.campaign_id;
  v_result := public.create_sale(p || jsonb_build_object(
    'customer_type', app.voucher_sale_type(v_c.customer_type, v_v.customer_phone),
    'phone', v_v.customer_phone,
    'branch_id', v_v.redeemed_branch_id,
    'free_month', false));
  if v_result ->> 'status' = 'ok' then
    if coalesce((v_result ->> 'existing')::boolean, false) then raise exception 'INVALID_REQUEST'; end if;
    insert into public.voucher_sales (sale_id, voucher_id, created_by) values ((v_result ->> 'sale_id')::uuid, v_v.id, auth.uid());
    perform app.log_activity('voucher.sale', 'vouchers', v_v.id, jsonb_build_object('sale', v_result ->> 'sale_id'));
  end if;
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke all on function public.admin_set_user_branch(uuid, uuid), public.voucher_campaign_set_branches(uuid, boolean, uuid[]),
  public.voucher_verify(text), public.voucher_redeem(uuid, text, uuid), public.voucher_redemption_reverse(uuid, text),
  public.voucher_redemptions(date, date), public.voucher_campaign_branch_counts(uuid), public.voucher_my_redeemed(),
  public.voucher_sale_prefill(uuid), public.voucher_create_sale(uuid, jsonb)
  from public, anon;
grant execute on function public.admin_set_user_branch(uuid, uuid), public.voucher_campaign_set_branches(uuid, boolean, uuid[]),
  public.voucher_verify(text), public.voucher_redeem(uuid, text, uuid), public.voucher_redemption_reverse(uuid, text),
  public.voucher_redemptions(date, date), public.voucher_campaign_branch_counts(uuid), public.voucher_my_redeemed(),
  public.voucher_sale_prefill(uuid), public.voucher_create_sale(uuid, jsonb)
  to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261223090000', 'voucher_redemption');

-- ================================ 20261224090000_voucher_reports ================================
-- Voucher Management V5 — dashboards and reports (owner "Agree, build V5", 12 Dec 2026; D-58, T-58).
--  * Campaign dashboard: printed cards, cards handed to customers, and the sales registered from redeemed vouchers,
--    plus breakdowns by city and by print batch (the agent and branch panels already exist).
--  * Branch dashboard: vouchers checked, valid, rejected (with the reason) and redeemed, by campaign. A refused
--    redemption (for example a wrong phone) is now recorded too: the app redeems through voucher_redeem_attempt,
--    which keeps a record of the refusal; voucher_redeem itself is no longer callable directly.
--  * Branch redemption download (Branch Manager: their branch · Super Admin: all), written to the Export Log.
--  * Reports → "Vouchers": totals by campaign, agent, city, branch or print batch, and one row per card
--    (Excel / CSV / PDF). Super Admin: every card · Team Leader: their team's cards. Nothing here changes a voucher,
--    a sale, payroll, targets or rankings.
--  Issued (generated), printed, handed out and redeemed stay separate counts (spec §10).

-- ---------------------------------------------------------------------------
-- Refused redemptions are recorded
-- ---------------------------------------------------------------------------
-- The reason key shown on the branch dashboard for an error code of voucher_redeem.
create or replace function app.voucher_refusal_reason(p_code text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_code
    when 'VOUCHER_PHONE_MISMATCH' then 'phone_mismatch'
    when 'INVALID_PHONE' then 'phone_invalid'
    when 'PHONE_PREFIX' then 'phone_invalid'
    when 'VOUCHER_SELF' then 'own_card'
    when 'VOUCHER_NO_BRANCH' then 'no_branch'
    when 'VOUCHER_REVOKED' then 'revoked'
    when 'VOUCHER_ALREADY_REDEEMED' then 'redeemed'
    when 'VOUCHER_NOT_GIVEN' then 'not_given'
    when 'VOUCHER_NOT_STARTED' then 'not_started'
    when 'VOUCHER_CAMPAIGN_ENDED' then 'ended'
    when 'VOUCHER_WRONG_BRANCH' then 'wrong_branch'
    when 'VOUCHER_CUSTOMER_TYPE' then 'customer_type'
    when 'VOUCHER_INVALID' then 'not_found'
    else 'other' end
$$;
revoke all on function app.voucher_refusal_reason(text) from public, anon;

-- Redeem, or record why not. Same checks as voucher_redeem (it runs it); a refusal is kept in the activity log
-- (reason + branch) and returned as {"error": "<CODE>"} instead of an exception, so the record is not rolled back.
create or replace function public.voucher_redeem_attempt(p_voucher uuid, p_phone text, p_branch uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_state text;
  v_code text;
  v_branch uuid;
begin
  perform app.require_vouchers_redeem();
  begin
    return public.voucher_redeem(p_voucher, p_phone, p_branch);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_code = message_text;
    -- Not a business refusal (no permission, a database fault): raise it as before, nothing recorded.
    if v_state <> 'P0001' or v_code !~ '^[A-Z][A-Z_]{2,60}$' then
      raise;
    end if;
    v_branch := case when coalesce(app.permission_scope('vouchers.redeem') = 'all', false)
                     then coalesce(p_branch, app.my_branch()) else app.my_branch() end;
    perform app.log_activity('voucher.redeem_refused', 'vouchers', (select v.id from public.vouchers v where v.id = p_voucher),
      jsonb_build_object('reason', app.voucher_refusal_reason(v_code), 'branch', v_branch));
    return jsonb_build_object('error', v_code);
  end;
end;
$$;

revoke execute on function public.voucher_redeem(uuid, text, uuid) from public, anon, authenticated, service_role;
revoke execute on function public.voucher_redeem_attempt(uuid, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.voucher_redeem_attempt(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Campaign dashboard
-- ---------------------------------------------------------------------------
create or replace function app.require_voucher_campaign_view()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_active_user() or not (app.has_permission('vouchers.manage') or app.has_permission('vouchers.allocate')) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
end;
$$;

-- Cards of a campaign the caller may count per person (as the branch panel, V4): managers and Super Admin every card,
-- a Team Leader their team's.
create or replace function app.voucher_campaign_card_ok(p_agent uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.has_permission('vouchers.manage') or coalesce(app.permission_scope('vouchers.allocate') = 'all', false)
      or (p_agent is not null and app.in_scope('vouchers.allocate', p_agent))
$$;
revoke all on function app.require_voucher_campaign_view(), app.voucher_campaign_card_ok(uuid) from public, anon;

-- Per campaign (all campaigns when null): printed cards (in a batch marked Printed; a reprint does not count twice),
-- cards handed to customers (with customer or redeemed) and the state of the sales from redeemed vouchers.
create or replace function public.voucher_campaign_dashboard(p_campaign uuid default null)
returns table (campaign_id uuid, printed int, handed_out int, sales_pending int, sales_approved int, sales_open int, sales_missed int)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_month date := app.business_month(now());
begin
  perform app.require_voucher_campaign_view();
  return query
    select c.id,
           (count(v.id) filter (where exists (
              select 1 from public.voucher_print_items i join public.voucher_print_batches b on b.id = i.batch_id
              where i.voucher_id = v.id and b.status = 'printed')))::int,
           (count(v.id) filter (where v.status in ('distributed', 'redeemed')))::int,
           (count(v.id) filter (where ls.status = 'pending_approval'))::int,
           (count(v.id) filter (where ls.status = 'approved'))::int,
           (count(v.id) filter (where v.status = 'redeemed' and ls.status is null and app.business_month(v.redeemed_at) >= v_month))::int,
           (count(v.id) filter (where v.status = 'redeemed' and ls.status is null and app.business_month(v.redeemed_at) < v_month))::int
    from public.voucher_campaigns c
    left join public.vouchers v on v.campaign_id = c.id
    left join lateral (
      select s.status from public.voucher_sales vs join public.sales s on s.id = vs.sale_id
      where v.status = 'redeemed' and vs.voucher_id = v.id and s.status in ('pending_approval', 'approved')
      order by s.submitted_at desc limit 1) ls on true
    where p_campaign is null or c.id = p_campaign
    group by c.id;
end;
$$;

-- Cards handed out and redeemed by the customer's city.
create or replace function public.voucher_campaign_cities(p_campaign uuid)
returns table (city text, handed_out int, redeemed int)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_voucher_campaign_view();
  return query
    select ci.name, count(*)::int, (count(*) filter (where v.status = 'redeemed'))::int
    from public.vouchers v join public.cities ci on ci.id = v.customer_city_id
    where v.campaign_id = p_campaign and v.status in ('distributed', 'redeemed') and app.voucher_campaign_card_ok(v.agent_id)
    group by ci.name
    order by count(*) desc, ci.name;
end;
$$;

-- Print batches of a campaign with how many of their cards were handed out and redeemed.
create or replace function public.voucher_campaign_batches(p_campaign uuid)
returns table (batch_no int, kind text, status text, card_count int, printed_quantity int, created_at timestamptz,
               handed_out int, redeemed int)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_voucher_campaign_view();
  return query
    select b.batch_no, b.kind, b.status, b.card_count, b.printed_quantity, b.created_at,
           (count(v.id) filter (where v.status in ('distributed', 'redeemed') and app.voucher_campaign_card_ok(v.agent_id)))::int,
           (count(v.id) filter (where v.status = 'redeemed' and app.voucher_campaign_card_ok(v.agent_id)))::int
    from public.voucher_print_batches b
    left join public.voucher_print_items i on i.batch_id = b.id
    left join public.vouchers v on v.id = i.voucher_id
    where b.campaign_id = p_campaign
    group by b.id
    order by b.batch_no;
end;
$$;

-- Sales registered from each agent's redeemed vouchers (waiting or approved), for the Agents panel.
create or replace function public.voucher_campaign_agent_sales(p_campaign uuid)
returns table (agent_id uuid, sales int, sales_approved int)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.is_active_user() or not app.has_permission('vouchers.allocate') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    select v.agent_id, count(*)::int, (count(*) filter (where s.status = 'approved'))::int
    from public.vouchers v
    join public.voucher_sales vs on vs.voucher_id = v.id
    join public.sales s on s.id = vs.sale_id and s.status in ('pending_approval', 'approved')
    where v.campaign_id = p_campaign and v.status = 'redeemed' and app.in_scope('vouchers.allocate', v.agent_id)
    group by v.agent_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Branch dashboard: checks, refusals and redemptions
-- ---------------------------------------------------------------------------
-- Super Admin: every branch (or one) · Branch Manager: their branch · Branch Staff: their own work. ≤ 400 days.
-- A check of a voucher by the person who has just redeemed it (the confirmation screen) is not counted.
create or replace function public.voucher_branch_dashboard(p_from date, p_to date, p_branch uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_all boolean := coalesce(app.permission_scope('vouchers.redeem') = 'all', false);
  v_manager boolean := app.has_permission('vouchers.reverse');
  v_branch uuid := app.my_branch();
  v_out jsonb;
begin
  perform app.require_vouchers_redeem();
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'VOUCHER_INVALID'; end if;
  if not v_all and p_branch is not null and p_branch is distinct from v_branch then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;

  with logs as (
    select a.action, a.entity_id, a.details, a.actor_id, a.occurred_at,
           coalesce(nullif(a.details ->> 'branch', '')::uuid, ub.branch_id) as branch_id
    from public.activity_log a
    left join public.user_branches ub on ub.user_id = a.actor_id
    where a.action in ('voucher.verify', 'voucher.redeem_refused')
      and (a.occurred_at at time zone 'Africa/Mogadishu')::date between p_from and p_to
  ),
  mine as (
    select l.*,
           case when l.action = 'voucher.redeem_refused' then coalesce(l.details ->> 'reason', 'other')
                when coalesce((l.details ->> 'found')::boolean, false) = false then 'not_found'
                else l.details ->> 'verdict' end as outcome,
           v.campaign_id
    from logs l
    left join public.vouchers v on v.id = l.entity_id
    where (case when v_all then p_branch is null or l.branch_id = p_branch
                when v_manager then l.branch_id = v_branch
                else l.actor_id = auth.uid() end)
      and not coalesce(l.action = 'voucher.verify' and l.details ->> 'verdict' = 'redeemed'
                       and v.redeemed_by = l.actor_id and l.occurred_at >= v.redeemed_at, false)
  ),
  red as (
    select v.id, v.campaign_id
    from public.vouchers v
    where v.status = 'redeemed'
      and (v.redeemed_at at time zone 'Africa/Mogadishu')::date between p_from and p_to
      and (case when v_all then p_branch is null or v.redeemed_branch_id = p_branch
                when v_manager then v.redeemed_branch_id = v_branch
                else v.redeemed_by = auth.uid() end)
  )
  select jsonb_build_object(
    'checked', (select count(*) from mine where action = 'voucher.verify'),
    'valid', (select count(*) from mine where action = 'voucher.verify' and outcome = 'valid'),
    'rejected', (select count(*) from mine where outcome <> 'valid'),
    'refused', (select count(*) from mine where action = 'voucher.redeem_refused'),
    'redeemed', (select count(*) from red),
    'reasons', coalesce((select jsonb_agg(jsonb_build_object('reason', x.outcome, 'n', x.n) order by x.n desc, x.outcome)
                         from (select outcome, count(*)::int as n from mine where outcome <> 'valid' group by outcome) x), '[]'::jsonb),
    'campaigns', coalesce((
      select jsonb_agg(jsonb_build_object('campaign', c.name, 'checked', coalesce(k.n, 0), 'redeemed', coalesce(r.n, 0))
                       order by coalesce(r.n, 0) desc, coalesce(k.n, 0) desc, c.name)
      from public.voucher_campaigns c
      left join (select campaign_id, count(*)::int as n from mine where action = 'voucher.verify' group by campaign_id) k on k.campaign_id = c.id
      left join (select campaign_id, count(*)::int as n from red group by campaign_id) r on r.campaign_id = c.id
      where k.n is not null or r.n is not null), '[]'::jsonb))
  into v_out;
  return v_out;
end;
$$;

-- The branch redemptions download (Branch Manager: their branch · Super Admin): written to the Export Log.
alter table public.export_log drop constraint export_log_report_check;
alter table public.export_log add constraint export_log_report_check check (report in (
  'sales', 'classification', 'agents', 'audit', 'refunds', 'stock', 'follow_up', 'free_month', 'export_log', 'payroll', 'payslip', 'leave',
  'survey_submissions', 'survey_leads', 'surveys', 'vouchers', 'voucher_redemptions'));

create or replace function public.voucher_redemptions_log_export(p_format text, p_filters jsonb, p_rows int)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform app.require_vouchers_redeem();
  if not (coalesce(app.permission_scope('vouchers.redeem') = 'all', false) or app.has_permission('vouchers.reverse')) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_format not in ('csv', 'xlsx') or p_rows is null or p_rows < 0 or jsonb_typeof(coalesce(p_filters, '{}'::jsonb)) <> 'object' then
    raise exception 'EXPORT_INVALID';
  end if;
  insert into public.export_log (user_id, report, format, filters, row_count)
  values (auth.uid(), 'voucher_redemptions', p_format, coalesce(p_filters, '{}'::jsonb), p_rows)
  returning id into v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reports → Vouchers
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
    when 'vouchers' then coalesce(app.permission_scope('vouchers.read'), 'own') <> 'own'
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
  from unnest(array['sales', 'classification', 'agents', 'free_month', 'refunds', 'follow_up', 'stock', 'audit', 'leave', 'surveys', 'vouchers',
                    'export_log']) r
  where app.report_allowed(r)
$$;

-- One row per card the caller may report on. Filters: campaign (then the period is not used), otherwise campaigns
-- running at some time in the period; the customer's city, the redemption branch, the agent.
-- state: unallocated · allocated · distributed · redeemed · revoked · expired (campaign ended before use).
-- sale_state (redeemed cards): open · pending · approved · missed.
create or replace function app.voucher_report_facts(p jsonb)
returns table (voucher_id uuid, campaign_id uuid, seq int, state text, agent_id uuid, city_id uuid, branch_id uuid,
               handed_out boolean, printed boolean, batches text, sale_state text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
  v_month date := app.business_month(now());
  v_all boolean := coalesce(app.permission_scope('vouchers.read') = 'all' and app.permission_scope('reports.read') = 'all', false);
  v_campaign uuid;
  v_city uuid;
  v_branch uuid;
  v_agent uuid;
  v_from date;
  v_to date;
begin
  perform app.require_report('vouchers');
  begin
    v_campaign := nullif(p ->> 'campaign', '')::uuid;
    v_city := nullif(p ->> 'city_id', '')::uuid;
    v_branch := nullif(p ->> 'branch_id', '')::uuid;
    v_agent := nullif(p ->> 'agent_id', '')::uuid;
  exception when others then
    raise exception 'PERIOD_INVALID';
  end;
  if v_campaign is null then
    select r.from_date, r.to_date into v_from, v_to from app.report_period(p) r;
  end if;
  return query
    select v.id, c.id, v.seq,
           case when v.status in ('unallocated', 'allocated', 'distributed') and c.expiry_date < v_today then 'expired' else v.status end,
           v.agent_id, v.customer_city_id, v.redeemed_branch_id,
           v.status in ('distributed', 'redeemed'),
           coalesce(pb.printed, false), pb.batches,
           case when v.status <> 'redeemed' then null
                when ls.status = 'approved' then 'approved'
                when ls.status = 'pending_approval' then 'pending'
                when app.business_month(v.redeemed_at) < v_month then 'missed'
                else 'open' end
    from public.vouchers v
    join public.voucher_campaigns c on c.id = v.campaign_id
    left join lateral (
      select bool_or(b.status = 'printed') as printed,
             string_agg('#' || b.batch_no, ', ' order by b.batch_no) as batches
      from public.voucher_print_items i join public.voucher_print_batches b on b.id = i.batch_id
      where i.voucher_id = v.id and b.status <> 'cancelled') pb on true
    left join lateral (
      select s.status from public.voucher_sales vs join public.sales s on s.id = vs.sale_id
      where v.status = 'redeemed' and vs.voucher_id = v.id and s.status in ('pending_approval', 'approved')
      order by s.submitted_at desc limit 1) ls on true
    where (case when v_campaign is not null then c.id = v_campaign else c.start_date <= v_to and c.expiry_date >= v_from end)
      and (v_city is null or v.customer_city_id = v_city)
      and (v_branch is null or v.redeemed_branch_id = v_branch)
      and (v_agent is null or v.agent_id = v_agent)
      and (v_all or (v.agent_id is not null and app.in_scope('vouchers.read', v.agent_id) and app.in_scope('reports.read', v.agent_id)));
end;
$$;

-- Totals by campaign · agent · city · branch · batch, or one 'total' row. A card in an original batch and a reprint
-- counts under both batches; cards in no batch (and, for agent / city / branch, cards without one) come under a
-- row with no label, last.
create or replace function public.report_vouchers(p jsonb, p_group text)
returns table (label text, detail text, kind text, cards int, printed int, in_stock int, with_agents int, handed_out int,
               redeemed int, active int, expired int, revoked int, sales int, sales_approved int)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.require_report('vouchers');
  if p_group not in ('campaign', 'agent', 'city', 'branch', 'batch', 'total') then raise exception 'PERIOD_INVALID'; end if;
  return query
    with f as (select * from app.voucher_report_facts(p)),
    g as (
      select f.*, x.k
      from f
      cross join lateral (
        select case p_group when 'campaign' then f.campaign_id when 'agent' then f.agent_id when 'city' then f.city_id
                            when 'branch' then f.branch_id end as k
        where p_group <> 'batch'
        union all
        select i.batch_id from public.voucher_print_items i join public.voucher_print_batches b on b.id = i.batch_id
        where p_group = 'batch' and i.voucher_id = f.voucher_id and b.status <> 'cancelled'
        union all
        select null::uuid where p_group = 'batch' and f.batches is null) x
    ),
    a as (
      select g.k,
             count(*)::int as cards,
             (count(*) filter (where g.printed))::int as printed,
             (count(*) filter (where g.state = 'unallocated'))::int as in_stock,
             (count(*) filter (where g.state = 'allocated'))::int as with_agents,
             (count(*) filter (where g.handed_out))::int as handed_out,
             (count(*) filter (where g.state = 'redeemed'))::int as redeemed,
             (count(*) filter (where g.state = 'distributed'))::int as active,
             (count(*) filter (where g.state = 'expired'))::int as expired,
             (count(*) filter (where g.state = 'revoked'))::int as revoked,
             (count(*) filter (where g.sale_state in ('pending', 'approved')))::int as sales,
             (count(*) filter (where g.sale_state = 'approved'))::int as sales_approved
      from g group by g.k
    )
    select case p_group when 'campaign' then c.name when 'agent' then u.full_name when 'city' then ci.name
                        when 'branch' then br.name when 'batch' then '#' || pb.batch_no end,
           case p_group when 'campaign' then to_char(c.start_date, 'FMDD Mon YYYY') || ' – ' || to_char(c.expiry_date, 'FMDD Mon YYYY')
                        when 'agent' then tm.name when 'branch' then bc.name when 'batch' then pc.name end,
           case when p_group = 'batch' then pb.kind end,
           a.cards, a.printed, a.in_stock, a.with_agents, a.handed_out, a.redeemed, a.active, a.expired, a.revoked, a.sales, a.sales_approved
    from a
    left join public.voucher_campaigns c on p_group = 'campaign' and c.id = a.k
    left join public.user_profiles u on p_group = 'agent' and u.id = a.k
    left join lateral (select t.name from public.team_members m join public.teams t on t.id = m.team_id
                       where p_group = 'agent' and m.user_id = a.k order by t.name limit 1) tm on true
    left join public.cities ci on p_group = 'city' and ci.id = a.k
    left join public.branches br on p_group = 'branch' and br.id = a.k
    left join public.cities bc on bc.id = br.city_id
    left join public.voucher_print_batches pb on p_group = 'batch' and pb.id = a.k
    left join public.voucher_campaigns pc on pc.id = pb.campaign_id
    where p_group <> 'total' or a.k is null
    order by (a.k is null and p_group <> 'total'), c.start_date desc nulls last, pb.batch_no nulls last, 1;
end;
$$;

-- One row per card. Phone in full for a caller who may read every customer (or this one); otherwise 063 ••• 3456.
create or replace function public.report_voucher_cards(p jsonb)
returns table (code text, seq int, campaign text, offer text, state text, agent text, team text, customer_name text, phone text,
               city text, allocated_at timestamptz, distributed_at timestamptz, batches text, printed boolean, redeemed_at timestamptz,
               branch text, redeemed_by text, sale_state text, revoked_at timestamptz, revoke_reason text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_full boolean := coalesce(app.permission_scope('customers.read') = 'all', false);
begin
  perform app.require_report('vouchers');
  return query
    select v.code, v.seq, c.name, t.name, f.state, u.full_name, tm.name, v.customer_name,
           case when v.customer_phone is null then null
                when v_full or (v.customer_id is not null and app.can_read_customer(v.customer_id)) then v.customer_phone
                else app.voucher_phone_masked(v.customer_phone) end,
           ci.name, v.allocated_at, v.distributed_at, f.batches, f.printed, v.redeemed_at, br.name, rp.full_name, f.sale_state,
           v.revoked_at, v.revoke_reason
    from app.voucher_report_facts(p) f
    join public.vouchers v on v.id = f.voucher_id
    join public.voucher_campaigns c on c.id = v.campaign_id
    join public.voucher_types t on t.id = c.voucher_type_id
    left join public.user_profiles u on u.id = v.agent_id
    left join lateral (select tt.name from public.team_members m join public.teams tt on tt.id = m.team_id
                       where m.user_id = v.agent_id order by tt.name limit 1) tm on true
    left join public.cities ci on ci.id = v.customer_city_id
    left join public.branches br on br.id = v.redeemed_branch_id
    left join public.user_profiles rp on rp.id = v.redeemed_by
    order by c.start_date desc, c.name, v.seq;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke all on function app.voucher_report_facts(jsonb) from public, anon;
revoke execute on function public.voucher_campaign_dashboard(uuid), public.voucher_campaign_cities(uuid), public.voucher_campaign_batches(uuid),
  public.voucher_campaign_agent_sales(uuid), public.voucher_branch_dashboard(date, date, uuid),
  public.voucher_redemptions_log_export(text, jsonb, int), public.report_vouchers(jsonb, text), public.report_voucher_cards(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.voucher_campaign_dashboard(uuid), public.voucher_campaign_cities(uuid), public.voucher_campaign_batches(uuid),
  public.voucher_campaign_agent_sales(uuid), public.voucher_branch_dashboard(date, date, uuid),
  public.voucher_redemptions_log_export(text, jsonb, int), public.report_vouchers(jsonb, text), public.report_voucher_cards(jsonb)
  to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261224090000', 'voucher_reports');

-- ================================ 20261225090000_leads ================================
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

insert into supabase_migrations.schema_migrations (version, name) values ('20261225090000', 'leads');

-- ================================ 20261226090000_lead_follow_ups ================================
-- Lead Management L2 — follow-ups and outcomes (owner "Agree, build L2", 13 Dec 2026; D-59, T-60).
--  * Record Follow-up (the lead's agent or their Team Leader only — not Super Admin, not the Follow-up Team): how
--    (call / visit / SMS-WhatsApp), reached or not, a comment, then either keep following up (status + next date,
--    same limits as L1) or close the lead as Lost with a reason from Settings → Leads.
--  * Converted automatically: when a sale is approved (New or Retention) whose customer's phone is the phone of an
--    open or Lost lead registered within lead_conversion_days (90) before the approval, the lead becomes Converted and
--    is linked to the sale; the lead's agent gets an in-app message. A sale refunded later leaves the lead Converted.
--    Nobody marks a lead Converted by hand. The sales and approval functions are not changed (a trigger on sales).
--  * Reminders: on the day a follow-up is due, the agent gets one in-app message per lead, created when they open the
--    app (lead_reminders_for_me — no scheduled job, no secret key). "No activity": open leads untouched for
--    lead_stale_days (60) are flagged; never closed automatically.
--  * Move a lead to another agent (reason): Team Leader within their team, Super Admin any agent of the lead's city;
--    the new agent gets an in-app message. Reopen a Lost lead (reason, status, next date): Team Leader (team) or Super
--    Admin, when no other open lead has the phone.
--  * Every step is one append-only row (lead_follow_ups, lead_events). Leads still never change sales, pay or rankings.

-- ---------------------------------------------------------------------------
-- Outcome details on the lead, the wider history, the follow-up records
-- ---------------------------------------------------------------------------
alter table public.leads
  add column lost_reason_id    uuid references public.lead_lost_reasons (id),
  add column lost_at           timestamptz,
  add column lost_by           uuid references public.user_profiles (id),
  add column converted_sale_id uuid references public.sales (id),
  add column converted_at      timestamptz,
  add constraint leads_outcome_details check (
    (outcome = 'lost') = (lost_reason_id is not null and lost_at is not null and lost_by is not null)
    and (outcome = 'converted') = (converted_sale_id is not null and converted_at is not null));
create index leads_converted_sale_idx on public.leads (converted_sale_id) where converted_sale_id is not null;

alter table public.lead_events drop constraint lead_events_action_check;
alter table public.lead_events add constraint lead_events_action_check
  check (action in ('created', 'updated', 'status_changed', 'follow_up', 'reassigned', 'lost', 'converted', 'reopened'));

create table public.lead_follow_ups (
  id             uuid primary key default gen_random_uuid(),
  lead_id        uuid not null references public.leads (id),
  method         text not null check (method in ('call', 'visit', 'message')),
  reached        boolean not null,
  comment        text not null check (length(btrim(comment)) between 2 and 1000),
  status_before  text not null check (status_before in ('hot', 'potential', 'cold')),
  status_after   text not null check (status_after in ('hot', 'potential', 'cold')),
  next_follow_up date,
  lost_reason_id uuid references public.lead_lost_reasons (id),
  created_by     uuid not null references public.user_profiles (id),
  created_at     timestamptz not null default now()
);
create index lead_follow_ups_lead_idx on public.lead_follow_ups (lead_id, created_at);
create trigger lead_follow_ups_append_only before update or delete on public.lead_follow_ups for each row execute function app.prevent_change();
create trigger lead_follow_ups_no_truncate before truncate on public.lead_follow_ups for each statement execute function app.prevent_change();
comment on table public.lead_follow_ups is 'Each follow-up of a lead (L2, D-59): how, reached, comment, status and next date, or Lost with a reason. Append-only.';

alter table public.lead_follow_ups enable row level security;
revoke all on public.lead_follow_ups from public, anon, authenticated;
grant select on public.lead_follow_ups to authenticated;
create policy lead_follow_ups_read on public.lead_follow_ups for select to authenticated
  using (app.is_active_user() and exists (select 1 from public.leads l where l.id = lead_follow_ups.lead_id));
select app.enable_change_log('public.lead_follow_ups');

-- In-app messages: a follow-up due today, a lead that became a customer, a lead given to you.
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in ('sale_pending', 'sale_approved',
  'sale_rejected', 'switch_pending', 'switch_approved', 'switch_rejected', 'stock_to_accept', 'audit_alert', 'audit_case_assigned',
  'refund_pending', 'refund_approved', 'refund_rejected', 'refund_return',
  'leave_pending', 'leave_approved', 'leave_rejected', 'leave_cancelled', 'voucher_redeemed',
  'lead_follow_up_due', 'lead_converted', 'lead_assigned'));
alter table public.notifications drop constraint notifications_entity_type_check;
alter table public.notifications add constraint notifications_entity_type_check
  check (entity_type in ('sales', 'product_switches', 'stock_transfers', 'audit_cases', 'refunds', 'leave_requests', 'vouchers', 'leads'));

-- ---------------------------------------------------------------------------
-- Record a follow-up
-- ---------------------------------------------------------------------------
-- p: { method, reached, comment, action: 'continue' | 'lost', status, next_follow_up, lost_reason_id }.
create or replace function public.lead_follow_up(p_lead uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_l public.leads;
  v_method text := p ->> 'method';
  v_comment text := btrim(coalesce(p ->> 'comment', ''));
  v_action text := p ->> 'action';
  v_status text;
  v_reached boolean;
  v_date date;
  v_reason uuid;
  v_err text;
  v_id uuid;
begin
  if not app.is_active_user() or not app.has_permission('leads.update') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  -- D-59 #9: the lead's agent and their Team Leader record follow-ups; Super Admin does not.
  if app.is_super_admin(v_me) then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  select * into v_l from public.leads where id = p_lead for update;
  if not found or not app.in_scope('leads.update', v_l.agent_id) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if v_l.outcome <> 'open' then raise exception 'LEAD_CLOSED'; end if;
  if v_method is null or v_method not in ('call', 'visit', 'message') or v_action is null or v_action not in ('continue', 'lost') then
    raise exception 'LEAD_INVALID';
  end if;
  begin
    v_reached := (p ->> 'reached')::boolean;
    v_date := nullif(p ->> 'next_follow_up', '')::date;
    v_reason := nullif(p ->> 'lost_reason_id', '')::uuid;
  exception when others then
    raise exception 'LEAD_INVALID';
  end;
  if v_reached is null then raise exception 'LEAD_INVALID'; end if;
  if length(v_comment) not between 2 and 1000 then raise exception 'LEAD_COMMENT'; end if;

  if v_action = 'continue' then
    v_status := p ->> 'status';
    if v_status is null or v_status not in ('hot', 'potential', 'cold') then raise exception 'LEAD_INVALID'; end if;
    v_err := app.lead_follow_up_error(v_status, v_date);
    if v_err is not null then raise exception '%', v_err; end if;
    v_reason := null;
  else
    v_status := v_l.status;
    v_date := null;
    if v_reason is null or not exists (select 1 from public.lead_lost_reasons where id = v_reason and is_active) then
      raise exception 'LEAD_LOST_REASON';
    end if;
  end if;

  insert into public.lead_follow_ups (lead_id, method, reached, comment, status_before, status_after, next_follow_up, lost_reason_id, created_by)
  values (v_l.id, v_method, v_reached, v_comment, v_l.status, v_status, v_date, v_reason, v_me)
  returning id into v_id;

  if v_action = 'continue' then
    update public.leads set status = v_status, next_follow_up = v_date, last_activity_at = now(), updated_by = v_me where id = v_l.id;
  else
    update public.leads set outcome = 'lost', lost_reason_id = v_reason, lost_at = now(), lost_by = v_me, last_activity_at = now(), updated_by = v_me
     where id = v_l.id;
  end if;

  insert into public.lead_events (lead_id, action, details, actor_id)
    values (v_l.id, 'follow_up', jsonb_build_object('follow_up_id', v_id, 'method', v_method, 'reached', v_reached), v_me);
  if v_status <> v_l.status then
    insert into public.lead_events (lead_id, action, details, actor_id)
      values (v_l.id, 'status_changed', jsonb_build_object('from', v_l.status, 'to', v_status), v_me);
  end if;
  if v_action = 'lost' then
    insert into public.lead_events (lead_id, action, details, actor_id)
      values (v_l.id, 'lost', jsonb_build_object('reason', (select name from public.lead_lost_reasons where id = v_reason)), v_me);
  end if;
  perform app.log_activity('lead.follow_up', 'leads', v_l.id, jsonb_build_object('action', v_action, 'method', v_method, 'reached', v_reached));
  return jsonb_build_object('status', 'ok', 'lead_id', v_l.id, 'outcome', case when v_action = 'lost' then 'lost' else 'open' end);
end;
$$;

-- ---------------------------------------------------------------------------
-- Move a lead to another agent
-- ---------------------------------------------------------------------------
-- People an open lead may be moved to: active, able to register leads, not the current agent, not Super Admin;
-- Team Leader: their team (incl. themselves); Super Admin: anyone of the lead's city.
create or replace function app.lead_assignable(p_lead public.leads, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user is distinct from p_lead.agent_id
     and app.user_holds(p_user, 'leads.create')
     and not app.is_super_admin(p_user)
     and exists (select 1 from public.user_profiles u where u.id = p_user and u.is_active and u.city_id = p_lead.city_id)
     and case app.permission_scope('leads.update')
           when 'all' then true
           when 'team' then app.in_scope('leads.update', p_user)
           else false end
$$;
revoke all on function app.lead_assignable(public.leads, uuid) from public, anon;

create or replace function public.lead_assignable_agents(p_lead uuid)
returns table (id uuid, full_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_l public.leads;
begin
  if not app.is_active_user() or coalesce(app.permission_scope('leads.update'), 'own') not in ('team', 'all') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select * into v_l from public.leads where id = p_lead;
  if not found or not app.in_scope('leads.update', v_l.agent_id) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
    select u.id, u.full_name from public.user_profiles u
    where u.is_active and u.city_id = v_l.city_id and app.lead_assignable(v_l, u.id)
    order by u.full_name;
end;
$$;

create or replace function public.lead_reassign(p_lead uuid, p_agent uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_l public.leads;
begin
  if not app.is_active_user() or coalesce(app.permission_scope('leads.update'), 'own') not in ('team', 'all') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select * into v_l from public.leads where id = p_lead for update;
  if not found or not app.in_scope('leads.update', v_l.agent_id) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if v_l.outcome <> 'open' then raise exception 'LEAD_CLOSED'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'LEAD_REASON'; end if;
  if p_agent is null or not app.lead_assignable(v_l, p_agent) then raise exception 'LEAD_AGENT'; end if;

  update public.leads set agent_id = p_agent, last_activity_at = now(), updated_by = v_me where id = v_l.id;
  insert into public.lead_events (lead_id, action, details, actor_id)
    values (v_l.id, 'reassigned', jsonb_build_object('from', v_l.agent_id, 'to', p_agent, 'reason', btrim(p_reason),
            'from_name', (select full_name from public.user_profiles where id = v_l.agent_id),
            'to_name', (select full_name from public.user_profiles where id = p_agent)), v_me);
  perform app.notify(p_agent, 'lead_assigned', 'leads', v_l.id,
    jsonb_build_object('lead_no', app.lead_number(v_l.lead_no), 'customer', v_l.full_name));
  perform app.log_activity('lead.reassign', 'leads', v_l.id, jsonb_build_object('from', v_l.agent_id, 'to', p_agent, 'reason', btrim(p_reason)));
end;
$$;

-- ---------------------------------------------------------------------------
-- Reopen a Lost lead
-- ---------------------------------------------------------------------------
-- p: { reason, status, next_follow_up }. Team Leader (team) or Super Admin; the phone must not have another open lead.
create or replace function public.lead_reopen(p_lead uuid, p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_l public.leads;
  v_reason text := btrim(coalesce(p ->> 'reason', ''));
  v_status text := p ->> 'status';
  v_date date;
  v_err text;
begin
  if not app.is_active_user() or coalesce(app.permission_scope('leads.update'), 'own') not in ('team', 'all') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select * into v_l from public.leads where id = p_lead for update;
  if not found or not app.in_scope('leads.update', v_l.agent_id) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if v_l.outcome <> 'lost' then raise exception 'LEAD_NOT_LOST'; end if;
  if length(v_reason) < 5 then raise exception 'LEAD_REASON'; end if;
  if v_status is null or v_status not in ('hot', 'potential', 'cold') then raise exception 'LEAD_INVALID'; end if;
  begin
    v_date := nullif(p ->> 'next_follow_up', '')::date;
  exception when others then
    raise exception 'LEAD_INVALID';
  end;
  v_err := app.lead_follow_up_error(v_status, v_date);
  if v_err is not null then raise exception '%', v_err; end if;
  perform pg_advisory_xact_lock(hashtext('lead_phone:' || v_l.phone));
  if exists (select 1 from public.leads where phone = v_l.phone and outcome = 'open') then raise exception 'LEAD_PHONE_OPEN'; end if;

  update public.leads set outcome = 'open', lost_reason_id = null, lost_at = null, lost_by = null, status = v_status,
         next_follow_up = v_date, last_activity_at = now(), updated_by = v_me
   where id = v_l.id;
  insert into public.lead_events (lead_id, action, details, actor_id)
    values (v_l.id, 'reopened', jsonb_build_object('reason', v_reason, 'status', v_status), v_me);
  perform app.log_activity('lead.reopen', 'leads', v_l.id, jsonb_build_object('reason', v_reason));
end;
$$;

-- ---------------------------------------------------------------------------
-- Converted automatically when a sale is approved
-- ---------------------------------------------------------------------------
create or replace function app.lead_convert_from_sale()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text;
  v_at timestamptz := coalesce(new.approved_at, now());
  v_l public.leads;
begin
  if new.status <> 'approved' or (tg_op = 'UPDATE' and old.status = 'approved') then return null; end if;
  -- A lead problem must never stop a sale approval: anything unexpected is skipped (and the sale stays approved).
  begin
    select ci.value into v_phone from public.customer_identifiers ci
     where ci.customer_id = new.customer_id and ci.kind = 'phone' and ci.is_current and ci.released_at is null
     limit 1;
    if v_phone is null then return null; end if;
    select * into v_l from public.leads l
     where l.phone = v_phone and l.outcome in ('open', 'lost')
       and l.created_at <= v_at and l.created_at >= v_at - make_interval(days => app.lead_setting('lead_conversion_days', 90))
     order by (l.outcome = 'open') desc, l.created_at desc
     limit 1
     for update;
    if not found then return null; end if;
    update public.leads set outcome = 'converted', converted_sale_id = new.id, converted_at = v_at,
           lost_reason_id = null, lost_at = null, lost_by = null, last_activity_at = now()
     where id = v_l.id;
    insert into public.lead_events (lead_id, action, details, actor_id)
      values (v_l.id, 'converted', jsonb_build_object('sale_id', new.id, 'was', v_l.outcome),
              coalesce(auth.uid(), new.approved_by, v_l.agent_id));
    insert into public.notifications (user_id, kind, entity_type, entity_id, data)
      values (v_l.agent_id, 'lead_converted', 'leads', v_l.id,
              jsonb_build_object('lead_no', app.lead_number(v_l.lead_no), 'customer', v_l.full_name));
  exception when others then
    raise warning 'lead conversion skipped for sale %: %', new.id, sqlerrm;
  end;
  return null;
end;
$$;
revoke all on function app.lead_convert_from_sale() from public, anon;
create trigger sales_lead_conversion after insert or update of status on public.sales
  for each row execute function app.lead_convert_from_sale();

-- ---------------------------------------------------------------------------
-- "Follow-up due today" messages, made when the agent opens the app (one per lead per day)
-- ---------------------------------------------------------------------------
create or replace function public.lead_reminders_for_me()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
  v_n int := 0;
  r record;
begin
  if not app.is_active_user() or not app.has_permission('leads.create') then return 0; end if;
  for r in
    select l.id, l.lead_no, l.full_name from public.leads l
    where l.agent_id = v_me and l.outcome = 'open' and l.next_follow_up = v_today
      and not exists (select 1 from public.notifications n
                      where n.user_id = v_me and n.kind = 'lead_follow_up_due' and n.entity_id = l.id
                        and (n.created_at at time zone 'Africa/Mogadishu')::date = v_today)
  loop
    perform pg_advisory_xact_lock(hashtext('lead_reminder:' || r.id || ':' || v_today));
    if not exists (select 1 from public.notifications n
                   where n.user_id = v_me and n.kind = 'lead_follow_up_due' and n.entity_id = r.id
                     and (n.created_at at time zone 'Africa/Mogadishu')::date = v_today) then
      perform app.notify(v_me, 'lead_follow_up_due', 'leads', r.id,
        jsonb_build_object('lead_no', app.lead_number(r.lead_no), 'customer', r.full_name));
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reading: the overview gains outcome, No activity and Converted; one lead gains its follow-ups and actions
-- ---------------------------------------------------------------------------
-- Filters: as L1 plus outcome ('open' default · 'converted' · 'lost' · 'all') and stale ('1' = No activity only).
-- Counts use every filter except status, outcome and stale: open leads by status, due today, overdue, No activity, and
-- Converted (any time).
create or replace function public.leads_overview(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
  v_stale timestamptz := now() - make_interval(days => app.lead_setting('lead_stale_days', 60));
  v_status text := nullif(p ->> 'status', '');
  v_outcome text := coalesce(nullif(p ->> 'outcome', ''), 'open');
  v_only_stale boolean := coalesce(p ->> 'stale', '') = '1';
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
  if v_outcome not in ('open', 'converted', 'lost', 'all') then raise exception 'LEAD_INVALID'; end if;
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
    select l.*, (l.outcome = 'open' and l.last_activity_at < v_stale) as stale from public.leads l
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
  picked as (
    select b.* from base b
    where (v_status is null or b.status = v_status)
      and (v_outcome = 'all' or b.outcome = v_outcome)
      and (not v_only_stale or b.stale)
  ),
  shown as (select * from picked order by created_at desc limit 500)
  select jsonb_build_object(
    'counts', jsonb_build_object(
      'total', (select count(*) from base where outcome = 'open'),
      'hot', (select count(*) from base where outcome = 'open' and status = 'hot'),
      'potential', (select count(*) from base where outcome = 'open' and status = 'potential'),
      'cold', (select count(*) from base where outcome = 'open' and status = 'cold'),
      'due_today', (select count(*) from base where outcome = 'open' and next_follow_up = v_today),
      'overdue', (select count(*) from base where outcome = 'open' and next_follow_up < v_today),
      'stale', (select count(*) from base where stale),
      'converted', (select count(*) from base where outcome = 'converted')),
    'shown_total', (select count(*) from picked),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'lead_no', app.lead_number(s.lead_no), 'full_name', s.full_name, 'business_name', s.business_name,
        'customer_kind', s.customer_kind, 'phone', s.phone, 'service', coalesce(pr.code, s.service_other), 'is_other', s.product_id is null,
        'status', s.status, 'outcome', s.outcome, 'next_follow_up', s.next_follow_up, 'branch', b.name, 'city', c.name,
        'agent', u.full_name, 'existing_customer', s.existing_customer_id is not null, 'created_at', s.created_at, 'stale', s.stale)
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

create or replace function public.lead_get(p_lead uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_l public.leads;
  v_wide boolean := coalesce(app.permission_scope('leads.update'), 'own') in ('team', 'all');
  v_may boolean;
begin
  if not app.is_active_user() or not app.has_permission('leads.read') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select * into v_l from public.leads where id = p_lead;
  if not found or not app.in_scope('leads.read', v_l.agent_id) then return null; end if;
  v_may := app.has_permission('leads.update') and app.in_scope('leads.update', v_l.agent_id);
  return (
    select jsonb_build_object(
      'id', v_l.id, 'lead_no', app.lead_number(v_l.lead_no), 'customer_kind', v_l.customer_kind, 'full_name', v_l.full_name,
      'business_name', v_l.business_name, 'phone', v_l.phone, 'product_id', v_l.product_id, 'service', coalesce(pr.code, v_l.service_other),
      'service_other', v_l.service_other, 'city_id', v_l.city_id, 'city', c.name, 'branch_id', v_l.branch_id, 'branch', b.name,
      'district_id', v_l.district_id, 'district', d.name, 'area', v_l.area, 'status', v_l.status, 'outcome', v_l.outcome,
      'next_follow_up', v_l.next_follow_up, 'notes', v_l.notes, 'existing_customer', v_l.existing_customer_id is not null,
      'agent_id', v_l.agent_id, 'agent', u.full_name, 'created_at', v_l.created_at, 'last_activity_at', v_l.last_activity_at,
      'stale', v_l.outcome = 'open' and v_l.last_activity_at < now() - make_interval(days => app.lead_setting('lead_stale_days', 60)),
      'lost_reason', (select name from public.lead_lost_reasons where id = v_l.lost_reason_id), 'lost_at', v_l.lost_at,
      'converted_sale_id', v_l.converted_sale_id, 'converted_at', v_l.converted_at,
      'can_edit', v_l.outcome = 'open' and v_may,
      'can_follow_up', v_l.outcome = 'open' and v_may and not app.is_super_admin(auth.uid()),
      'can_reassign', v_l.outcome = 'open' and v_may and v_wide,
      'can_reopen', v_l.outcome = 'lost' and v_may and v_wide,
      'events', coalesce((
        select jsonb_agg(jsonb_build_object('action', e.action, 'details', e.details, 'actor', a.full_name, 'occurred_at', e.occurred_at,
                                            'follow_up', case when f.id is null then null else jsonb_build_object(
                                              'method', f.method, 'reached', f.reached, 'comment', f.comment,
                                              'next_follow_up', f.next_follow_up, 'status_after', f.status_after) end)
                         order by e.occurred_at desc, e.id)
        from public.lead_events e
        left join public.user_profiles a on a.id = e.actor_id
        left join public.lead_follow_ups f on e.action = 'follow_up' and f.id = (e.details ->> 'follow_up_id')::uuid
        where e.lead_id = v_l.id), '[]'::jsonb))
    from public.cities c, public.branches b, public.districts d, public.user_profiles u
    left join public.products pr on pr.id = v_l.product_id
    where c.id = v_l.city_id and b.id = v_l.branch_id and d.id = v_l.district_id and u.id = v_l.agent_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke execute on function public.lead_follow_up(uuid, jsonb), public.lead_assignable_agents(uuid), public.lead_reassign(uuid, uuid, text),
  public.lead_reopen(uuid, jsonb), public.lead_reminders_for_me() from public, anon, authenticated, service_role;
grant execute on function public.lead_follow_up(uuid, jsonb), public.lead_assignable_agents(uuid), public.lead_reassign(uuid, uuid, text),
  public.lead_reopen(uuid, jsonb), public.lead_reminders_for_me() to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261226090000', 'lead_follow_ups');

-- ================================ 20261227090000_lead_dashboard ================================
-- Lead Management L3 — Branch Manager, Marketing Manager and the Lead Dashboard (owner "Agree, build L3",
-- 13 Dec 2026; D-59, T-61).
--  * Branch Manager (the voucher role, one branch): read-only access to the leads whose branch is their branch — list,
--    lead page with its timeline, dashboard — with phones masked (063 ••• 3456). Branch Staff: no lead access.
--  * Marketing Manager (new role): read-only, nationwide, full phone numbers (downloads come with the L4 report).
--  * Lead Dashboard: Team Leader (team), Branch Manager (branch), Marketing Manager and Super Admin (all). Leads
--    registered in the chosen month or year; Conversion % = converted ÷ registered.
--  Branch Managers read leads only through these functions (never the table directly), so the phone stays masked.

-- ---------------------------------------------------------------------------
-- Role and permissions
-- ---------------------------------------------------------------------------
insert into public.roles (key, name, description, sort_order) values
  ('marketing_manager', 'Marketing Manager', 'Reads every lead and the lead reports nationwide, with full phone numbers. Read-only.', 10)
on conflict (key) do nothing;

insert into public.permissions (key, module, description, sort_order) values
  ('leads.dashboard',   'leads', 'View the Lead Dashboard', 183),
  ('leads.read_branch', 'leads', 'View the leads of their own branch (read-only, phones masked)', 184)
on conflict (key) do nothing;

insert into public.role_permissions (role_key, permission_key, scope) values
  ('super_admin',       'leads.dashboard',   'all'),
  ('super_admin',       'leads.read_branch', 'all'),   -- every permission (matrix rule)
  ('team_leader',       'leads.dashboard',   'team'),
  ('branch_manager',    'leads.read',        'own'),
  ('branch_manager',    'leads.read_branch', 'own'),
  ('branch_manager',    'leads.dashboard',   'own'),
  ('marketing_manager', 'leads.read',        'all'),
  ('marketing_manager', 'leads.dashboard',   'all')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Who may see a lead, and its phone
-- ---------------------------------------------------------------------------
-- The caller's lead scope (agent own · Team Leader team · Marketing / Super Admin all) or, for a Branch Manager, the
-- leads whose branch is their own branch.
create or replace function app.lead_visible(p_agent uuid, p_branch uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_active_user() and app.has_permission('leads.read') and (
    app.in_scope('leads.read', p_agent)
    or (app.has_permission('leads.read_branch') and p_branch is not null and p_branch = app.my_branch()))
$$;

-- Full phone for whoever sees the lead through their scope (its agent, their Team Leader, Marketing, Super Admin);
-- masked for a Branch Manager seeing it through the branch.
create or replace function app.lead_phone_shown(p_agent uuid, p_phone text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case when app.in_scope('leads.read', p_agent) then p_phone else app.voucher_phone_masked(p_phone) end
$$;
revoke all on function app.lead_visible(uuid, uuid), app.lead_phone_shown(uuid, text) from public, anon;

-- ---------------------------------------------------------------------------
-- The list, one lead and the people filter now include the Branch Manager's branch
-- ---------------------------------------------------------------------------
create or replace function public.leads_overview(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
  v_stale timestamptz := now() - make_interval(days => app.lead_setting('lead_stale_days', 60));
  v_status text := nullif(p ->> 'status', '');
  v_outcome text := coalesce(nullif(p ->> 'outcome', ''), 'open');
  v_only_stale boolean := coalesce(p ->> 'stale', '') = '1';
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
  if v_outcome not in ('open', 'converted', 'lost', 'all') then raise exception 'LEAD_INVALID'; end if;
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
    select l.*, (l.outcome = 'open' and l.last_activity_at < v_stale) as stale from public.leads l
    where app.lead_visible(l.agent_id, l.branch_id)
      and (v_service is null or (v_service = 'other' and l.product_id is null) or l.product_id::text = v_service)
      and (v_branch is null or l.branch_id = v_branch)
      and (v_agent is null or l.agent_id = v_agent)
      and (v_city is null or l.city_id = v_city)
      and (v_q = '' or lower(l.full_name) like '%' || v_q || '%' or lower(coalesce(l.business_name, '')) like '%' || v_q || '%'
           or lower(app.lead_number(l.lead_no)) = v_q
           -- Phone search only where the caller sees the full number.
           or (length(v_digits) >= 4 and app.in_scope('leads.read', l.agent_id) and l.phone like '%' || v_digits || '%')
           or (length(v_digits) >= 4 and v_digits like '0%' and app.in_scope('leads.read', l.agent_id) and l.phone like '%' || substr(v_digits, 2) || '%'))
  ),
  picked as (
    select b.* from base b
    where (v_status is null or b.status = v_status)
      and (v_outcome = 'all' or b.outcome = v_outcome)
      and (not v_only_stale or b.stale)
  ),
  shown as (select * from picked order by created_at desc limit 500)
  select jsonb_build_object(
    'counts', jsonb_build_object(
      'total', (select count(*) from base where outcome = 'open'),
      'hot', (select count(*) from base where outcome = 'open' and status = 'hot'),
      'potential', (select count(*) from base where outcome = 'open' and status = 'potential'),
      'cold', (select count(*) from base where outcome = 'open' and status = 'cold'),
      'due_today', (select count(*) from base where outcome = 'open' and next_follow_up = v_today),
      'overdue', (select count(*) from base where outcome = 'open' and next_follow_up < v_today),
      'stale', (select count(*) from base where stale),
      'converted', (select count(*) from base where outcome = 'converted')),
    'shown_total', (select count(*) from picked),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'lead_no', app.lead_number(s.lead_no), 'full_name', s.full_name, 'business_name', s.business_name,
        'customer_kind', s.customer_kind, 'phone', app.lead_phone_shown(s.agent_id, s.phone), 'service', coalesce(pr.code, s.service_other),
        'is_other', s.product_id is null, 'status', s.status, 'outcome', s.outcome, 'next_follow_up', s.next_follow_up, 'branch', b.name,
        'city', c.name, 'agent', u.full_name, 'existing_customer', s.existing_customer_id is not null, 'created_at', s.created_at, 'stale', s.stale)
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

create or replace function public.lead_get(p_lead uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_l public.leads;
  v_wide boolean := coalesce(app.permission_scope('leads.update'), 'own') in ('team', 'all');
  v_may boolean;
begin
  if not app.is_active_user() or not app.has_permission('leads.read') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select * into v_l from public.leads where id = p_lead;
  if not found or not app.lead_visible(v_l.agent_id, v_l.branch_id) then return null; end if;
  v_may := app.has_permission('leads.update') and app.in_scope('leads.update', v_l.agent_id);
  return (
    select jsonb_build_object(
      'id', v_l.id, 'lead_no', app.lead_number(v_l.lead_no), 'customer_kind', v_l.customer_kind, 'full_name', v_l.full_name,
      'business_name', v_l.business_name, 'phone', app.lead_phone_shown(v_l.agent_id, v_l.phone), 'product_id', v_l.product_id,
      'service', coalesce(pr.code, v_l.service_other), 'service_other', v_l.service_other, 'city_id', v_l.city_id, 'city', c.name,
      'branch_id', v_l.branch_id, 'branch', b.name, 'district_id', v_l.district_id, 'district', d.name, 'area', v_l.area,
      'status', v_l.status, 'outcome', v_l.outcome, 'next_follow_up', v_l.next_follow_up, 'notes', v_l.notes,
      'existing_customer', v_l.existing_customer_id is not null, 'agent_id', v_l.agent_id, 'agent', u.full_name,
      'created_at', v_l.created_at, 'last_activity_at', v_l.last_activity_at,
      'stale', v_l.outcome = 'open' and v_l.last_activity_at < now() - make_interval(days => app.lead_setting('lead_stale_days', 60)),
      'lost_reason', (select name from public.lead_lost_reasons where id = v_l.lost_reason_id), 'lost_at', v_l.lost_at,
      'converted_sale_id', v_l.converted_sale_id, 'converted_at', v_l.converted_at,
      'can_edit', v_l.outcome = 'open' and v_may,
      'can_follow_up', v_l.outcome = 'open' and v_may and not app.is_super_admin(auth.uid()),
      'can_reassign', v_l.outcome = 'open' and v_may and v_wide,
      'can_reopen', v_l.outcome = 'lost' and v_may and v_wide,
      'events', coalesce((
        select jsonb_agg(jsonb_build_object('action', e.action, 'details', e.details, 'actor', a.full_name, 'occurred_at', e.occurred_at,
                                            'follow_up', case when f.id is null then null else jsonb_build_object(
                                              'method', f.method, 'reached', f.reached, 'comment', f.comment,
                                              'next_follow_up', f.next_follow_up, 'status_after', f.status_after) end)
                         order by e.occurred_at desc, e.id)
        from public.lead_events e
        left join public.user_profiles a on a.id = e.actor_id
        left join public.lead_follow_ups f on e.action = 'follow_up' and f.id = (e.details ->> 'follow_up_id')::uuid
        where e.lead_id = v_l.id), '[]'::jsonb))
    from public.cities c, public.branches b, public.districts d, public.user_profiles u
    left join public.products pr on pr.id = v_l.product_id
    where c.id = v_l.city_id and b.id = v_l.branch_id and d.id = v_l.district_id and u.id = v_l.agent_id);
end;
$$;

create or replace function public.lead_people()
returns table (id uuid, full_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct u.id, u.full_name from public.leads l join public.user_profiles u on u.id = l.agent_id
  where app.lead_visible(l.agent_id, l.branch_id)
  order by u.full_name
$$;

-- ---------------------------------------------------------------------------
-- Lead Dashboard
-- ---------------------------------------------------------------------------
-- p: { period: 'YYYY-MM' | 'YYYY', city_id, branch_id, agent_id, service }. Leads registered in the period (East
-- Africa Time) that the caller may see. Overdue / due today / No activity describe those leads today.
create or replace function public.lead_dashboard(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
  v_stale timestamptz := now() - make_interval(days => app.lead_setting('lead_stale_days', 60));
  v_period text := coalesce(p ->> 'period', '');
  v_year boolean;
  v_from date;
  v_to date;
  v_service text := nullif(p ->> 'service', '');
  v_branch uuid;
  v_agent uuid;
  v_city uuid;
  v_out jsonb;
begin
  if not app.is_active_user() or not app.has_permission('leads.dashboard') or not app.has_permission('leads.read') then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  begin
    if v_period ~ '^\d{4}$' then
      v_year := true;
      v_from := make_date(v_period::int, 1, 1);
      v_to := make_date(v_period::int, 12, 31);
    elsif v_period ~ '^\d{4}-\d{2}$' then
      v_year := false;
      v_from := (v_period || '-01')::date;
      v_to := (v_from + interval '1 month' - interval '1 day')::date;
    else
      raise exception 'LEAD_INVALID';
    end if;
    v_branch := nullif(p ->> 'branch_id', '')::uuid;
    v_agent := nullif(p ->> 'agent_id', '')::uuid;
    v_city := nullif(p ->> 'city_id', '')::uuid;
    if v_service is not null and v_service <> 'other' then perform v_service::uuid; end if;
  exception when others then
    raise exception 'LEAD_INVALID';
  end;

  with base as (
    select l.*, (l.created_at at time zone 'Africa/Mogadishu')::date as day,
           (l.outcome = 'open' and l.last_activity_at < v_stale) as stale,
           (l.outcome = 'open' and l.next_follow_up < v_today) as overdue
    from public.leads l
    where app.lead_visible(l.agent_id, l.branch_id)
      and (l.created_at at time zone 'Africa/Mogadishu')::date between v_from and v_to
      and (v_service is null or (v_service = 'other' and l.product_id is null) or l.product_id::text = v_service)
      and (v_branch is null or l.branch_id = v_branch)
      and (v_agent is null or l.agent_id = v_agent)
      and (v_city is null or l.city_id = v_city)
  ),
  perf as (
    -- One row per group: leads, Hot, converted, overdue.
    select 'agent' as dim, b.agent_id::text as key, count(*)::int as leads, (count(*) filter (where b.status = 'hot'))::int as hot,
           (count(*) filter (where b.outcome = 'converted'))::int as converted, (count(*) filter (where b.overdue))::int as overdue
    from base b group by b.agent_id
    union all
    select 'branch', b.branch_id::text, count(*)::int, (count(*) filter (where b.status = 'hot'))::int,
           (count(*) filter (where b.outcome = 'converted'))::int, (count(*) filter (where b.overdue))::int
    from base b group by b.branch_id
    union all
    select 'city', b.city_id::text, count(*)::int, (count(*) filter (where b.status = 'hot'))::int,
           (count(*) filter (where b.outcome = 'converted'))::int, (count(*) filter (where b.overdue))::int
    from base b group by b.city_id
  )
  select jsonb_build_object(
    'from', v_from, 'to', v_to, 'year', v_year,
    'tiles', jsonb_build_object(
      'total', (select count(*) from base),
      'hot', (select count(*) from base where status = 'hot'),
      'potential', (select count(*) from base where status = 'potential'),
      'cold', (select count(*) from base where status = 'cold'),
      'converted', (select count(*) from base where outcome = 'converted'),
      'lost', (select count(*) from base where outcome = 'lost'),
      'open', (select count(*) from base where outcome = 'open'),
      'due_today', (select count(*) from base where outcome = 'open' and next_follow_up = v_today),
      'overdue', (select count(*) from base where overdue),
      'stale', (select count(*) from base where stale)),
    'services', coalesce((
      select jsonb_agg(jsonb_build_object('label', x.label, 'n', x.n, 'other', x.other) order by x.other, x.sort, x.label)
      from (select coalesce(pr.code, 'other') as label, pr.product_id is null as other, coalesce(pr.sort_order, 999) as sort, count(*)::int as n
            from base b left join (select id as product_id, code, sort_order from public.products) pr on pr.product_id = b.product_id
            group by 1, 2, 3) x), '[]'::jsonb),
    'trend', coalesce((
      select jsonb_agg(jsonb_build_object('key', x.k, 'n', x.n) order by x.k)
      from (select case when v_year then to_char(b.day, 'YYYY-MM') else to_char(b.day, 'YYYY-MM-DD') end as k, count(*)::int as n
            from base b group by 1) x), '[]'::jsonb),
    'agents', coalesce((
      select jsonb_agg(jsonb_build_object('name', u.full_name, 'team', tm.name, 'leads', pf.leads, 'hot', pf.hot, 'converted', pf.converted,
                                          'overdue', pf.overdue) order by pf.leads desc, u.full_name)
      from perf pf join public.user_profiles u on u.id = pf.key::uuid
      left join lateral (select t.name from public.team_members m join public.teams t on t.id = m.team_id
                         where m.user_id = u.id order by t.name limit 1) tm on true
      where pf.dim = 'agent'), '[]'::jsonb),
    'branches', coalesce((
      select jsonb_agg(jsonb_build_object('name', br.name, 'city', c.name, 'leads', pf.leads, 'hot', pf.hot, 'converted', pf.converted,
                                          'overdue', pf.overdue) order by pf.leads desc, br.name)
      from perf pf join public.branches br on br.id = pf.key::uuid join public.cities c on c.id = br.city_id
      where pf.dim = 'branch'), '[]'::jsonb),
    'cities', coalesce((
      select jsonb_agg(jsonb_build_object('name', c.name, 'leads', pf.leads, 'hot', pf.hot, 'converted', pf.converted,
                                          'overdue', pf.overdue) order by pf.leads desc, c.name)
      from perf pf join public.cities c on c.id = pf.key::uuid
      where pf.dim = 'city'), '[]'::jsonb),
    'lost_reasons', coalesce((
      select jsonb_agg(jsonb_build_object('reason', x.name, 'n', x.n) order by x.n desc, x.name)
      from (select r.name, count(*)::int as n from base b join public.lead_lost_reasons r on r.id = b.lost_reason_id
            where b.outcome = 'lost' group by r.name) x), '[]'::jsonb))
  into v_out;
  return v_out;
end;
$$;

revoke execute on function public.lead_dashboard(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.lead_dashboard(jsonb) to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261227090000', 'lead_dashboard');

-- ================================ 20261228090000_lead_report ================================
-- Lead Management L4 — the Leads report (owner "Agree, build L4", 13 Dec 2026; D-59, T-62).
--  * Reports → Leads: leads registered in the report period (East Africa Time), filtered by city, branch, agent,
--    service and outcome. Totals grouped by agent, team, branch, city, service, day or month; one row per lead; and
--    every follow-up of those leads (Excel only). Excel / CSV / PDF downloads are written to the Export Log.
--  * Who: Marketing Manager and Super Admin (every lead, full phones), Team Leader (their team, full phones), Branch
--    Manager (their branch, phones masked — L4 answer a). Sales Agents: no report.
--  * The Marketing Manager and the Branch Manager get "View reports" and "Export reports"; the other reports stay
--    closed to them because each needs its own data permission (sales, stock, audit, surveys, vouchers, leave).
--  Visibility and phone masking reuse app.lead_visible and app.lead_phone_shown (L3), so the report never shows more
--  than the Leads list.

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------
insert into public.role_permissions (role_key, permission_key, scope) values
  ('marketing_manager', 'reports.read',   'all'),
  ('marketing_manager', 'reports.export', 'all'),
  ('branch_manager',    'reports.read',   'own'),
  ('branch_manager',    'reports.export', 'own')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- The report in the catalogue and the Export Log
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
    when 'vouchers' then coalesce(app.permission_scope('vouchers.read'), 'own') <> 'own'
    -- Leads (L4): more than one's own leads — Team Leader, Marketing, Super Admin — or a Branch Manager's branch.
    when 'leads' then app.has_permission('leads.read')
                      and (coalesce(app.permission_scope('leads.read'), 'own') <> 'own' or app.has_permission('leads.read_branch'))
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
  from unnest(array['sales', 'classification', 'agents', 'free_month', 'refunds', 'follow_up', 'stock', 'audit', 'leave', 'surveys', 'vouchers',
                    'leads', 'export_log']) r
  where app.report_allowed(r)
$$;

alter table public.export_log drop constraint export_log_report_check;
alter table public.export_log add constraint export_log_report_check check (report in (
  'sales', 'classification', 'agents', 'audit', 'refunds', 'stock', 'follow_up', 'free_month', 'export_log', 'payroll', 'payslip', 'leave',
  'survey_submissions', 'survey_leads', 'surveys', 'vouchers', 'voucher_redemptions', 'leads'));

-- ---------------------------------------------------------------------------
-- The leads behind the report
-- ---------------------------------------------------------------------------
-- Leads the caller may see, registered in the period, with the filters. p: the report period (app.report_period),
-- city_id, branch_id, agent_id, service (a product id or 'other'), status = the outcome (open · converted · lost).
create or replace function app.lead_report_facts(p jsonb)
returns table (lead_id uuid, agent_id uuid, branch_id uuid, city_id uuid, product_id uuid, status text, outcome text, day date,
               due_today boolean, overdue boolean, stale boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
  v_stale timestamptz := now() - make_interval(days => app.lead_setting('lead_stale_days', 60));
  v_from date;
  v_to date;
  v_city uuid;
  v_branch uuid;
  v_agent uuid;
  v_service text := nullif(p ->> 'service', '');
  v_outcome text := nullif(p ->> 'status', '');
begin
  perform app.require_report('leads');
  select r.from_date, r.to_date into v_from, v_to from app.report_period(p) r;
  begin
    v_city := nullif(p ->> 'city_id', '')::uuid;
    v_branch := nullif(p ->> 'branch_id', '')::uuid;
    v_agent := nullif(p ->> 'agent_id', '')::uuid;
    if v_service is not null and v_service <> 'other' then perform v_service::uuid; end if;
  exception when others then
    raise exception 'LEAD_INVALID';
  end;
  if v_outcome is not null and v_outcome not in ('open', 'converted', 'lost') then raise exception 'LEAD_INVALID'; end if;

  return query
    select l.id, l.agent_id, l.branch_id, l.city_id, l.product_id, l.status, l.outcome,
           (l.created_at at time zone 'Africa/Mogadishu')::date,
           (l.outcome = 'open' and l.next_follow_up = v_today),
           (l.outcome = 'open' and l.next_follow_up < v_today),
           (l.outcome = 'open' and l.last_activity_at < v_stale)
    from public.leads l
    where app.lead_visible(l.agent_id, l.branch_id)
      and (l.created_at at time zone 'Africa/Mogadishu')::date between v_from and v_to
      and (v_city is null or l.city_id = v_city)
      and (v_branch is null or l.branch_id = v_branch)
      and (v_agent is null or l.agent_id = v_agent)
      and (v_service is null or (v_service = 'other' and l.product_id is null) or l.product_id::text = v_service)
      and (v_outcome is null or l.outcome = v_outcome);
end;
$$;

-- The first team of a person (the same rule as the Lead Dashboard).
create or replace function app.lead_team_name(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select t.name from public.team_members m join public.teams t on t.id = m.team_id where m.user_id = p_user order by t.name limit 1
$$;

-- ---------------------------------------------------------------------------
-- Totals: one row per agent · team · branch · city · service · day · month, or the one 'total' row
-- ---------------------------------------------------------------------------
create or replace function public.report_leads(p jsonb, p_group text default 'total')
returns table (label text, detail text, sort_key text, leads int, hot int, potential int, cold int, open int, converted int, lost int,
               due_today int, overdue int, stale int)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_group not in ('agent', 'team', 'branch', 'city', 'service', 'day', 'month', 'total') then raise exception 'LEAD_INVALID'; end if;
  return query
    with f as (select * from app.lead_report_facts(p)),
    keyed as (
      select case p_group
               when 'agent' then f.agent_id::text
               when 'team' then app.lead_team_name(f.agent_id)
               when 'branch' then f.branch_id::text
               when 'city' then f.city_id::text
               when 'service' then f.product_id::text
               when 'day' then to_char(f.day, 'YYYY-MM-DD')
               when 'month' then to_char(f.day, 'YYYY-MM')
               else 'total' end as k, f.*
      from f
    ),
    g as (
      select k.k, count(*)::int as n, (count(*) filter (where k.status = 'hot'))::int as hot,
             (count(*) filter (where k.status = 'potential'))::int as potential, (count(*) filter (where k.status = 'cold'))::int as cold,
             (count(*) filter (where k.outcome = 'open'))::int as open, (count(*) filter (where k.outcome = 'converted'))::int as converted,
             (count(*) filter (where k.outcome = 'lost'))::int as lost, (count(*) filter (where k.due_today))::int as due_today,
             (count(*) filter (where k.overdue))::int as overdue, (count(*) filter (where k.stale))::int as stale
      from keyed k group by k.k
    )
    select case p_group
             when 'agent' then u.full_name
             when 'branch' then br.name
             when 'city' then c.name
             when 'service' then pr.code
             when 'total' then null
             else g.k end,
           case p_group
             when 'agent' then app.lead_team_name(u.id)
             when 'branch' then bc.name
             else null end,
           case p_group
             when 'day' then g.k
             when 'month' then g.k
             when 'service' then lpad(coalesce(pr.sort_order, 9999)::text, 6, '0')
             else lpad((999999 - g.n)::text, 6, '0') || coalesce(u.full_name, br.name, c.name, g.k, '~') end,
           g.n, g.hot, g.potential, g.cold, g.open, g.converted, g.lost, g.due_today, g.overdue, g.stale
    from g
    left join public.user_profiles u on p_group = 'agent' and u.id::text = g.k
    left join public.branches br on p_group = 'branch' and br.id::text = g.k
    left join public.cities bc on bc.id = br.city_id
    left join public.cities c on p_group = 'city' and c.id::text = g.k
    left join public.products pr on p_group = 'service' and pr.id::text = g.k
    order by 3, 1;
end;
$$;

-- ---------------------------------------------------------------------------
-- One row per lead (newest first). Phones: full in the caller's lead scope, masked for a Branch Manager.
-- ---------------------------------------------------------------------------
create or replace function public.report_lead_rows(p jsonb)
returns table (lead_no text, created_at timestamptz, full_name text, business_name text, phone text, customer_kind text,
               existing_customer boolean, service text, status text, outcome text, lost_reason text, lost_at timestamptz,
               converted_at timestamptz, sold_by text, sold_product text, next_follow_up date, overdue boolean,
               last_activity_at timestamptz, stale boolean, follow_ups int, agent text, team text, branch text, city text,
               district text, area text, notes text)
language sql
stable
security definer
set search_path = ''
as $$
  select app.lead_number(l.lead_no), l.created_at, l.full_name, l.business_name, app.lead_phone_shown(l.agent_id, l.phone), l.customer_kind,
         l.existing_customer_id is not null, coalesce(pr.code, l.service_other), l.status, l.outcome, lr.name, l.lost_at,
         l.converted_at, su.full_name, sp.code, l.next_follow_up, f.overdue, l.last_activity_at, f.stale,
         (select count(*)::int from public.lead_follow_ups x where x.lead_id = l.id), u.full_name, app.lead_team_name(l.agent_id),
         br.name, c.name, d.name, l.area, l.notes
  from app.lead_report_facts(p) f
  join public.leads l on l.id = f.lead_id
  join public.user_profiles u on u.id = l.agent_id
  join public.branches br on br.id = l.branch_id
  join public.cities c on c.id = l.city_id
  join public.districts d on d.id = l.district_id
  left join public.products pr on pr.id = l.product_id
  left join public.lead_lost_reasons lr on lr.id = l.lost_reason_id
  left join public.sales s on s.id = l.converted_sale_id
  left join public.user_profiles su on su.id = s.agent_id
  left join public.products sp on sp.id = s.product_id
  order by l.created_at desc, l.lead_no desc
$$;

-- ---------------------------------------------------------------------------
-- Every follow-up of those leads, oldest first per lead (the Excel "Follow-ups" sheet, L4 answer b)
-- ---------------------------------------------------------------------------
create or replace function public.report_lead_follow_ups(p jsonb)
returns table (lead_no text, full_name text, recorded_at timestamptz, method text, reached boolean, comment text,
               status_before text, status_after text, next_follow_up date, lost_reason text, recorded_by text, agent text)
language sql
stable
security definer
set search_path = ''
as $$
  select app.lead_number(l.lead_no), l.full_name, x.created_at, x.method, x.reached, x.comment, x.status_before, x.status_after,
         x.next_follow_up, lr.name, rb.full_name, u.full_name
  from app.lead_report_facts(p) f
  join public.leads l on l.id = f.lead_id
  join public.lead_follow_ups x on x.lead_id = l.id
  join public.user_profiles rb on rb.id = x.created_by
  join public.user_profiles u on u.id = l.agent_id
  left join public.lead_lost_reasons lr on lr.id = x.lost_reason_id
  order by l.created_at desc, l.lead_no desc, x.created_at
$$;

revoke all on function app.lead_report_facts(jsonb), app.lead_team_name(uuid) from public, anon;
revoke execute on function public.report_leads(jsonb, text), public.report_lead_rows(jsonb), public.report_lead_follow_ups(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.report_leads(jsonb, text), public.report_lead_rows(jsonb), public.report_lead_follow_ups(jsonb)
  to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261228090000', 'lead_report');

-- ================================ 20261229090000_whatsapp_foundation ================================
-- WhatsApp Customer Engagement W1 — the foundation (owner "Agree, build W1", 14 Dec 2026; D-60, T-63).
--  * Meta's official WhatsApp Cloud API (owner's choice over WhatsMate), a new number on the Cloud API only, no Meta
--    business verification yet. The Meta keys live ONLY in the server environment — never in this database.
--  * whatsapp_config      : one row — sending mode Off / Test (test numbers only) / Live, the test numbers, the support
--                           contact used in messages, and the last connection check (no secrets). Super Admin.
--  * whatsapp_api_log     : every call to Meta (time, operation, result, error type, Meta message id) — never keys or
--                           message text. Append-only.
--  * whatsapp_opt_outs    : numbers that must never get a campaign. Never deleted; removing one needs a reason.
--                           Follow-up Team / Marketing / Super Admin add; Marketing / Super Admin remove.
--  * whatsapp_consents    : "Customer agreed to receive WhatsApp messages" from New Sale, New Lead / Edit Lead and
--                           voucher hand-out. Append-only; the latest answer per phone counts, an opt-out always wins.

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------
insert into public.permissions (key, module, description, sort_order) values
  ('whatsapp.settings',        'whatsapp', 'Manage the WhatsApp connection, sending mode and test numbers', 190),
  ('whatsapp.optouts',         'whatsapp', 'View WhatsApp opt-outs and add one', 191),
  ('whatsapp.optouts_remove',  'whatsapp', 'Remove a WhatsApp opt-out (with a reason)', 192)
on conflict (key) do nothing;

insert into public.role_permissions (role_key, permission_key, scope) values
  ('super_admin',       'whatsapp.settings',       'all'),
  ('super_admin',       'whatsapp.optouts',        'all'),
  ('super_admin',       'whatsapp.optouts_remove', 'all'),
  ('marketing_manager', 'whatsapp.optouts',        'all'),
  ('marketing_manager', 'whatsapp.optouts_remove', 'all'),
  ('follow_up',         'whatsapp.optouts',        'all')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Settings (one row)
-- ---------------------------------------------------------------------------
create table public.whatsapp_config (
  id               boolean primary key default true check (id),
  mode             text not null default 'off' check (mode in ('off', 'test', 'live')),
  test_numbers     text[] not null default '{}' check (cardinality(test_numbers) <= 10),
  support_contact  text check (support_contact is null or length(btrim(support_contact)) between 3 and 80),
  last_check_at    timestamptz,
  last_check_ok    boolean,
  last_check       jsonb check (last_check is null or jsonb_typeof(last_check) = 'object'),
  last_ok_at       timestamptz,
  last_failed_at   timestamptz,
  updated_at       timestamptz not null default now(),
  updated_by       uuid
);
comment on table public.whatsapp_config is
  'WhatsApp settings (W1, D-60): sending mode, test numbers, support contact and the last connection check. No keys — those are in the server environment only.';
insert into public.whatsapp_config (id) values (true) on conflict do nothing;
create trigger whatsapp_config_touch before update on public.whatsapp_config for each row execute function app.touch_updated();
create trigger whatsapp_config_no_delete before delete on public.whatsapp_config for each row execute function app.prevent_change();

create table public.whatsapp_api_log (
  id              uuid primary key default gen_random_uuid(),
  occurred_at     timestamptz not null default now(),
  operation       text not null check (operation in ('connection_check', 'test_message')),
  ok              boolean not null,
  http_status     int,
  error_category  text check (error_category is null or error_category in (
                    'auth', 'rate_limit', 'invalid_number', 'template', 'recipient_not_allowed', 'policy', 'network', 'timeout',
                    'not_configured', 'provider', 'unknown')),
  error_code      text check (error_code is null or length(error_code) <= 20),
  meta_message_id text check (meta_message_id is null or length(meta_message_id) <= 200),
  details         jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  actor_id        uuid references public.user_profiles (id)
);
comment on table public.whatsapp_api_log is
  'Every call to Meta''s WhatsApp API (W1, D-60): what, when, result and error type. Never keys, tokens or message text. Append-only.';
create index whatsapp_api_log_time_idx on public.whatsapp_api_log (occurred_at desc);
create trigger whatsapp_api_log_append_only before update or delete on public.whatsapp_api_log for each row execute function app.prevent_change();
create trigger whatsapp_api_log_no_truncate before truncate on public.whatsapp_api_log for each statement execute function app.prevent_change();

-- ---------------------------------------------------------------------------
-- Opt-outs and consent
-- ---------------------------------------------------------------------------
create table public.whatsapp_opt_outs (
  id             uuid primary key default gen_random_uuid(),
  phone          text not null check (phone ~ '^\+252[1-9][0-9]{6,8}$'),
  reason         text not null check (reason in ('customer_asked', 'stop_reply', 'wrong_number', 'other')),
  note           text check (note is null or length(note) <= 300),
  added_by       uuid references public.user_profiles (id),
  added_at       timestamptz not null default now(),
  removed_at     timestamptz,
  removed_by     uuid references public.user_profiles (id),
  removed_reason text check (removed_reason is null or length(btrim(removed_reason)) between 5 and 300),
  constraint whatsapp_opt_outs_removed check ((removed_at is null) = (removed_by is null) and (removed_at is null) = (removed_reason is null)),
  constraint whatsapp_opt_outs_other_note check (reason <> 'other' or length(btrim(coalesce(note, ''))) >= 3)
);
comment on table public.whatsapp_opt_outs is
  'Numbers that must not get WhatsApp campaigns (W1, D-60). Never deleted; a removal keeps who, when and why. An opt-out always wins over consent.';
create unique index whatsapp_opt_outs_one_active on public.whatsapp_opt_outs (phone) where removed_at is null;
create trigger whatsapp_opt_outs_no_delete before delete on public.whatsapp_opt_outs for each row execute function app.prevent_change();
create trigger whatsapp_opt_outs_no_truncate before truncate on public.whatsapp_opt_outs for each statement execute function app.prevent_change();

create table public.whatsapp_consents (
  id          uuid primary key default gen_random_uuid(),
  phone       text not null check (phone ~ '^\+252[1-9][0-9]{6,8}$'),
  agreed      boolean not null,
  source_type text not null check (source_type in ('sale', 'lead', 'voucher')),
  source_id   uuid not null,
  recorded_by uuid not null references public.user_profiles (id),
  recorded_at timestamptz not null default now()
);
comment on table public.whatsapp_consents is
  'Answers to "Customer agreed to receive WhatsApp messages" (W1, D-60) from sales, leads and voucher hand-outs. Append-only; the latest answer per phone counts.';
create index whatsapp_consents_phone_idx on public.whatsapp_consents (phone, recorded_at desc);
create index whatsapp_consents_source_idx on public.whatsapp_consents (source_type, source_id, recorded_at desc);
-- A sale or a hand-out is answered once (for that phone); a lead can change its answer with Edit.
create unique index whatsapp_consents_once on public.whatsapp_consents (source_type, source_id, phone) where source_type in ('sale', 'voucher');
create trigger whatsapp_consents_append_only before update or delete on public.whatsapp_consents for each row execute function app.prevent_change();
create trigger whatsapp_consents_no_truncate before truncate on public.whatsapp_consents for each statement execute function app.prevent_change();

-- ---------------------------------------------------------------------------
-- Row Level Security: reads through policies, every change through the functions below
-- ---------------------------------------------------------------------------
alter table public.whatsapp_config enable row level security;
alter table public.whatsapp_api_log enable row level security;
alter table public.whatsapp_opt_outs enable row level security;
alter table public.whatsapp_consents enable row level security;
revoke all on public.whatsapp_config, public.whatsapp_api_log, public.whatsapp_opt_outs, public.whatsapp_consents from public, anon, authenticated;
grant select on public.whatsapp_config, public.whatsapp_api_log, public.whatsapp_opt_outs, public.whatsapp_consents to authenticated;

create policy whatsapp_config_read on public.whatsapp_config for select to authenticated
  using (app.is_active_user() and app.has_permission('whatsapp.settings'));
create policy whatsapp_api_log_read on public.whatsapp_api_log for select to authenticated
  using (app.is_active_user() and app.has_permission('whatsapp.settings'));
create policy whatsapp_opt_outs_read on public.whatsapp_opt_outs for select to authenticated
  using (app.is_active_user() and app.has_permission('whatsapp.optouts'));
create policy whatsapp_consents_read on public.whatsapp_consents for select to authenticated
  using (app.is_active_user() and app.has_permission('whatsapp.settings'));

select app.enable_change_log('public.whatsapp_config');
select app.enable_change_log('public.whatsapp_api_log');
select app.enable_change_log('public.whatsapp_opt_outs');
select app.enable_change_log('public.whatsapp_consents');

-- ---------------------------------------------------------------------------
-- Settings and the Meta call log (Super Admin)
-- ---------------------------------------------------------------------------
create or replace function app.require_whatsapp(p_permission text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_active_user() or not app.has_permission(p_permission) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
end;
$$;

-- Mode Off / Test / Live, up to 10 test numbers (063 / 065 numbers, stored +252…) and the support contact.
create or replace function public.whatsapp_config_save(p_mode text, p_test_numbers text[], p_support text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old public.whatsapp_config;
  v_numbers text[] := '{}';
  v_n text;
begin
  perform app.require_whatsapp('whatsapp.settings');
  if p_mode is null or p_mode not in ('off', 'test', 'live') then raise exception 'WA_MODE'; end if;
  if cardinality(coalesce(p_test_numbers, '{}')) > 10 then raise exception 'WA_TEST_NUMBERS'; end if;
  foreach v_n in array coalesce(p_test_numbers, '{}') loop
    if btrim(v_n) <> '' then
      v_n := app.customer_phone(v_n);   -- INVALID_PHONE / PHONE_PREFIX
      if not v_n = any (v_numbers) then v_numbers := v_numbers || v_n; end if;
    end if;
  end loop;
  if p_mode = 'test' and cardinality(v_numbers) = 0 then raise exception 'WA_TEST_NUMBERS'; end if;
  if p_support is not null and btrim(p_support) <> '' and length(btrim(p_support)) not between 3 and 80 then raise exception 'WA_SUPPORT'; end if;

  select * into v_old from public.whatsapp_config where id for update;
  update public.whatsapp_config
     set mode = p_mode, test_numbers = v_numbers, support_contact = nullif(btrim(coalesce(p_support, '')), ''), updated_by = auth.uid()
   where id;
  perform app.log_activity('whatsapp.settings', 'whatsapp_config', null,
    jsonb_build_object('mode_from', v_old.mode, 'mode_to', p_mode, 'test_numbers', cardinality(v_numbers)));
end;
$$;

-- One call to Meta (the app makes it on the server with the keys from the environment, then records it here).
-- A connection check also keeps its result (number, name, quality, limit — no secrets) on the settings row.
create or replace function public.whatsapp_log_call(p_operation text, p_ok boolean, p_http_status int, p_error_category text,
                                                     p_error_code text, p_message_id text, p_details jsonb, p_check jsonb default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform app.require_whatsapp('whatsapp.settings');
  if p_operation not in ('connection_check', 'test_message') or p_ok is null then raise exception 'WA_LOG_INVALID'; end if;
  insert into public.whatsapp_api_log (operation, ok, http_status, error_category, error_code, meta_message_id, details, actor_id)
  values (p_operation, p_ok, p_http_status, p_error_category, left(p_error_code, 20), left(p_message_id, 200),
          coalesce(p_details, '{}'::jsonb), auth.uid())
  returning id into v_id;
  update public.whatsapp_config
     set last_check_at = case when p_operation = 'connection_check' then now() else last_check_at end,
         last_check_ok = case when p_operation = 'connection_check' then p_ok else last_check_ok end,
         last_check    = case when p_operation = 'connection_check' and p_ok then coalesce(p_check, '{}'::jsonb) else last_check end,
         last_ok_at     = case when p_ok then now() else last_ok_at end,
         last_failed_at = case when p_ok then last_failed_at else now() end,
         updated_by = auth.uid()
   where id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Opt-outs
-- ---------------------------------------------------------------------------
create or replace function public.whatsapp_opt_out_add(p_phone text, p_reason text, p_note text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text;
  v_id uuid;
begin
  perform app.require_whatsapp('whatsapp.optouts');
  v_phone := app.customer_phone(p_phone);   -- INVALID_PHONE / PHONE_PREFIX
  -- STOP replies are added by the system (W6), not by hand.
  if p_reason is null or p_reason not in ('customer_asked', 'wrong_number', 'other') then raise exception 'WA_REASON'; end if;
  if p_reason = 'other' and length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'WA_NOTE'; end if;
  if length(coalesce(p_note, '')) > 300 then raise exception 'WA_NOTE'; end if;
  if exists (select 1 from public.whatsapp_opt_outs where phone = v_phone and removed_at is null) then raise exception 'WA_ALREADY_OPTED_OUT'; end if;
  insert into public.whatsapp_opt_outs (phone, reason, note, added_by)
  values (v_phone, p_reason, nullif(btrim(coalesce(p_note, '')), ''), auth.uid())
  returning id into v_id;
  perform app.log_activity('whatsapp.opt_out', 'whatsapp_opt_outs', v_id, jsonb_build_object('reason', p_reason));
  return v_id;
end;
$$;

create or replace function public.whatsapp_opt_out_remove(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_whatsapp('whatsapp.optouts_remove');
  if length(btrim(coalesce(p_reason, ''))) not between 5 and 300 then raise exception 'WA_REMOVE_REASON'; end if;
  update public.whatsapp_opt_outs set removed_at = now(), removed_by = auth.uid(), removed_reason = btrim(p_reason)
   where id = p_id and removed_at is null;
  if not found then raise exception 'WA_NOT_FOUND'; end if;
  perform app.log_activity('whatsapp.opt_out_removed', 'whatsapp_opt_outs', p_id, '{}'::jsonb);
end;
$$;

-- The Opt-outs page: newest first, active only or with the removed ones, search by number (4+ digits).
create or replace function public.whatsapp_opt_outs_list(p_q text default '', p_removed boolean default false)
returns table (id uuid, phone text, reason text, note text, added_by text, added_at timestamptz, removed_at timestamptz,
               removed_by text, removed_reason text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_digits text := regexp_replace(coalesce(p_q, ''), '\D', '', 'g');
begin
  perform app.require_whatsapp('whatsapp.optouts');
  if v_digits like '0%' then v_digits := substr(v_digits, 2); end if;
  return query
    select o.id, o.phone, o.reason, o.note, a.full_name, o.added_at, o.removed_at, r.full_name, o.removed_reason
    from public.whatsapp_opt_outs o
    left join public.user_profiles a on a.id = o.added_by
    left join public.user_profiles r on r.id = o.removed_by
    where (p_removed or o.removed_at is null)
      and (length(v_digits) < 4 or o.phone like '%' || v_digits || '%')
    order by coalesce(o.removed_at, o.added_at) desc
    limit 500;
end;
$$;

-- ---------------------------------------------------------------------------
-- Consent
-- ---------------------------------------------------------------------------
-- Record the answer for a sale (its seller, once), a lead (whoever may update it; only when the answer changes) or a
-- handed-out voucher (its agent, once per customer). The phone always comes from the record, never from the caller.
create or replace function public.whatsapp_consent_record(p_source text, p_id uuid, p_agreed boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text;
  v_last boolean;
begin
  if not app.is_active_user() or p_agreed is null then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if p_source = 'sale' then
    select ci.value into v_phone
    from public.sales s join public.customer_identifiers ci on ci.customer_id = s.customer_id and ci.kind = 'phone' and ci.is_current
    where s.id = p_id and s.agent_id = auth.uid();
  elsif p_source = 'lead' then
    select l.phone into v_phone from public.leads l
    where l.id = p_id and app.has_permission('leads.update') and app.in_scope('leads.update', l.agent_id);
  elsif p_source = 'voucher' then
    select v.customer_phone into v_phone from public.vouchers v
    where v.id = p_id and v.agent_id = auth.uid() and v.status in ('distributed', 'redeemed');
  end if;
  if v_phone is null then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;

  if p_source in ('sale', 'voucher') then
    if exists (select 1 from public.whatsapp_consents where source_type = p_source and source_id = p_id and phone = v_phone) then
      return false;   -- already answered (a retried save)
    end if;
  else
    select c.agreed into v_last from public.whatsapp_consents c
    where c.source_type = 'lead' and c.source_id = p_id and c.phone = v_phone order by c.recorded_at desc limit 1;
    if v_last is not distinct from p_agreed then return false; end if;
    if v_last is null and not p_agreed then return false; end if;   -- nothing to change on a lead never asked
  end if;
  insert into public.whatsapp_consents (phone, agreed, source_type, source_id, recorded_by)
  values (v_phone, p_agreed, p_source, p_id, auth.uid());
  return true;
end;
$$;

-- The answer kept for one sale / lead / voucher (shown on its page): true, false or null (not asked). Only for people
-- who may see that record.
create or replace function public.whatsapp_consent_get(p_source text, p_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_ok boolean := false;
  v_out boolean;
begin
  if not app.is_active_user() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if p_source = 'sale' then
    select app.in_scope('sales.read', s.agent_id) into v_ok from public.sales s where s.id = p_id;
  elsif p_source = 'lead' then
    select app.lead_visible(l.agent_id, l.branch_id) into v_ok from public.leads l where l.id = p_id;
  elsif p_source = 'voucher' then
    select v.agent_id = auth.uid() or coalesce(app.permission_scope('vouchers.read'), 'own') <> 'own' into v_ok
    from public.vouchers v where v.id = p_id;
  end if;
  if not coalesce(v_ok, false) then return null; end if;
  select c.agreed into v_out from public.whatsapp_consents c
  where c.source_type = p_source and c.source_id = p_id order by c.recorded_at desc limit 1;
  return v_out;
end;
$$;

-- The answers for many records of one kind at once (My Vouchers list): only records the caller may see.
create or replace function public.whatsapp_consents_for(p_source text, p_ids uuid[])
returns table (source_id uuid, agreed boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct on (c.source_id) c.source_id, c.agreed
  from public.whatsapp_consents c
  where app.is_active_user() and c.source_type = p_source and c.source_id = any (coalesce(p_ids, '{}'))
    and case p_source
          when 'sale' then exists (select 1 from public.sales s where s.id = c.source_id and app.in_scope('sales.read', s.agent_id))
          when 'lead' then exists (select 1 from public.leads l where l.id = c.source_id and app.lead_visible(l.agent_id, l.branch_id))
          when 'voucher' then exists (select 1 from public.vouchers v where v.id = c.source_id
                                     and (v.agent_id = auth.uid() or coalesce(app.permission_scope('vouchers.read'), 'own') <> 'own'))
          else false
        end
  order by c.source_id, c.recorded_at desc
$$;

-- What may be sent to a number (used by the audiences from W3): opted_out (always wins) · agreed · declined · unknown.
-- The latest answer for the number counts, whichever record it came from.
create or replace function app.whatsapp_consent_state(p_phone text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when exists (select 1 from public.whatsapp_opt_outs o where o.phone = p_phone and o.removed_at is null) then 'opted_out'
    else coalesce((select case when c.agreed then 'agreed' else 'declined' end from public.whatsapp_consents c
                   where c.phone = p_phone order by c.recorded_at desc limit 1), 'unknown')
  end
$$;

revoke all on function app.require_whatsapp(text), app.whatsapp_consent_state(text) from public, anon;
revoke execute on function public.whatsapp_config_save(text, text[], text), public.whatsapp_log_call(text, boolean, int, text, text, text, jsonb, jsonb),
  public.whatsapp_opt_out_add(text, text, text), public.whatsapp_opt_out_remove(uuid, text), public.whatsapp_opt_outs_list(text, boolean),
  public.whatsapp_consent_record(text, uuid, boolean), public.whatsapp_consent_get(text, uuid), public.whatsapp_consents_for(text, uuid[])
  from public, anon, authenticated, service_role;
grant execute on function public.whatsapp_config_save(text, text[], text), public.whatsapp_log_call(text, boolean, int, text, text, text, jsonb, jsonb),
  public.whatsapp_opt_out_add(text, text, text), public.whatsapp_opt_out_remove(uuid, text), public.whatsapp_opt_outs_list(text, boolean),
  public.whatsapp_consent_record(text, uuid, boolean), public.whatsapp_consent_get(text, uuid), public.whatsapp_consents_for(text, uuid[])
  to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261229090000', 'whatsapp_foundation');

-- ================================ 20261230090000_whatsapp_templates ================================
-- WhatsApp Customer Engagement W2 — message templates (owner "Agree, build W2", 14 Dec 2026; D-60, T-64).
--  * A business may only START a WhatsApp conversation with a template Meta approved first. Templates are written and
--    submitted in the system (W2 answer a); Meta's review status is kept here (Draft · Waiting for Meta · Approved ·
--    Rejected · Paused · Disabled).
--  * Each template belongs to one audience group (Expired customers · Survey respondents · Leads · Vouchers, or All with
--    the shared variables only — answer f), optionally one city or one survey; language English (also used for Somali
--    text — Meta has no Somali, answer b) or Arabic; type Marketing or Utility; text only (answer e).
--  * Named variables ({{customer_name}}, …) limited to what the group really has. Marketing templates carry a footer
--    with STOP (answer c). Submitted templates are locked; a change is Duplicate → new version (answer d), and switching
--    the new version on switches its source off. Marketing Manager and Super Admin only (answer g).

-- ---------------------------------------------------------------------------
-- Permission
-- ---------------------------------------------------------------------------
insert into public.permissions (key, module, description, sort_order) values
  ('whatsapp.templates', 'whatsapp', 'Write WhatsApp message templates and submit them to Meta', 193)
on conflict (key) do nothing;

insert into public.role_permissions (role_key, permission_key, scope) values
  ('super_admin',       'whatsapp.templates', 'all'),
  ('marketing_manager', 'whatsapp.templates', 'all')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.whatsapp_templates (
  id                uuid primary key default gen_random_uuid(),
  name              text not null check (length(btrim(name)) between 3 and 120),
  audience          text not null check (audience in ('expired', 'survey', 'lead', 'voucher', 'all')),
  city_id           uuid references public.cities (id),
  survey_project    text references public.survey_projects (key),
  language          text not null default 'en' check (language in ('en', 'ar')),
  category          text not null check (category in ('marketing', 'utility')),
  header            text check (header is null or length(header) between 1 and 60),
  body              text not null check (length(body) between 1 and 1024),
  footer            text check (footer is null or length(footer) between 1 and 60),
  status            text not null default 'draft' check (status in ('draft', 'pending', 'approved', 'rejected', 'paused', 'disabled')),
  meta_name         text unique check (meta_name is null or (meta_name ~ '^[a-z0-9_]+$' and length(meta_name) <= 512)),
  meta_template_id  text check (meta_template_id is null or length(meta_template_id) <= 100),
  meta_category     text check (meta_category is null or length(meta_category) <= 40),
  rejected_reason   text check (rejected_reason is null or length(rejected_reason) <= 300),
  is_active         boolean not null default false,
  version           int not null default 1 check (version >= 1),
  copied_from       uuid references public.whatsapp_templates (id),
  submitted_at      timestamptz,
  submitted_by      uuid references public.user_profiles (id),
  status_checked_at timestamptz,
  created_by        uuid not null references public.user_profiles (id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  updated_by        uuid,
  constraint whatsapp_templates_place check (
    (survey_project is null or audience = 'survey') and (city_id is null or audience <> 'all')),
  constraint whatsapp_templates_active check (not is_active or status = 'approved'),
  constraint whatsapp_templates_submitted check ((status = 'draft') = (submitted_at is null) or status = 'rejected')
);
comment on table public.whatsapp_templates is
  'WhatsApp message templates (W2, D-60): written here, submitted to Meta, Meta''s review status kept. Never deleted; submitted ones are locked.';
create index whatsapp_templates_list_idx on public.whatsapp_templates (audience, status, updated_at desc);
create trigger whatsapp_templates_touch before update on public.whatsapp_templates for each row execute function app.touch_updated();
create trigger whatsapp_templates_no_delete before delete on public.whatsapp_templates for each row execute function app.prevent_change();

create table public.whatsapp_template_events (
  id          uuid primary key default gen_random_uuid(),
  template_id uuid not null references public.whatsapp_templates (id),
  action      text not null check (action in ('created', 'edited', 'submitted', 'status', 'switched_on', 'switched_off', 'duplicated')),
  details     jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  actor_id    uuid references public.user_profiles (id),
  occurred_at timestamptz not null default now()
);
comment on table public.whatsapp_template_events is 'History of each WhatsApp template (W2): created, edited, submitted, Meta status, on/off. Append-only.';
create index whatsapp_template_events_idx on public.whatsapp_template_events (template_id, occurred_at);
create trigger whatsapp_template_events_append_only before update or delete on public.whatsapp_template_events for each row execute function app.prevent_change();
create trigger whatsapp_template_events_no_truncate before truncate on public.whatsapp_template_events for each statement execute function app.prevent_change();

alter table public.whatsapp_templates enable row level security;
alter table public.whatsapp_template_events enable row level security;
revoke all on public.whatsapp_templates, public.whatsapp_template_events from public, anon, authenticated;
grant select on public.whatsapp_templates, public.whatsapp_template_events to authenticated;
create policy whatsapp_templates_read on public.whatsapp_templates for select to authenticated
  using (app.is_active_user() and app.has_permission('whatsapp.templates'));
create policy whatsapp_template_events_read on public.whatsapp_template_events for select to authenticated
  using (app.is_active_user() and app.has_permission('whatsapp.templates'));
select app.enable_change_log('public.whatsapp_templates');
select app.enable_change_log('public.whatsapp_template_events');

-- Template calls to Meta are logged too; the log call checks the permission that fits the operation.
alter table public.whatsapp_api_log drop constraint whatsapp_api_log_operation_check;
alter table public.whatsapp_api_log add constraint whatsapp_api_log_operation_check
  check (operation in ('connection_check', 'test_message', 'template_submit', 'template_status'));

create or replace function public.whatsapp_log_call(p_operation text, p_ok boolean, p_http_status int, p_error_category text,
                                                     p_error_code text, p_message_id text, p_details jsonb, p_check jsonb default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_operation in ('template_submit', 'template_status') then
    perform app.require_whatsapp('whatsapp.templates');
  else
    perform app.require_whatsapp('whatsapp.settings');
  end if;
  if p_operation not in ('connection_check', 'test_message', 'template_submit', 'template_status') or p_ok is null then
    raise exception 'WA_LOG_INVALID';
  end if;
  insert into public.whatsapp_api_log (operation, ok, http_status, error_category, error_code, meta_message_id, details, actor_id)
  values (p_operation, p_ok, p_http_status, p_error_category, left(p_error_code, 20), left(p_message_id, 200),
          coalesce(p_details, '{}'::jsonb), auth.uid())
  returning id into v_id;
  update public.whatsapp_config
     set last_check_at = case when p_operation = 'connection_check' then now() else last_check_at end,
         last_check_ok = case when p_operation = 'connection_check' then p_ok else last_check_ok end,
         last_check    = case when p_operation = 'connection_check' and p_ok then coalesce(p_check, '{}'::jsonb) else last_check end,
         last_ok_at     = case when p_ok then now() else last_ok_at end,
         last_failed_at = case when p_ok then last_failed_at else now() end,
         updated_by = auth.uid()
   where id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- The rules
-- ---------------------------------------------------------------------------
-- The variables each audience group really has (W2 plan); "all" = only the shared ones.
create or replace function app.whatsapp_template_vars(p_audience text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case p_audience
    when 'expired' then array['customer_name', 'city', 'branch_name', 'product_name', 'expiry_date', 'support_contact']
    when 'survey'  then array['customer_name', 'city', 'survey_project', 'support_contact']
    when 'lead'    then array['customer_name', 'agent_name', 'city', 'branch_name', 'product_name', 'support_contact']
    when 'voucher' then array['customer_name', 'voucher_code', 'campaign_name', 'offer_description', 'voucher_expiry_date', 'city',
                              'branch_name', 'support_contact']
    when 'all'     then array['customer_name', 'city', 'support_contact']
    else array[]::text[]
  end
$$;

-- What is wrong with a template (an error code) or null. The app shows the same checks while typing.
create or replace function app.whatsapp_template_problem(p_audience text, p_category text, p_header text, p_body text, p_footer text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_body text := btrim(coalesce(p_body, ''));
  v_var text;
  v_found int := 0;
begin
  if length(v_body) = 0 or length(v_body) > 1024 then return 'WA_TEMPLATE_BODY'; end if;
  if p_header is not null and (length(p_header) > 60 or position('{' in p_header) > 0) then return 'WA_TEMPLATE_HEADER'; end if;
  if p_footer is not null and (length(p_footer) > 60 or position('{' in p_footer) > 0) then return 'WA_TEMPLATE_FOOTER'; end if;
  if p_category = 'marketing' and (p_footer is null or p_footer !~* 'stop') then return 'WA_TEMPLATE_STOP'; end if;
  for v_var in select m[1] from regexp_matches(v_body, '\{\{([a-z_]+)\}\}', 'g') m loop
    if not v_var = any (app.whatsapp_template_vars(p_audience)) then return 'WA_TEMPLATE_VARIABLE'; end if;
    v_found := v_found + 1;
  end loop;
  -- Every "{{" must be a known, well-written variable (no spaces, capitals or broken braces).
  if (length(v_body) - length(replace(v_body, '{{', ''))) / 2 <> v_found or (length(v_body) - length(replace(v_body, '}}', ''))) / 2 <> v_found then
    return 'WA_TEMPLATE_VARIABLE';
  end if;
  if v_body ~ '^\{\{' or v_body ~ '\}\}$' then return 'WA_TEMPLATE_EDGE'; end if;
  return null;
end;
$$;

create or replace function app.whatsapp_template_event(p_template uuid, p_action text, p_details jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.whatsapp_template_events (template_id, action, details, actor_id) values (p_template, p_action, coalesce(p_details, '{}'::jsonb), auth.uid());
$$;

-- ---------------------------------------------------------------------------
-- Write, submit, status, on / off, duplicate
-- ---------------------------------------------------------------------------
-- New (p_id null) or edit a Draft / Rejected template. p: name, audience, city_id, survey_project, language, category,
-- header, body, footer.
create or replace function public.whatsapp_template_save(p_id uuid, p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.whatsapp_templates;
  v_audience text := p ->> 'audience';
  v_category text := p ->> 'category';
  v_header text := nullif(btrim(coalesce(p ->> 'header', '')), '');
  v_body text := btrim(coalesce(p ->> 'body', ''));
  v_footer text := nullif(btrim(coalesce(p ->> 'footer', '')), '');
  v_city uuid;
  v_survey text := nullif(p ->> 'survey_project', '');
  v_problem text;
  v_id uuid;
begin
  perform app.require_whatsapp('whatsapp.templates');
  if length(btrim(coalesce(p ->> 'name', ''))) not between 3 and 120 then raise exception 'WA_TEMPLATE_NAME'; end if;
  if v_audience is null or v_audience not in ('expired', 'survey', 'lead', 'voucher', 'all') then raise exception 'WA_TEMPLATE_AUDIENCE'; end if;
  if v_category is null or v_category not in ('marketing', 'utility') then raise exception 'WA_TEMPLATE_CATEGORY'; end if;
  if coalesce(p ->> 'language', 'en') not in ('en', 'ar') then raise exception 'WA_TEMPLATE_LANGUAGE'; end if;
  begin
    v_city := nullif(p ->> 'city_id', '')::uuid;
  exception when others then
    raise exception 'WA_TEMPLATE_PLACE';
  end;
  if (v_city is not null and (v_audience = 'all' or not exists (select 1 from public.cities where id = v_city)))
     or (v_survey is not null and (v_audience <> 'survey' or not exists (select 1 from public.survey_projects where key = v_survey))) then
    raise exception 'WA_TEMPLATE_PLACE';
  end if;
  v_problem := app.whatsapp_template_problem(v_audience, v_category, v_header, v_body, v_footer);
  if v_problem is not null then raise exception '%', v_problem; end if;

  if p_id is null then
    insert into public.whatsapp_templates (name, audience, city_id, survey_project, language, category, header, body, footer, created_by)
    values (btrim(p ->> 'name'), v_audience, v_city, v_survey, coalesce(p ->> 'language', 'en'), v_category, v_header, v_body, v_footer, auth.uid())
    returning id into v_id;
    perform app.whatsapp_template_event(v_id, 'created', '{}'::jsonb);
    perform app.log_activity('whatsapp.template_created', 'whatsapp_templates', v_id, jsonb_build_object('audience', v_audience));
    return v_id;
  end if;

  select * into v_t from public.whatsapp_templates where id = p_id for update;
  if not found then raise exception 'WA_NOT_FOUND'; end if;
  if v_t.status not in ('draft', 'rejected') then raise exception 'WA_TEMPLATE_LOCKED'; end if;
  update public.whatsapp_templates
     set name = btrim(p ->> 'name'), audience = v_audience, city_id = v_city, survey_project = v_survey, language = coalesce(p ->> 'language', 'en'),
         category = v_category, header = v_header, body = v_body, footer = v_footer, updated_by = auth.uid()
   where id = p_id;
  perform app.whatsapp_template_event(p_id, 'edited', '{}'::jsonb);
  return p_id;
end;
$$;

-- After the app sent the template to Meta: Meta's name and id, and the status it answered (usually PENDING).
create or replace function public.whatsapp_template_submitted(p_id uuid, p_meta_name text, p_meta_id text, p_status text, p_meta_category text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.whatsapp_templates;
begin
  perform app.require_whatsapp('whatsapp.templates');
  select * into v_t from public.whatsapp_templates where id = p_id for update;
  if not found then raise exception 'WA_NOT_FOUND'; end if;
  if v_t.status not in ('draft', 'rejected') then raise exception 'WA_TEMPLATE_LOCKED'; end if;
  if p_status not in ('pending', 'approved', 'rejected') or p_meta_name is null or p_meta_name !~ '^[a-z0-9_]+$' or length(p_meta_name) > 512 then raise exception 'WA_TEMPLATE_STATUS'; end if;
  update public.whatsapp_templates
     set status = p_status, meta_name = p_meta_name, meta_template_id = left(p_meta_id, 100), meta_category = left(lower(p_meta_category), 40),
         rejected_reason = null, submitted_at = now(), submitted_by = auth.uid(), status_checked_at = now(), updated_by = auth.uid()
   where id = p_id;
  perform app.whatsapp_template_event(p_id, 'submitted', jsonb_build_object('status', p_status));
  perform app.log_activity('whatsapp.template_submitted', 'whatsapp_templates', p_id, jsonb_build_object('status', p_status));
end;
$$;

-- Meta's current status (Refresh, or when the list is opened). A template that is no longer Approved is switched off.
create or replace function public.whatsapp_template_status(p_id uuid, p_status text, p_reason text, p_meta_category text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.whatsapp_templates;
begin
  perform app.require_whatsapp('whatsapp.templates');
  if p_status not in ('pending', 'approved', 'rejected', 'paused', 'disabled') then raise exception 'WA_TEMPLATE_STATUS'; end if;
  select * into v_t from public.whatsapp_templates where id = p_id for update;
  if not found or v_t.status = 'draft' then raise exception 'WA_NOT_FOUND'; end if;
  update public.whatsapp_templates
     set status = p_status, rejected_reason = case when p_status = 'rejected' then left(nullif(btrim(coalesce(p_reason, '')), ''), 300) else null end,
         meta_category = coalesce(left(lower(nullif(p_meta_category, '')), 40), meta_category),
         is_active = is_active and p_status = 'approved', status_checked_at = now(), updated_by = auth.uid()
   where id = p_id;
  if v_t.status <> p_status then
    perform app.whatsapp_template_event(p_id, 'status', jsonb_build_object('from', v_t.status, 'to', p_status, 'reason', p_reason));
  end if;
end;
$$;

-- Switch an Approved template on (usable in campaigns from W4) or off. A new version switched on switches its source off.
create or replace function public.whatsapp_template_set_active(p_id uuid, p_active boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.whatsapp_templates;
begin
  perform app.require_whatsapp('whatsapp.templates');
  select * into v_t from public.whatsapp_templates where id = p_id for update;
  if not found then raise exception 'WA_NOT_FOUND'; end if;
  if p_active and v_t.status <> 'approved' then raise exception 'WA_TEMPLATE_NOT_APPROVED'; end if;
  if v_t.is_active = p_active then return; end if;
  update public.whatsapp_templates set is_active = p_active, updated_by = auth.uid() where id = p_id;
  perform app.whatsapp_template_event(p_id, case when p_active then 'switched_on' else 'switched_off' end, '{}'::jsonb);
  if p_active and v_t.copied_from is not null then
    update public.whatsapp_templates set is_active = false, updated_by = auth.uid() where id = v_t.copied_from and is_active;
    if found then
      perform app.whatsapp_template_event(v_t.copied_from, 'switched_off', jsonb_build_object('replaced_by', p_id));
    end if;
  end if;
end;
$$;

-- A new Draft version of a template (to change a submitted one).
create or replace function public.whatsapp_template_duplicate(p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.whatsapp_templates;
  v_id uuid;
begin
  perform app.require_whatsapp('whatsapp.templates');
  select * into v_t from public.whatsapp_templates where id = p_id;
  if not found then raise exception 'WA_NOT_FOUND'; end if;
  insert into public.whatsapp_templates (name, audience, city_id, survey_project, language, category, header, body, footer, version, copied_from, created_by)
  values (v_t.name, v_t.audience, v_t.city_id, v_t.survey_project, v_t.language, v_t.category, v_t.header, v_t.body, v_t.footer,
          (select coalesce(max(version), 0) + 1 from public.whatsapp_templates where id = p_id or copied_from = p_id), p_id, auth.uid())
  returning id into v_id;
  perform app.whatsapp_template_event(v_id, 'created', jsonb_build_object('copied_from', p_id));
  perform app.whatsapp_template_event(p_id, 'duplicated', jsonb_build_object('new_version', v_id));
  return v_id;
end;
$$;

-- The survey names for the template form (Marketing Manager has no survey access; Kobo tables are not touched).
create or replace function public.whatsapp_template_surveys()
returns table (key text, name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_whatsapp('whatsapp.templates');
  return query select s.key, s.name from public.survey_projects s order by s.sort_order, s.name;
end;
$$;

revoke all on function app.whatsapp_template_vars(text), app.whatsapp_template_problem(text, text, text, text, text),
  app.whatsapp_template_event(uuid, text, jsonb) from public, anon;
revoke execute on function public.whatsapp_template_save(uuid, jsonb), public.whatsapp_template_submitted(uuid, text, text, text, text),
  public.whatsapp_template_status(uuid, text, text, text), public.whatsapp_template_set_active(uuid, boolean), public.whatsapp_template_duplicate(uuid),
  public.whatsapp_template_surveys()
  from public, anon, authenticated, service_role;
grant execute on function public.whatsapp_template_save(uuid, jsonb), public.whatsapp_template_submitted(uuid, text, text, text, text),
  public.whatsapp_template_status(uuid, text, text, text), public.whatsapp_template_set_active(uuid, boolean), public.whatsapp_template_duplicate(uuid),
  public.whatsapp_template_surveys()
  to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261230090000', 'whatsapp_templates');

-- ================================ 20261231090000_whatsapp_audiences ================================
-- WhatsApp Customer Engagement W3 — audiences (owner "Agree, build W3", 14 Dec 2026; D-60, T-65).
--  * Four groups worked out fresh from the system's own data (nothing copied): Expired customers, Survey respondents
--    (one survey at a time; read only — the Kobo sync and raw answers are not touched), Leads, Voucher holders.
--  * Every audience shows who can be messaged and who is left out and why: no valid WhatsApp number · opted out ·
--    did not agree / not asked (the strict consent rule, answer a) · the same number twice (one message).
--  * Saved audiences (WHATSAPP → Audiences, answer b): a name, a group and simple "all of these" filters (answer c).
--    Never deleted; switched off instead. Marketing Manager and Super Admin.
--  * Consent from the Follow-up Team (answer a): "Agreed to receive WhatsApp messages" on the follow-up form, for the
--    customer's current phone.

-- ---------------------------------------------------------------------------
-- Permission
-- ---------------------------------------------------------------------------
insert into public.permissions (key, module, description, sort_order) values
  ('whatsapp.audiences', 'whatsapp', 'Build and save WhatsApp audiences (who a campaign goes to)', 194)
on conflict (key) do nothing;

insert into public.role_permissions (role_key, permission_key, scope) values
  ('super_admin',       'whatsapp.audiences', 'all'),
  ('marketing_manager', 'whatsapp.audiences', 'all')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Consent from follow-up calls
-- ---------------------------------------------------------------------------
alter table public.whatsapp_consents drop constraint whatsapp_consents_source_type_check;
alter table public.whatsapp_consents add constraint whatsapp_consents_source_type_check
  check (source_type in ('sale', 'lead', 'voucher', 'follow_up'));

create or replace function public.whatsapp_consent_record(p_source text, p_id uuid, p_agreed boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text;
  v_last boolean;
begin
  if not app.is_active_user() or p_agreed is null then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if p_source = 'sale' then
    select ci.value into v_phone
    from public.sales s join public.customer_identifiers ci on ci.customer_id = s.customer_id and ci.kind = 'phone' and ci.is_current
    where s.id = p_id and s.agent_id = auth.uid();
  elsif p_source = 'lead' then
    select l.phone into v_phone from public.leads l
    where l.id = p_id and app.has_permission('leads.update') and app.in_scope('leads.update', l.agent_id);
  elsif p_source = 'voucher' then
    select v.customer_phone into v_phone from public.vouchers v
    where v.id = p_id and v.agent_id = auth.uid() and v.status in ('distributed', 'redeemed');
  elsif p_source = 'follow_up' then
    select ci.value into v_phone
    from public.follow_ups f join public.customer_identifiers ci on ci.customer_id = f.customer_id and ci.kind = 'phone' and ci.is_current
    where f.id = p_id and app.has_permission('followup.update') and app.in_scope('followup.update', f.agent_id);
  end if;
  if v_phone is null then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;

  if p_source in ('sale', 'voucher') then
    if exists (select 1 from public.whatsapp_consents where source_type = p_source and source_id = p_id and phone = v_phone) then
      return false;
    end if;
  else
    -- Leads and follow-ups: a new row only when the answer changes (never a "no" for someone never asked).
    select c.agreed into v_last from public.whatsapp_consents c
    where c.source_type = p_source and c.source_id = p_id and c.phone = v_phone order by c.recorded_at desc limit 1;
    if v_last is not distinct from p_agreed then return false; end if;
    if v_last is null and not p_agreed then return false; end if;
  end if;
  insert into public.whatsapp_consents (phone, agreed, source_type, source_id, recorded_by)
  values (v_phone, p_agreed, p_source, p_id, auth.uid());
  return true;
end;
$$;

-- Who may see a record's answer (its page or list): the record's own read rules.
create or replace function app.whatsapp_consent_visible(p_source text, p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_active_user() and coalesce(case p_source
    when 'sale' then (select app.in_scope('sales.read', s.agent_id) from public.sales s where s.id = p_id)
    when 'lead' then (select app.lead_visible(l.agent_id, l.branch_id) from public.leads l where l.id = p_id)
    when 'voucher' then (select v.agent_id = auth.uid() or coalesce(app.permission_scope('vouchers.read'), 'own') <> 'own'
                         from public.vouchers v where v.id = p_id)
    when 'follow_up' then (select app.has_permission('followup.read') from public.follow_ups f where f.id = p_id)
  end, false)
$$;

create or replace function public.whatsapp_consent_get(p_source text, p_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_out boolean;
begin
  if not app.is_active_user() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if not app.whatsapp_consent_visible(p_source, p_id) then return null; end if;
  select c.agreed into v_out from public.whatsapp_consents c
  where c.source_type = p_source and c.source_id = p_id order by c.recorded_at desc limit 1;
  return v_out;
end;
$$;

create or replace function public.whatsapp_consents_for(p_source text, p_ids uuid[])
returns table (source_id uuid, agreed boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct on (c.source_id) c.source_id, c.agreed
  from public.whatsapp_consents c
  where c.source_type = p_source and c.source_id = any (coalesce(p_ids, '{}')) and app.whatsapp_consent_visible(p_source, c.source_id)
  order by c.source_id, c.recorded_at desc
$$;

-- ---------------------------------------------------------------------------
-- Saved audiences
-- ---------------------------------------------------------------------------
create table public.whatsapp_audiences (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(btrim(name)) between 3 and 120),
  audience    text not null check (audience in ('expired', 'survey', 'lead', 'voucher')),
  filters     jsonb not null default '{}'::jsonb check (jsonb_typeof(filters) = 'object'),
  is_active   boolean not null default true,
  created_by  uuid not null references public.user_profiles (id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid
);
comment on table public.whatsapp_audiences is
  'Saved WhatsApp audiences (W3, D-60): a group and its filters — the people are worked out fresh each time, never copied. Never deleted.';
create trigger whatsapp_audiences_touch before update on public.whatsapp_audiences for each row execute function app.touch_updated();
create trigger whatsapp_audiences_no_delete before delete on public.whatsapp_audiences for each row execute function app.prevent_change();
alter table public.whatsapp_audiences enable row level security;
revoke all on public.whatsapp_audiences from public, anon, authenticated;
grant select on public.whatsapp_audiences to authenticated;
create policy whatsapp_audiences_read on public.whatsapp_audiences for select to authenticated
  using (app.is_active_user() and app.has_permission('whatsapp.audiences'));
select app.enable_change_log('public.whatsapp_audiences');

-- ---------------------------------------------------------------------------
-- The people of an audience
-- ---------------------------------------------------------------------------
-- Any written Somali mobile number → +2526XXXXXXXX (null when it is not one).
create or replace function app.whatsapp_e164(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when app.survey_phone(p) is not null then '+252' || substr(app.survey_phone(p), 2) end
$$;

create or replace function app.whatsapp_uuid(p jsonb, p_key text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
begin
  return nullif(p ->> p_key, '')::uuid;
exception when others then
  raise exception 'WA_AUDIENCE_FILTER';
end;
$$;

create or replace function app.whatsapp_int(p jsonb, p_key text)
returns int
language plpgsql
immutable
set search_path = ''
as $$
begin
  return nullif(p ->> p_key, '')::int;
exception when others then
  raise exception 'WA_AUDIENCE_FILTER';
end;
$$;

create or replace function app.whatsapp_date(p jsonb, p_key text)
returns date
language plpgsql
immutable
set search_path = ''
as $$
begin
  return nullif(p ->> p_key, '')::date;
exception when others then
  raise exception 'WA_AUDIENCE_FILTER';
end;
$$;

-- Everyone a group's filters pick, before any exclusion. vars: the template variables this person fills in (support
-- contact is added when sending). detail: one short line for the sample.
create or replace function app.whatsapp_audience_candidates(p_audience text, p jsonb)
returns table (source_type text, source_id uuid, phone text, full_name text, vars jsonb, detail text, sort_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
  v_city uuid := app.whatsapp_uuid(p, 'city_id');
  v_branch uuid := app.whatsapp_uuid(p, 'branch_id');
  v_product uuid := app.whatsapp_uuid(p, 'product_id');
  v_agent uuid := app.whatsapp_uuid(p, 'agent_id');
  v_district uuid := app.whatsapp_uuid(p, 'district_id');
  v_campaign uuid := app.whatsapp_uuid(p, 'campaign_id');
  v_days_min int := app.whatsapp_int(p, 'days_min');
  v_days_max int := app.whatsapp_int(p, 'days_max');
  v_within int := app.whatsapp_int(p, 'expires_within');
  v_from date := app.whatsapp_date(p, 'from');
  v_to date := app.whatsapp_date(p, 'to');
  v_type text := nullif(p ->> 'customer_type', '');
  v_reason text := nullif(p ->> 'reason', '');
  v_status text := nullif(p ->> 'status', '');
  v_service text := nullif(p ->> 'service', '');
  v_crm text := nullif(p ->> 'crm', '');
  v_project text := nullif(p ->> 'project', '');
  v_phone_path text := nullif(p ->> 'phone_path', '');
  v_name_path text := nullif(p ->> 'name_path', '');
begin
  if v_type is not null and v_type not in ('new', 'retention') then raise exception 'WA_AUDIENCE_FILTER'; end if;
  if v_reason is not null and v_reason not in ('follow_up', 'estimated') then raise exception 'WA_AUDIENCE_FILTER'; end if;
  if v_status is not null and v_status not in ('hot', 'potential', 'cold') then raise exception 'WA_AUDIENCE_FILTER'; end if;
  if v_service is not null and v_service <> 'other' then perform app.whatsapp_uuid(p, 'service'); end if;
  if v_crm is not null and v_crm not in ('verified_active', 'verified_expired', 'not_found', 'pending') then raise exception 'WA_AUDIENCE_FILTER'; end if;

  if p_audience = 'expired' then
    return query
      with last_sale as (
        select distinct on (s.customer_id) s.* from public.sales s where s.status = 'approved' order by s.customer_id, s.approved_at desc
      ),
      facts as (
        select ls.*, ((ls.approved_at at time zone 'Africa/Mogadishu')::date + make_interval(months => ls.months_paid))::date as paid_until,
               coalesce((select f.outcome = 'expire' and f.sale_id = ls.id from public.follow_ups f
                         where f.customer_id = ls.customer_id and f.outcome is not null
                         order by f.due_month desc, f.completed_at desc limit 1), false) as fu_expire
        from last_sale ls
        where not exists (select 1 from public.sales q where q.customer_id = ls.customer_id and q.status = 'pending_approval')
      )
      select 'customer'::text, x.customer_id, app.whatsapp_e164(ci.value), c.full_name,
             jsonb_build_object('customer_name', c.full_name, 'city', ct.name, 'branch_name', br.name, 'product_name', pr.code,
                                'expiry_date', to_char(x.paid_until, 'DD/MM/YYYY')),
             pr.code || ' · ' || to_char(x.paid_until, 'DD/MM/YYYY') || case when x.fu_expire then ' · Follow-up Expire' else ' · estimated' end,
             x.approved_at
      from facts x
      join public.customers c on c.id = x.customer_id
      join public.cities ct on ct.id = x.city_id
      join public.branches br on br.id = x.branch_id
      join public.products pr on pr.id = x.product_id
      left join public.customer_identifiers ci on ci.customer_id = x.customer_id and ci.kind = 'phone' and ci.is_current
      where (x.fu_expire or x.paid_until < v_today)
        and (v_reason is null or (v_reason = 'follow_up' and x.fu_expire) or (v_reason = 'estimated' and not x.fu_expire and x.paid_until < v_today))
        and (v_city is null or x.city_id = v_city)
        and (v_branch is null or x.branch_id = v_branch)
        and (v_product is null or x.product_id = v_product)
        and (v_type is null or x.customer_type = v_type)
        and (v_days_min is null or v_today - x.paid_until >= v_days_min)
        and (v_days_max is null or v_today - x.paid_until <= v_days_max);

  elsif p_audience = 'survey' then
    if v_project is null or not exists (select 1 from public.survey_projects where key = v_project) then raise exception 'WA_AUDIENCE_SURVEY'; end if;
    -- Only a phone / name question may be read as the phone / name (the same field names as the survey dashboards).
    if v_phone_path is null or v_phone_path !~ '(^|/)(contact_number|phone_number|phone|mobile_number)$'
       or (v_name_path is not null and v_name_path !~ '(^|/)(full_name|customer_name|respondent_name)$') then
      raise exception 'WA_AUDIENCE_SURVEY';
    end if;
    return query
      select 'survey'::text, s.id, app.whatsapp_e164(s.data ->> v_phone_path),
             coalesce(nullif(btrim(s.data ->> v_name_path), ''), '—'),
             jsonb_build_object('customer_name', coalesce(nullif(btrim(s.data ->> v_name_path), ''), ''), 'city', ct.name, 'survey_project', sp.name),
             sp.name || ' · ' || to_char(app.survey_day(s.submitted_at), 'DD/MM/YYYY'),
             s.submitted_at
      from public.survey_submissions s
      join public.survey_projects sp on sp.key = s.project_key
      left join public.cities ct on ct.id = sp.city_id
      left join public.survey_verifications sv on sv.submission_id = s.id
      where s.project_key = v_project
        and app.survey_match(s, jsonb_build_object('from', v_from, 'to', v_to, 'filters', coalesce(p -> 'filters', '[]'::jsonb),
                                                   'either', coalesce(p -> 'either', '[]'::jsonb)))
        and (v_crm is null or (v_crm = 'pending' and sv.crm_status is null) or sv.crm_status = v_crm);

  elsif p_audience = 'lead' then
    return query
      select 'lead'::text, l.id, l.phone, l.full_name,
             jsonb_build_object('customer_name', l.full_name, 'agent_name', u.full_name, 'city', ct.name, 'branch_name', br.name,
                                'product_name', coalesce(pr.code, l.service_other)),
             app.lead_number(l.lead_no) || ' · ' || initcap(l.status) || ' · ' || coalesce(pr.code, l.service_other),
             l.created_at
      from public.leads l
      join public.user_profiles u on u.id = l.agent_id
      join public.cities ct on ct.id = l.city_id
      join public.branches br on br.id = l.branch_id
      left join public.products pr on pr.id = l.product_id
      where (l.outcome = 'open' or (l.outcome = 'lost' and coalesce((p ->> 'include_lost')::boolean, false)))
        and (v_agent is null or l.agent_id = v_agent)
        and (v_city is null or l.city_id = v_city)
        and (v_branch is null or l.branch_id = v_branch)
        and (v_district is null or l.district_id = v_district)
        and (v_status is null or l.status = v_status)
        and (v_service is null or (v_service = 'other' and l.product_id is null) or l.product_id::text = v_service)
        and (v_from is null or (l.created_at at time zone 'Africa/Mogadishu')::date >= v_from)
        and (v_to is null or (l.created_at at time zone 'Africa/Mogadishu')::date <= v_to)
        and (not coalesce((p ->> 'overdue_only')::boolean, false) or (l.outcome = 'open' and l.next_follow_up < v_today));

  elsif p_audience = 'voucher' then
    return query
      select 'voucher'::text, v.id, v.customer_phone, v.customer_name,
             jsonb_build_object('customer_name', v.customer_name, 'voucher_code', v.code, 'campaign_name', c.name, 'offer_description', vt.name,
                                'voucher_expiry_date', to_char(c.expiry_date, 'DD/MM/YYYY'), 'city', ct.name,
                                'branch_name', case when c.all_branches then 'any SOGASHO branch'
                                                    else (select string_agg(b.name, ', ' order by b.name) from public.voucher_campaign_branches cb
                                                          join public.branches b on b.id = cb.branch_id where cb.campaign_id = c.id) end),
             v.code || ' · ' || c.name || ' · until ' || to_char(c.expiry_date, 'DD/MM/YYYY'),
             v.distributed_at
      from public.vouchers v
      join public.voucher_campaigns c on c.id = v.campaign_id
      join public.voucher_types vt on vt.id = c.voucher_type_id
      left join public.cities ct on ct.id = v.customer_city_id
      where v.status = 'distributed' and c.start_date <= v_today and c.expiry_date >= v_today
        and (v_campaign is null or v.campaign_id = v_campaign)
        and (v_agent is null or v.agent_id = v_agent)
        and (v_city is null or v.customer_city_id = v_city)
        and (v_within is null or c.expiry_date - v_today <= v_within);
  else
    raise exception 'WA_AUDIENCE_GROUP';
  end if;
end;
$$;

-- Each candidate with the reason it is left out (null = it can be messaged). A number left out for consent or opt-out
-- is left out everywhere; among the rest, the same number twice gets one message (the newest record).
create or replace function app.whatsapp_audience_rows(p_audience text, p jsonb)
returns table (source_type text, source_id uuid, phone text, full_name text, vars jsonb, detail text, excluded text)
language sql
stable
security definer
set search_path = ''
as $$
  with c as (
    select x.*, case when x.phone is null or x.phone !~ '^\+2526[0-9]{8}$' then null else app.whatsapp_consent_state(x.phone) end as state
    from app.whatsapp_audience_candidates(p_audience, p) x
  ),
  r as (
    select c.*, case
             when c.state is null then 'no_number'
             when c.state = 'opted_out' then 'opted_out'
             when c.state <> 'agreed' then 'not_agreed'
           end as reason
    from c
  )
  select r.source_type, r.source_id, r.phone, r.full_name, r.vars, r.detail,
         coalesce(r.reason, case when row_number() over (partition by r.phone, r.reason is null order by r.sort_at desc nulls last, r.source_id) > 1
                                 then 'duplicate' end)
  from r
$$;

-- The Audiences page: counts, the reasons and the first 10 people who would be messaged.
create or replace function public.whatsapp_audience_preview(p_audience text, p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_out jsonb;
begin
  perform app.require_whatsapp('whatsapp.audiences');
  if jsonb_typeof(coalesce(p, '{}'::jsonb)) <> 'object' then raise exception 'WA_AUDIENCE_FILTER'; end if;
  with r as (select * from app.whatsapp_audience_rows(p_audience, coalesce(p, '{}'::jsonb)))
  select jsonb_build_object(
    'total', (select count(*) from r),
    'eligible', (select count(*) from r where excluded is null),
    'excluded', jsonb_build_object(
      'no_number', (select count(*) from r where excluded = 'no_number'),
      'opted_out', (select count(*) from r where excluded = 'opted_out'),
      'not_agreed', (select count(*) from r where excluded = 'not_agreed'),
      'duplicate', (select count(*) from r where excluded = 'duplicate')),
    'sample', coalesce((select jsonb_agg(jsonb_build_object('name', x.full_name, 'phone', x.phone, 'detail', x.detail) order by x.full_name)
                        from (select * from r where excluded is null order by full_name limit 10) x), '[]'::jsonb))
  into v_out;
  return v_out;
end;
$$;

create or replace function public.whatsapp_audience_save(p_id uuid, p_name text, p_audience text, p_filters jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform app.require_whatsapp('whatsapp.audiences');
  if length(btrim(coalesce(p_name, ''))) not between 3 and 120 then raise exception 'WA_AUDIENCE_NAME'; end if;
  if p_audience is null or p_audience not in ('expired', 'survey', 'lead', 'voucher') then raise exception 'WA_AUDIENCE_GROUP'; end if;
  if jsonb_typeof(coalesce(p_filters, '{}'::jsonb)) <> 'object' then raise exception 'WA_AUDIENCE_FILTER'; end if;
  perform 1 from app.whatsapp_audience_candidates(p_audience, coalesce(p_filters, '{}'::jsonb)) limit 1;   -- checks the filters
  if p_id is null then
    insert into public.whatsapp_audiences (name, audience, filters, created_by)
    values (btrim(p_name), p_audience, coalesce(p_filters, '{}'::jsonb), auth.uid())
    returning id into v_id;
    perform app.log_activity('whatsapp.audience_saved', 'whatsapp_audiences', v_id, jsonb_build_object('audience', p_audience));
    return v_id;
  end if;
  update public.whatsapp_audiences set name = btrim(p_name), audience = p_audience, filters = coalesce(p_filters, '{}'::jsonb), updated_by = auth.uid()
   where id = p_id;
  if not found then raise exception 'WA_NOT_FOUND'; end if;
  return p_id;
end;
$$;

create or replace function public.whatsapp_audience_set_active(p_id uuid, p_active boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_whatsapp('whatsapp.audiences');
  update public.whatsapp_audiences set is_active = p_active, updated_by = auth.uid() where id = p_id;
  if not found then raise exception 'WA_NOT_FOUND'; end if;
end;
$$;

-- Lists for the filters that Marketing cannot read directly (survey names, voucher campaigns, agents with leads).
create or replace function public.whatsapp_audience_options()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_whatsapp('whatsapp.audiences');
  return jsonb_build_object(
    'surveys', coalesce((select jsonb_agg(jsonb_build_object('key', s.key, 'name', s.name) order by s.sort_order) from public.survey_projects s), '[]'::jsonb),
    'campaigns', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.start_date desc)
                           from public.voucher_campaigns c where c.expiry_date >= (now() at time zone 'Africa/Mogadishu')::date), '[]'::jsonb),
    'agents', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.full_name) order by u.full_name)
                        from public.user_profiles u
                        where exists (select 1 from public.leads l where l.agent_id = u.id)
                           or exists (select 1 from public.vouchers v where v.agent_id = u.id and v.status = 'distributed')), '[]'::jsonb));
end;
$$;

-- The survey's form versions (questions and choices only, no answers) so the app can find each survey's phone / name
-- questions and answer choices, as the survey dashboards do. Marketing has no survey access otherwise.
create or replace function public.whatsapp_survey_forms(p_project text)
returns table (version_uid text, content jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_whatsapp('whatsapp.audiences');
  return query
    select f.version_uid, f.content from public.survey_form_versions f where f.project_key = p_project
    order by f.deployed_at desc nulls last, f.fetched_at desc;
end;
$$;

revoke all on function app.whatsapp_consent_visible(text, uuid), app.whatsapp_e164(text), app.whatsapp_uuid(jsonb, text), app.whatsapp_int(jsonb, text),
  app.whatsapp_date(jsonb, text), app.whatsapp_audience_candidates(text, jsonb), app.whatsapp_audience_rows(text, jsonb) from public, anon;
revoke execute on function public.whatsapp_audience_preview(text, jsonb), public.whatsapp_audience_save(uuid, text, text, jsonb),
  public.whatsapp_audience_set_active(uuid, boolean), public.whatsapp_audience_options(), public.whatsapp_survey_forms(text)
  from public, anon, authenticated, service_role;
grant execute on function public.whatsapp_audience_preview(text, jsonb), public.whatsapp_audience_save(uuid, text, text, jsonb),
  public.whatsapp_audience_set_active(uuid, boolean), public.whatsapp_audience_options(), public.whatsapp_survey_forms(text)
  to authenticated;

insert into supabase_migrations.schema_migrations (version, name) values ('20261231090000', 'whatsapp_audiences');

-- ================================ 20261231100000_whatsapp_audience_field_case ================================
-- WhatsApp W3 fix — survey phone question in any letter case (found in the W3 browser check, 14 Dec 2026; T-65).
--  * Kobo question names keep the form's capitals (e.g. "group_x/Contact_Number"). The survey dashboards match them
--    case-insensitively (src/lib/kobo-model.ts roleOf); the audience safety check matched lower case only, so a survey
--    whose phone question had capitals could not be used. The check now reads the question name the same way the
--    dashboards do: last part of the path, lower case, any run of other characters as "_".
--  * Only the check changes; the Kobo sync and raw answers are still only read.

create or replace function app.whatsapp_field_name(p_path text)
returns text
language sql
immutable
set search_path = ''
as $$
  select btrim(regexp_replace(lower(regexp_replace(coalesce(p_path, ''), '^.*/', '')), '[^a-z0-9]+', '_', 'g'), '_')
$$;

-- Everyone a group's filters pick, before any exclusion. vars: the template variables this person fills in (support
-- contact is added when sending). detail: one short line for the sample.
create or replace function app.whatsapp_audience_candidates(p_audience text, p jsonb)
returns table (source_type text, source_id uuid, phone text, full_name text, vars jsonb, detail text, sort_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
  v_city uuid := app.whatsapp_uuid(p, 'city_id');
  v_branch uuid := app.whatsapp_uuid(p, 'branch_id');
  v_product uuid := app.whatsapp_uuid(p, 'product_id');
  v_agent uuid := app.whatsapp_uuid(p, 'agent_id');
  v_district uuid := app.whatsapp_uuid(p, 'district_id');
  v_campaign uuid := app.whatsapp_uuid(p, 'campaign_id');
  v_days_min int := app.whatsapp_int(p, 'days_min');
  v_days_max int := app.whatsapp_int(p, 'days_max');
  v_within int := app.whatsapp_int(p, 'expires_within');
  v_from date := app.whatsapp_date(p, 'from');
  v_to date := app.whatsapp_date(p, 'to');
  v_type text := nullif(p ->> 'customer_type', '');
  v_reason text := nullif(p ->> 'reason', '');
  v_status text := nullif(p ->> 'status', '');
  v_service text := nullif(p ->> 'service', '');
  v_crm text := nullif(p ->> 'crm', '');
  v_project text := nullif(p ->> 'project', '');
  v_phone_path text := nullif(p ->> 'phone_path', '');
  v_name_path text := nullif(p ->> 'name_path', '');
begin
  if v_type is not null and v_type not in ('new', 'retention') then raise exception 'WA_AUDIENCE_FILTER'; end if;
  if v_reason is not null and v_reason not in ('follow_up', 'estimated') then raise exception 'WA_AUDIENCE_FILTER'; end if;
  if v_status is not null and v_status not in ('hot', 'potential', 'cold') then raise exception 'WA_AUDIENCE_FILTER'; end if;
  if v_service is not null and v_service <> 'other' then perform app.whatsapp_uuid(p, 'service'); end if;
  if v_crm is not null and v_crm not in ('verified_active', 'verified_expired', 'not_found', 'pending') then raise exception 'WA_AUDIENCE_FILTER'; end if;

  if p_audience = 'expired' then
    return query
      with last_sale as (
        select distinct on (s.customer_id) s.* from public.sales s where s.status = 'approved' order by s.customer_id, s.approved_at desc
      ),
      facts as (
        select ls.*, ((ls.approved_at at time zone 'Africa/Mogadishu')::date + make_interval(months => ls.months_paid))::date as paid_until,
               coalesce((select f.outcome = 'expire' and f.sale_id = ls.id from public.follow_ups f
                         where f.customer_id = ls.customer_id and f.outcome is not null
                         order by f.due_month desc, f.completed_at desc limit 1), false) as fu_expire
        from last_sale ls
        where not exists (select 1 from public.sales q where q.customer_id = ls.customer_id and q.status = 'pending_approval')
      )
      select 'customer'::text, x.customer_id, app.whatsapp_e164(ci.value), c.full_name,
             jsonb_build_object('customer_name', c.full_name, 'city', ct.name, 'branch_name', br.name, 'product_name', pr.code,
                                'expiry_date', to_char(x.paid_until, 'DD/MM/YYYY')),
             pr.code || ' · ' || to_char(x.paid_until, 'DD/MM/YYYY') || case when x.fu_expire then ' · Follow-up Expire' else ' · estimated' end,
             x.approved_at
      from facts x
      join public.customers c on c.id = x.customer_id
      join public.cities ct on ct.id = x.city_id
      join public.branches br on br.id = x.branch_id
      join public.products pr on pr.id = x.product_id
      left join public.customer_identifiers ci on ci.customer_id = x.customer_id and ci.kind = 'phone' and ci.is_current
      where (x.fu_expire or x.paid_until < v_today)
        and (v_reason is null or (v_reason = 'follow_up' and x.fu_expire) or (v_reason = 'estimated' and not x.fu_expire and x.paid_until < v_today))
        and (v_city is null or x.city_id = v_city)
        and (v_branch is null or x.branch_id = v_branch)
        and (v_product is null or x.product_id = v_product)
        and (v_type is null or x.customer_type = v_type)
        and (v_days_min is null or v_today - x.paid_until >= v_days_min)
        and (v_days_max is null or v_today - x.paid_until <= v_days_max);

  elsif p_audience = 'survey' then
    if v_project is null or not exists (select 1 from public.survey_projects where key = v_project) then raise exception 'WA_AUDIENCE_SURVEY'; end if;
    -- Only a phone / name question may be read as the phone / name (the same field names as the survey dashboards).
    if v_phone_path is null or app.whatsapp_field_name(v_phone_path) !~ '^(contact_number|phone_number|phone|mobile_number)$'
       or (v_name_path is not null and app.whatsapp_field_name(v_name_path) !~ '^(full_name|customer_name|respondent_name)$') then
      raise exception 'WA_AUDIENCE_SURVEY';
    end if;
    return query
      select 'survey'::text, s.id, app.whatsapp_e164(s.data ->> v_phone_path),
             coalesce(nullif(btrim(s.data ->> v_name_path), ''), '—'),
             jsonb_build_object('customer_name', coalesce(nullif(btrim(s.data ->> v_name_path), ''), ''), 'city', ct.name, 'survey_project', sp.name),
             sp.name || ' · ' || to_char(app.survey_day(s.submitted_at), 'DD/MM/YYYY'),
             s.submitted_at
      from public.survey_submissions s
      join public.survey_projects sp on sp.key = s.project_key
      left join public.cities ct on ct.id = sp.city_id
      left join public.survey_verifications sv on sv.submission_id = s.id
      where s.project_key = v_project
        and app.survey_match(s, jsonb_build_object('from', v_from, 'to', v_to, 'filters', coalesce(p -> 'filters', '[]'::jsonb),
                                                   'either', coalesce(p -> 'either', '[]'::jsonb)))
        and (v_crm is null or (v_crm = 'pending' and sv.crm_status is null) or sv.crm_status = v_crm);

  elsif p_audience = 'lead' then
    return query
      select 'lead'::text, l.id, l.phone, l.full_name,
             jsonb_build_object('customer_name', l.full_name, 'agent_name', u.full_name, 'city', ct.name, 'branch_name', br.name,
                                'product_name', coalesce(pr.code, l.service_other)),
             app.lead_number(l.lead_no) || ' · ' || initcap(l.status) || ' · ' || coalesce(pr.code, l.service_other),
             l.created_at
      from public.leads l
      join public.user_profiles u on u.id = l.agent_id
      join public.cities ct on ct.id = l.city_id
      join public.branches br on br.id = l.branch_id
      left join public.products pr on pr.id = l.product_id
      where (l.outcome = 'open' or (l.outcome = 'lost' and coalesce((p ->> 'include_lost')::boolean, false)))
        and (v_agent is null or l.agent_id = v_agent)
        and (v_city is null or l.city_id = v_city)
        and (v_branch is null or l.branch_id = v_branch)
        and (v_district is null or l.district_id = v_district)
        and (v_status is null or l.status = v_status)
        and (v_service is null or (v_service = 'other' and l.product_id is null) or l.product_id::text = v_service)
        and (v_from is null or (l.created_at at time zone 'Africa/Mogadishu')::date >= v_from)
        and (v_to is null or (l.created_at at time zone 'Africa/Mogadishu')::date <= v_to)
        and (not coalesce((p ->> 'overdue_only')::boolean, false) or (l.outcome = 'open' and l.next_follow_up < v_today));

  elsif p_audience = 'voucher' then
    return query
      select 'voucher'::text, v.id, v.customer_phone, v.customer_name,
             jsonb_build_object('customer_name', v.customer_name, 'voucher_code', v.code, 'campaign_name', c.name, 'offer_description', vt.name,
                                'voucher_expiry_date', to_char(c.expiry_date, 'DD/MM/YYYY'), 'city', ct.name,
                                'branch_name', case when c.all_branches then 'any SOGASHO branch'
                                                    else (select string_agg(b.name, ', ' order by b.name) from public.voucher_campaign_branches cb
                                                          join public.branches b on b.id = cb.branch_id where cb.campaign_id = c.id) end),
             v.code || ' · ' || c.name || ' · until ' || to_char(c.expiry_date, 'DD/MM/YYYY'),
             v.distributed_at
      from public.vouchers v
      join public.voucher_campaigns c on c.id = v.campaign_id
      join public.voucher_types vt on vt.id = c.voucher_type_id
      left join public.cities ct on ct.id = v.customer_city_id
      where v.status = 'distributed' and c.start_date <= v_today and c.expiry_date >= v_today
        and (v_campaign is null or v.campaign_id = v_campaign)
        and (v_agent is null or v.agent_id = v_agent)
        and (v_city is null or v.customer_city_id = v_city)
        and (v_within is null or c.expiry_date - v_today <= v_within);
  else
    raise exception 'WA_AUDIENCE_GROUP';
  end if;
end;
$$;

revoke all on function app.whatsapp_field_name(text), app.whatsapp_audience_candidates(text, jsonb) from public, anon;

insert into supabase_migrations.schema_migrations (version, name) values ('20261231100000', 'whatsapp_audience_field_case');

commit;

select 'Applied all 50 changes successfully (up to 20261231100000_whatsapp_audience_field_case)' as result;
