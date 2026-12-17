-- =====================================================================================
-- Sogasho Outdoor — database change 20270106090000_data_retention
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20270106090000_data_retention.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20270106090000') then
    raise exception 'Already applied: 20270106090000_data_retention. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20270105090000') then
    raise exception 'Apply 20270105090000_security_review first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- Phase 20 P20-2 — data retention (D-28 closed 16 Dec 2026, T-72; SDD §23.2).
--
-- Owner answers ("Agree with all", 7 years also for leave, "Agree, build P20-2"):
--   7 years   sales, customers, leads, vouchers, approvals, switches, refunds · stock · payroll, targets, rankings ·
--             audit cases and rule hits, change history, activity and export logs   → REVIEW: from Oct 2033 the
--             Super Admin sees what is due, downloads an archive and confirms removal (never automatic).
--   7 years after the person leaves   leave requests and documents                  → REVIEW (as above).
--   90 days   SMS sign-in codes, verified sessions, sign-in lockouts                 → deleted automatically.
--   2 years   WhatsApp message text (messages, campaign variables, inbox preview)    → text cleared automatically;
--             who / when / status kept. The change history never stores the text (masked from now on).
--   1 year    in-app notifications and the email queue                                → deleted automatically.
--   for ever  WhatsApp consents and opt-outs.        As Kobo keeps them   survey submissions (already mirrored).
--
-- public.retention_rules       : the rules above (read through retention_status; changed only by a new migration).
-- app.retention_clean()        : does the automatic part; returns counts (never contents).
-- public.retention_daily()     : runs the clean-up at most once per EAT day; called when anyone opens a page (the
--                                notification bell, like lead reminders) — no timer and no secret key (owner Q2).
-- public.retention_runs        : one row per day it ran (append-only) + an activity-log entry.
-- public.retention_status()    : Settings → Data Retention (settings.manage): each rule with its oldest record and how
--                                many records are due, and the last runs.

-- ---------------------------------------------------------------------------
-- Rules
-- ---------------------------------------------------------------------------
create table public.retention_rules (
  key        text primary key check (key ~ '^[a-z_]{2,40}$'),
  keep       interval,                       -- null = for ever / as KoboToolbox keeps it
  basis      text not null check (basis in ('created', 'after_leaving', 'kobo', 'forever')),
  action     text not null check (action in ('review', 'delete', 'clear_text', 'keep', 'mirror')),
  sort_order int not null
);
comment on table public.retention_rules is
  'Data retention rules (D-28, P20-2). Changed only by a new migration. Read through public.retention_status().';
insert into public.retention_rules (key, keep, basis, action, sort_order) values
  ('sales',            interval '7 years',  'created',       'review',     10),
  ('stock',            interval '7 years',  'created',       'review',     20),
  ('payroll',          interval '7 years',  'created',       'review',     30),
  ('audit',            interval '7 years',  'created',       'review',     40),
  ('leave',            interval '7 years',  'after_leaving', 'review',     50),
  ('sign_in',          interval '90 days',  'created',       'delete',     60),
  ('notifications',    interval '1 year',   'created',       'delete',     70),
  ('whatsapp_text',    interval '2 years',  'created',       'clear_text', 80),
  ('whatsapp_consent', null,                'forever',       'keep',       90),
  ('surveys',          null,                'kobo',          'mirror',    100);

alter table public.retention_rules enable row level security;
revoke all on public.retention_rules from anon, authenticated, service_role;
create trigger retention_rules_no_change before update or delete on public.retention_rules for each row execute function app.prevent_change();
select app.enable_change_log('public.retention_rules', 'key');

-- ---------------------------------------------------------------------------
-- Runs (append-only)
-- ---------------------------------------------------------------------------
create table public.retention_runs (
  ran_on  date primary key,                          -- EAT day
  ran_at  timestamptz not null default now(),
  ran_by  uuid references public.user_profiles (id), -- whoever opened the first page that day
  counts  jsonb not null default '{}'::jsonb check (jsonb_typeof(counts) = 'object')
);
comment on table public.retention_runs is 'One row per day the automatic clean-up ran (P20-2): counts only, never contents.';
alter table public.retention_runs enable row level security;
revoke all on public.retention_runs from anon, authenticated, service_role;
create trigger retention_runs_append_only before update or delete on public.retention_runs for each row execute function app.prevent_change();
create trigger retention_runs_no_truncate before truncate on public.retention_runs for each statement execute function app.prevent_change();
select app.enable_change_log('public.retention_runs', 'ran_on');

-- The change history keeps WhatsApp words masked from now on, so clearing them after 2 years really removes them.
select app.enable_change_log('public.whatsapp_messages', 'id', 'body', 'media_name');
select app.enable_change_log('public.whatsapp_campaign_recipients', 'id', 'vars');
select app.enable_change_log('public.whatsapp_conversations', 'id', 'last_preview');

-- ---------------------------------------------------------------------------
-- The automatic part
-- ---------------------------------------------------------------------------
create or replace function app.retention_clean()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sign_in interval := (select keep from public.retention_rules where key = 'sign_in');
  v_notes   interval := (select keep from public.retention_rules where key = 'notifications');
  v_text    interval := (select keep from public.retention_rules where key = 'whatsapp_text');
  v_codes int; v_sessions int; v_lockouts int; v_emails int; v_notifications int; v_messages int; v_recipients int; v_previews int;
begin
  delete from public.otp_challenges where created_at < now() - v_sign_in;
  get diagnostics v_codes = row_count;
  delete from public.otp_verified_sessions where verified_at < now() - v_sign_in;
  get diagnostics v_sessions = row_count;
  delete from public.auth_lockouts where updated_at < now() - v_sign_in and (locked_until is null or locked_until < now());
  get diagnostics v_lockouts = row_count;

  delete from public.email_outbox where created_at < now() - v_notes and status <> 'sending';
  get diagnostics v_emails = row_count;
  delete from public.notifications n
   where n.created_at < now() - v_notes
     and not exists (select 1 from public.email_outbox e where e.notification_id = n.id);
  get diagnostics v_notifications = row_count;

  update public.whatsapp_messages set body = null, media_name = null
   where created_at < now() - v_text and (body is not null or media_name is not null);
  get diagnostics v_messages = row_count;
  update public.whatsapp_campaign_recipients set vars = '{}'::jsonb
   where created_at < now() - v_text and vars <> '{}'::jsonb;
  get diagnostics v_recipients = row_count;
  update public.whatsapp_conversations set last_preview = null
   where last_message_at < now() - v_text and last_preview is not null;
  get diagnostics v_previews = row_count;

  return jsonb_build_object(
    'sign_in_codes', v_codes, 'sessions', v_sessions, 'lockouts', v_lockouts, 'emails', v_emails,
    'notifications', v_notifications, 'whatsapp_messages', v_messages, 'whatsapp_recipients', v_recipients,
    'whatsapp_previews', v_previews);
end;
$$;

-- Once per EAT day, by the first active person to open a page. Returns the counts when it ran, null otherwise.
create or replace function public.retention_daily()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Mogadishu')::date;
  v_counts jsonb;
begin
  if not app.is_active_user() then return null; end if;
  if exists (select 1 from public.retention_runs where ran_on = v_today) then return null; end if;
  -- Two people opening a page at the same moment: only one runs it.
  if not pg_try_advisory_xact_lock(hashtext('public.retention_daily')) then return null; end if;
  if exists (select 1 from public.retention_runs where ran_on = v_today) then return null; end if;
  v_counts := app.retention_clean();
  insert into public.retention_runs (ran_on, ran_by, counts) values (v_today, auth.uid(), v_counts);
  perform app.log_activity('retention.run', 'retention_runs', null, v_counts);
  return v_counts;
end;
$$;

-- ---------------------------------------------------------------------------
-- Settings → Data Retention
-- ---------------------------------------------------------------------------
-- When the person left: the last time their profile was switched off (change history).
create or replace function app.left_at(p_user uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select case when not u.is_active then (
    select max(c.occurred_at) from public.change_log c
    where c.table_name = 'user_profiles' and c.record_key = p_user::text and c.new_data ->> 'is_active' = 'false')
  end
  from public.user_profiles u where u.id = p_user
$$;

create or replace function public.retention_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rules jsonb;
  v_runs jsonb;
begin
  if app.permission_scope('settings.manage') is distinct from 'all' then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  with r as (
    select k.key, k.keep, k.basis, k.action, k.sort_order,
      case k.key
        when 'sales'    then (select min(submitted_at) from public.sales)
        when 'stock'    then (select min(occurred_at) from public.stock_movements)
        when 'payroll'  then (select min(created_at) from public.payroll_runs)
        when 'audit'    then (select min(occurred_at) from public.change_log)
        when 'leave'    then (select min(created_at) from public.leave_requests)
        when 'sign_in'  then (select min(created_at) from public.otp_challenges)
        when 'notifications' then (select min(created_at) from public.notifications)
        when 'whatsapp_text' then (select min(created_at) from public.whatsapp_messages where body is not null or media_name is not null)
        when 'whatsapp_consent' then (select min(recorded_at) from public.whatsapp_consents)
        when 'surveys'  then (select min(submitted_at) from public.survey_submissions)
      end as oldest,
      case k.key
        when 'sales'    then (select count(*) from public.sales where submitted_at < now() - k.keep)
        when 'stock'    then (select count(*) from public.stock_movements where occurred_at < now() - k.keep)
        when 'payroll'  then (select count(*) from public.payroll_runs where created_at < now() - k.keep)
        when 'audit'    then (select count(*) from public.change_log where occurred_at < now() - k.keep)
        when 'leave'    then (select count(*) from public.leave_requests l where app.left_at(l.user_id) < now() - k.keep)
        when 'sign_in'  then (select count(*) from public.otp_challenges where created_at < now() - k.keep)
                           + (select count(*) from public.otp_verified_sessions where verified_at < now() - k.keep)
        when 'notifications' then (select count(*) from public.notifications where created_at < now() - k.keep)
                           + (select count(*) from public.email_outbox where created_at < now() - k.keep)
        when 'whatsapp_text' then (select count(*) from public.whatsapp_messages
                                   where created_at < now() - k.keep and (body is not null or media_name is not null))
        else 0
      end::int as due
    from public.retention_rules k
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'key', r.key, 'keep', r.keep::text, 'basis', r.basis, 'action', r.action, 'oldest', r.oldest, 'due', r.due)
           order by r.sort_order), '[]'::jsonb)
    into v_rules from r;
  select coalesce(jsonb_agg(jsonb_build_object('ran_on', x.ran_on, 'ran_at', x.ran_at, 'counts', x.counts) order by x.ran_on desc), '[]'::jsonb)
    into v_runs from (select * from public.retention_runs order by ran_on desc limit 10) x;
  return jsonb_build_object('rules', v_rules, 'runs', v_runs);
end;
$$;

revoke execute on function app.retention_clean(), app.left_at(uuid) from public, anon, authenticated, service_role;
revoke execute on function public.retention_daily(), public.retention_status() from public, anon, authenticated, service_role;
grant execute on function public.retention_daily(), public.retention_status() to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20270106090000', 'data_retention');

commit;

select 'Applied 20270106090000_data_retention successfully' as result;
