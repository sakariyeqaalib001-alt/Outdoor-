-- =====================================================================================
-- Sogasho Outdoor — database change 20261214090000_kobo
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261214090000_kobo.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261214090000') then
    raise exception 'Already applied: 20261214090000_kobo. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261213090000') then
    raise exception 'Apply 20261213090000_leave_report_balance first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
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
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261214090000', 'kobo');

commit;

select 'Applied 20261214090000_kobo successfully' as result;
