-- =====================================================================================
-- Sogasho Outdoor — database change 20270102090000_whatsapp_sending
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20270102090000_whatsapp_sending.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20270102090000') then
    raise exception 'Already applied: 20270102090000_whatsapp_sending. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20270101090000') then
    raise exception 'Apply 20270101090000_whatsapp_campaigns first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- WhatsApp Customer Engagement W5 — sending and statuses (owner "Agree, build W5", 14 Dec 2026; D-60, T-67).
--  * A server-side sender (every minute, after an approval / resume, or Send Now) claims a small batch of waiting people
--    from approved campaigns and sends each one its template through Meta. It sends only when WhatsApp is Live, between
--    08:00 and 20:00 East Africa Time, when the campaign's time has come, when Meta approved the template and while the
--    daily limit (Settings, default 250 people per 24 hours — answer 2) is not reached. Claiming first means no message
--    is sent twice.
--  * Each person is checked again just before their message: opted out / no longer agreed, messaged by another campaign
--    in 7 days, renewed (expired customers), voucher used / revoked / expired, lead converted or lost.
--  * Temporary failures are retried 3 times (about 5, 30 and 120 minutes); permanent ones fail at once (answer 3).
--  * Pause / Resume / Cancel the rest by the Marketing Manager or a Super Admin, no new approval (answer 4). A template
--    Meta paused, disabled or rejected — or that was switched off — pauses the campaign itself (answer 5).
--  * Meta's updates (sent, delivered, read, failed) and STOP / JOOJI replies (opt-out at once — answer 6) arrive at the
--    webhook; only the message id and status are logged, never message text. Creators are told when a campaign
--    completes or pauses itself (answer 7).
--  * The sender and the webhook run without a signed-in person: they use the server's secret key and may call ONLY the
--    whatsapp_send_* / whatsapp_status_* / whatsapp_stop_* functions below, which only service_role may run (T-67).
--  * Test sends (answer 1) go to the test numbers only, from the campaign page, and are logged.

-- ---------------------------------------------------------------------------
-- Settings: the daily limit and when Meta last sent an update
-- ---------------------------------------------------------------------------
alter table public.whatsapp_config add column daily_limit int not null default 250 check (daily_limit between 1 and 100000);
alter table public.whatsapp_config add column last_status_at timestamptz;

drop function public.whatsapp_config_save(text, text[], text);
create or replace function public.whatsapp_config_save(p_mode text, p_test_numbers text[], p_support text, p_daily_limit int default null)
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
  if p_daily_limit is not null and p_daily_limit not between 1 and 100000 then raise exception 'WA_DAILY_LIMIT'; end if;

  select * into v_old from public.whatsapp_config where id for update;
  update public.whatsapp_config
     set mode = p_mode, test_numbers = v_numbers, support_contact = nullif(btrim(coalesce(p_support, '')), ''),
         daily_limit = coalesce(p_daily_limit, daily_limit), updated_by = auth.uid()
   where id;
  perform app.log_activity('whatsapp.settings', 'whatsapp_config', null,
    jsonb_build_object('mode_from', v_old.mode, 'mode_to', p_mode, 'test_numbers', cardinality(v_numbers),
                       'daily_limit_from', v_old.daily_limit, 'daily_limit_to', coalesce(p_daily_limit, v_old.daily_limit)));
end;
$$;

-- ---------------------------------------------------------------------------
-- Campaigns: Sending, Paused, Completed
-- ---------------------------------------------------------------------------
alter table public.whatsapp_campaigns drop constraint whatsapp_campaigns_status_check;
alter table public.whatsapp_campaigns add constraint whatsapp_campaigns_status_check
  check (status in ('draft', 'pending', 'approved', 'sending', 'paused', 'completed', 'rejected', 'cancelled'));
alter table public.whatsapp_campaigns drop constraint whatsapp_campaigns_approved;
alter table public.whatsapp_campaigns add constraint whatsapp_campaigns_approved
  check (status not in ('approved', 'sending', 'paused', 'completed') or (decided_at is not null and eligible_count is not null));
alter table public.whatsapp_campaigns add column started_at timestamptz;
alter table public.whatsapp_campaigns add column completed_at timestamptz;
alter table public.whatsapp_campaigns add column paused_at timestamptz;
alter table public.whatsapp_campaigns add column paused_by uuid references public.user_profiles (id);
alter table public.whatsapp_campaigns add column pause_reason text check (pause_reason is null or pause_reason in ('manual', 'template'));
alter table public.whatsapp_campaigns add constraint whatsapp_campaigns_paused check ((status = 'paused') = (paused_at is not null));

alter table public.whatsapp_campaign_events drop constraint whatsapp_campaign_events_action_check;
alter table public.whatsapp_campaign_events add constraint whatsapp_campaign_events_action_check
  check (action in ('created', 'edited', 'submitted', 'approved', 'rejected', 'cancelled', 'duplicated', 'started', 'paused', 'resumed', 'completed', 'test_sent'));

-- ---------------------------------------------------------------------------
-- Recipients: each person's sending status
-- ---------------------------------------------------------------------------
alter table public.whatsapp_campaign_recipients drop constraint whatsapp_campaign_recipients_status_check;
alter table public.whatsapp_campaign_recipients add constraint whatsapp_campaign_recipients_status_check
  check (status in ('pending', 'sending', 'accepted', 'sent', 'delivered', 'read', 'failed', 'skipped', 'cancelled', 'left_out'));
alter table public.whatsapp_campaign_recipients add column attempts int not null default 0 check (attempts between 0 and 10);
alter table public.whatsapp_campaign_recipients add column next_try_at timestamptz;
alter table public.whatsapp_campaign_recipients add column claimed_at timestamptz;
alter table public.whatsapp_campaign_recipients add column meta_message_id text check (meta_message_id is null or length(meta_message_id) <= 200);
alter table public.whatsapp_campaign_recipients add column status_at timestamptz;
alter table public.whatsapp_campaign_recipients add column delivered_at timestamptz;
alter table public.whatsapp_campaign_recipients add column read_at timestamptz;
alter table public.whatsapp_campaign_recipients add column failed_at timestamptz;
alter table public.whatsapp_campaign_recipients add column error_category text check (error_category is null or error_category in (
  'auth', 'rate_limit', 'invalid_number', 'template', 'recipient_not_allowed', 'policy', 'network', 'timeout', 'not_configured', 'provider', 'unknown'));
alter table public.whatsapp_campaign_recipients add column error_code text check (error_code is null or length(error_code) <= 20);
alter table public.whatsapp_campaign_recipients add column skip_reason text check (skip_reason is null or skip_reason in (
  'opted_out', 'not_agreed', 'recent', 'renewed', 'voucher_closed', 'lead_closed', 'record_gone'));
alter table public.whatsapp_campaign_recipients add constraint whatsapp_campaign_recipients_skipped check ((status = 'skipped') = (skip_reason is not null));
create unique index whatsapp_campaign_recipients_message on public.whatsapp_campaign_recipients (meta_message_id) where meta_message_id is not null;
create index whatsapp_campaign_recipients_queue on public.whatsapp_campaign_recipients (campaign_id, status, next_try_at) where status in ('pending', 'sending');

-- Calls to Meta for campaigns are logged too (one row per attempt; never message text).
alter table public.whatsapp_api_log drop constraint whatsapp_api_log_operation_check;
alter table public.whatsapp_api_log add constraint whatsapp_api_log_operation_check
  check (operation in ('connection_check', 'test_message', 'template_submit', 'template_status', 'campaign_send', 'campaign_test'));

-- What Meta told us (statuses, STOP replies, other replies counted only). Message id and status only. Append-only.
create table public.whatsapp_webhook_log (
  id              uuid primary key default gen_random_uuid(),
  received_at     timestamptz not null default now(),
  kind            text not null check (kind in ('status', 'stop', 'message')),
  meta_message_id text check (meta_message_id is null or length(meta_message_id) <= 200),
  status          text check (status is null or status in ('sent', 'delivered', 'read', 'failed')),
  error_code      text check (error_code is null or length(error_code) <= 20),
  matched         boolean not null default false
);
comment on table public.whatsapp_webhook_log is
  'Updates from Meta''s WhatsApp webhook (W5, D-60): message statuses, STOP replies and a count of other replies. No message text, no phone numbers. Append-only.';
create index whatsapp_webhook_log_time_idx on public.whatsapp_webhook_log (received_at desc);
create trigger whatsapp_webhook_log_append_only before update or delete on public.whatsapp_webhook_log for each row execute function app.prevent_change();
create trigger whatsapp_webhook_log_no_truncate before truncate on public.whatsapp_webhook_log for each statement execute function app.prevent_change();
alter table public.whatsapp_webhook_log enable row level security;
revoke all on public.whatsapp_webhook_log from public, anon, authenticated;
grant select on public.whatsapp_webhook_log to authenticated;
create policy whatsapp_webhook_log_read on public.whatsapp_webhook_log for select to authenticated
  using (app.is_active_user() and app.has_permission('whatsapp.settings'));
select app.enable_change_log('public.whatsapp_webhook_log');

-- Completed / paused-by-itself notifications (answer 7).
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in ('sale_pending', 'sale_approved',
  'sale_rejected', 'switch_pending', 'switch_approved', 'switch_rejected', 'stock_to_accept', 'audit_alert', 'audit_case_assigned',
  'refund_pending', 'refund_approved', 'refund_rejected', 'refund_return',
  'leave_pending', 'leave_approved', 'leave_rejected', 'leave_cancelled', 'voucher_redeemed',
  'lead_follow_up_due', 'lead_converted', 'lead_assigned',
  'wa_campaign_pending', 'wa_campaign_approved', 'wa_campaign_rejected', 'wa_campaign_completed', 'wa_campaign_paused'));

-- ---------------------------------------------------------------------------
-- The rules
-- ---------------------------------------------------------------------------
-- The time of day in East Africa Time (its own function so the tests can fix the clock).
create or replace function app.whatsapp_local_time()
returns time
language sql
stable
set search_path = ''
as $$
  select (now() at time zone 'Africa/Mogadishu')::time
$$;

-- Whether the sender may send at all right now: off (not Live) · hours (outside 08:00–20:00 EAT) · limit (the daily
-- limit is used up) · ok. With how many people may still be messaged in this 24 hours.
create or replace function app.whatsapp_sender_state()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with cfg as (select c.mode, c.daily_limit from public.whatsapp_config c where c.id),
  used as (select count(distinct r.phone)::int as n from public.whatsapp_campaign_recipients r where r.sent_at > now() - interval '24 hours'),
  t as (select app.whatsapp_local_time() as local_time)
  select jsonb_build_object(
    'state', case when cfg.mode <> 'live' then 'off'
                  when t.local_time < time '08:00' or t.local_time >= time '20:00' then 'hours'
                  when used.n >= cfg.daily_limit then 'limit'
                  else 'ok' end,
    'mode', cfg.mode, 'daily_limit', cfg.daily_limit, 'used', used.n, 'left', greatest(cfg.daily_limit - used.n, 0),
    'next_free_at', (select min(r.sent_at) + interval '24 hours' from public.whatsapp_campaign_recipients r where r.sent_at > now() - interval '24 hours'))
  from cfg, used, t
$$;

-- Why a campaign is waiting (null = it may send now, given the sender state): scheduled · template_waiting ·
-- template_problem (paused / disabled / rejected / switched off at Meta or here).
create or replace function app.whatsapp_campaign_block(p_campaign public.whatsapp_campaigns)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_campaign.send_at is not null and p_campaign.send_at > now() then 'scheduled'
    when t.status in ('rejected', 'paused', 'disabled') or (t.status = 'approved' and not t.is_active) then 'template_problem'
    when t.status <> 'approved' then 'template_waiting'
  end
  from public.whatsapp_templates t where t.id = p_campaign.template_id
$$;

-- Why one person must not get their message any more (null = send it). Checked just before sending.
create or replace function app.whatsapp_recheck(p_campaign public.whatsapp_campaigns, p_r public.whatsapp_campaign_recipients)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_state text := app.whatsapp_consent_state(p_r.phone);
begin
  if v_state = 'opted_out' then return 'opted_out'; end if;
  if v_state <> 'agreed' then return 'not_agreed'; end if;
  if exists (select 1 from public.whatsapp_campaign_recipients o
             where o.phone = p_r.phone and o.campaign_id <> p_campaign.id and o.sent_at > now() - interval '7 days') then
    return 'recent';
  end if;
  if p_r.source_type = 'customer' then
    if exists (select 1 from public.sales s where s.customer_id = p_r.source_id
               and (s.status = 'pending_approval' or (s.status = 'approved' and s.approved_at > p_campaign.decided_at))) then
      return 'renewed';
    end if;
  elsif p_r.source_type = 'voucher' then
    if not exists (select 1 from public.vouchers v join public.voucher_campaigns c on c.id = v.campaign_id
                   where v.id = p_r.source_id and v.status = 'distributed' and c.expiry_date >= (now() at time zone 'Africa/Mogadishu')::date) then
      return 'voucher_closed';
    end if;
  elsif p_r.source_type = 'lead' then
    if not exists (select 1 from public.leads l where l.id = p_r.source_id
                   and (l.outcome = 'open' or (l.outcome = 'lost' and coalesce((p_campaign.filters ->> 'include_lost')::boolean, false)))) then
      return 'lead_closed';
    end if;
  elsif p_r.source_type = 'survey' then
    if not exists (select 1 from public.survey_submissions s where s.id = p_r.source_id and not s.deleted_in_kobo) then
      return 'record_gone';
    end if;
  end if;
  return null;
end;
$$;

create or replace function app.whatsapp_campaign_auto_pause(p_campaign public.whatsapp_campaigns)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.whatsapp_campaigns set status = 'paused', paused_at = now(), paused_by = null, pause_reason = 'template'
   where id = p_campaign.id and status in ('approved', 'sending');
  if found then
    insert into public.whatsapp_campaign_events (campaign_id, action, details, actor_id)
    values (p_campaign.id, 'paused', jsonb_build_object('reason', 'template'), null);
    perform app.notify(p_campaign.created_by, 'wa_campaign_paused', 'whatsapp_campaigns', p_campaign.id,
                       jsonb_build_object('campaign', p_campaign.name));
  end if;
end;
$$;

-- A campaign with nobody left to send to is Completed (and its creator told).
create or replace function app.whatsapp_campaign_maybe_complete(p_campaign uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.whatsapp_campaigns;
begin
  select * into v_c from public.whatsapp_campaigns where id = p_campaign for update;
  if v_c.status not in ('approved', 'sending') then return; end if;
  if exists (select 1 from public.whatsapp_campaign_recipients where campaign_id = p_campaign and status in ('pending', 'sending')) then return; end if;
  update public.whatsapp_campaigns set status = 'completed', completed_at = now() where id = p_campaign;
  insert into public.whatsapp_campaign_events (campaign_id, action, details, actor_id) values (p_campaign, 'completed', '{}'::jsonb, null);
  perform app.notify(v_c.created_by, 'wa_campaign_completed', 'whatsapp_campaigns', p_campaign, jsonb_build_object('campaign', v_c.name));
end;
$$;

-- ---------------------------------------------------------------------------
-- The sender (service_role only)
-- ---------------------------------------------------------------------------
-- Claim up to p_limit people to send to now. Returns the sender state and, for each person claimed, what Meta needs.
create or replace function public.whatsapp_send_claim(p_limit int)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_state jsonb := app.whatsapp_sender_state();
  v_left int;
  v_c public.whatsapp_campaigns;
  v_r public.whatsapp_campaign_recipients;
  v_block text;
  v_skip text;
  v_items jsonb := '[]'::jsonb;
  v_n int := 0;
begin
  -- A claim older than 10 minutes never got its answer (the sender stopped half-way): its result is unknown, so it is
  -- marked failed rather than sent again (never twice).
  update public.whatsapp_campaign_recipients
     set status = 'failed', failed_at = now(), status_at = now(), error_category = 'unknown'
   where status = 'sending' and claimed_at < now() - interval '10 minutes';

  if v_state ->> 'state' <> 'ok' then return jsonb_build_object('state', v_state, 'items', v_items); end if;
  v_left := least(greatest(coalesce(p_limit, 0), 0), 50, (v_state ->> 'left')::int);

  for v_c in select * from public.whatsapp_campaigns where status in ('approved', 'sending') order by decided_at, id for update skip locked loop
    exit when v_n >= v_left;
    v_block := app.whatsapp_campaign_block(v_c);
    if v_block = 'template_problem' then
      perform app.whatsapp_campaign_auto_pause(v_c);
      continue;
    end if;
    if v_block is not null then continue; end if;

    for v_r in select * from public.whatsapp_campaign_recipients
               where campaign_id = v_c.id and status = 'pending' and (next_try_at is null or next_try_at <= now())
               order by attempts, full_name, id
               for update skip locked loop
      exit when v_n >= v_left;
      v_skip := app.whatsapp_recheck(v_c, v_r);
      if v_skip is not null then
        update public.whatsapp_campaign_recipients set status = 'skipped', skip_reason = v_skip, status_at = now() where id = v_r.id;
        continue;
      end if;
      -- The same number already claimed in this round (another campaign) waits for the next round.
      if exists (select 1 from jsonb_array_elements(v_items) i where i ->> 'phone' = v_r.phone) then continue; end if;
      update public.whatsapp_campaign_recipients set status = 'sending', claimed_at = now(), attempts = attempts + 1, status_at = now()
       where id = v_r.id;
      v_items := v_items || jsonb_build_object(
        'id', v_r.id, 'campaign_id', v_c.id, 'phone', v_r.phone, 'vars', v_r.vars,
        'template', (select jsonb_build_object('meta_name', t.meta_name, 'language', t.language, 'header', t.header, 'body', t.body)
                     from public.whatsapp_templates t where t.id = v_c.template_id));
      v_n := v_n + 1;
    end loop;

    if v_c.status = 'approved' and exists (select 1 from public.whatsapp_campaign_recipients where campaign_id = v_c.id and status = 'sending') then
      update public.whatsapp_campaigns set status = 'sending', started_at = coalesce(started_at, now()) where id = v_c.id;
      insert into public.whatsapp_campaign_events (campaign_id, action, details, actor_id) values (v_c.id, 'started', '{}'::jsonb, null);
    end if;
    perform app.whatsapp_campaign_maybe_complete(v_c.id);
  end loop;
  return jsonb_build_object('state', v_state, 'items', v_items);
end;
$$;

-- The answer for one claimed person. Temporary problems are retried (5 / 30 / 120 minutes, 3 retries); a problem with
-- the keys or set-up waits without using a try; a template problem pauses the campaign; anything else fails.
create or replace function public.whatsapp_send_result(p_id uuid, p_ok boolean, p_message_id text, p_http int, p_category text, p_code text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_r public.whatsapp_campaign_recipients;
  v_c public.whatsapp_campaigns;
begin
  select * into v_r from public.whatsapp_campaign_recipients where id = p_id for update;
  if not found or v_r.status <> 'sending' then raise exception 'WA_NOT_FOUND'; end if;
  select * into v_c from public.whatsapp_campaigns where id = v_r.campaign_id;
  insert into public.whatsapp_api_log (operation, ok, http_status, error_category, error_code, meta_message_id, details, actor_id)
  values ('campaign_send', p_ok, p_http, case when p_ok then null else coalesce(p_category, 'unknown') end, left(p_code, 20), left(p_message_id, 200),
          jsonb_build_object('campaign_id', v_r.campaign_id, 'recipient_id', v_r.id, 'attempt', v_r.attempts), null);

  if p_ok and coalesce(p_message_id, '') <> '' then
    update public.whatsapp_campaign_recipients
       set status = 'accepted', meta_message_id = left(p_message_id, 200), sent_at = now(), status_at = now(),
           error_category = null, error_code = null, next_try_at = null
     where id = p_id;
  elsif coalesce(p_category, 'unknown') in ('auth', 'not_configured') then
    update public.whatsapp_campaign_recipients
       set status = 'pending', attempts = greatest(attempts - 1, 0), next_try_at = now() + interval '5 minutes', status_at = now(),
           error_category = p_category, error_code = left(p_code, 20)
     where id = p_id;
  elsif p_category = 'template' then
    update public.whatsapp_campaign_recipients
       set status = 'pending', attempts = greatest(attempts - 1, 0), next_try_at = null, status_at = now(), error_category = p_category, error_code = left(p_code, 20)
     where id = p_id;
    perform app.whatsapp_campaign_auto_pause(v_c);
  elsif coalesce(p_category, 'unknown') in ('rate_limit', 'network', 'timeout', 'provider', 'unknown') and v_r.attempts < 4 then
    update public.whatsapp_campaign_recipients
       set status = 'pending', status_at = now(), error_category = coalesce(p_category, 'unknown'), error_code = left(p_code, 20),
           next_try_at = now() + case v_r.attempts when 1 then interval '5 minutes' when 2 then interval '30 minutes' else interval '120 minutes' end
     where id = p_id;
  else
    update public.whatsapp_campaign_recipients
       set status = 'failed', failed_at = now(), status_at = now(), error_category = coalesce(p_category, 'unknown'), error_code = left(p_code, 20),
           next_try_at = null
     where id = p_id;
  end if;
  perform app.whatsapp_campaign_maybe_complete(v_r.campaign_id);
end;
$$;

-- A status from Meta's webhook for one message. Statuses only move forward (sent → delivered → read); failed is kept
-- unless the message was already delivered or read.
create or replace function public.whatsapp_status_update(p_message_id text, p_status text, p_at timestamptz, p_code text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_r public.whatsapp_campaign_recipients;
  v_rank int := case p_status when 'sent' then 1 when 'delivered' then 2 when 'read' then 3 else 0 end;
  v_now_rank int;
  v_at timestamptz := least(coalesce(p_at, now()), now());
begin
  if p_status is null or p_status not in ('sent', 'delivered', 'read', 'failed') or coalesce(p_message_id, '') = '' then return false; end if;
  select * into v_r from public.whatsapp_campaign_recipients where meta_message_id = left(p_message_id, 200) for update;
  insert into public.whatsapp_webhook_log (kind, meta_message_id, status, error_code, matched)
  values ('status', left(p_message_id, 200), p_status, left(p_code, 20), v_r.id is not null);
  update public.whatsapp_config set last_status_at = now() where id;
  if v_r.id is null then return false; end if;
  v_now_rank := case v_r.status when 'sent' then 1 when 'delivered' then 2 when 'read' then 3 else 0 end;

  if p_status = 'failed' then
    if v_r.status in ('accepted', 'sent') then
      update public.whatsapp_campaign_recipients
         set status = 'failed', failed_at = v_at, status_at = v_at, error_category = 'provider', error_code = left(p_code, 20)
       where id = v_r.id;
    end if;
  elsif v_r.status in ('accepted', 'sent', 'delivered', 'read') and v_rank > v_now_rank then
    update public.whatsapp_campaign_recipients
       set status = p_status, status_at = v_at,
           delivered_at = case when p_status in ('delivered', 'read') then coalesce(delivered_at, v_at) else delivered_at end,
           read_at = case when p_status = 'read' then v_at else read_at end
     where id = v_r.id;
  end if;
  return true;
end;
$$;

-- A reply that is just STOP or JOOJI: the number is opted out at once (if not already). p_phone as Meta sends it.
create or replace function public.whatsapp_stop_received(p_phone text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text := '+' || regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_new boolean := false;
begin
  if v_phone ~ '^\+252[1-9][0-9]{6,8}$' and not exists (select 1 from public.whatsapp_opt_outs where phone = v_phone and removed_at is null) then
    insert into public.whatsapp_opt_outs (phone, reason, note, added_by) values (v_phone, 'stop_reply', null, null);
    v_new := true;
  end if;
  insert into public.whatsapp_webhook_log (kind, matched) values ('stop', v_new);
  update public.whatsapp_config set last_status_at = now() where id;
  return v_new;
end;
$$;

-- Any other reply: counted only (the Inbox keeps replies from W6).
create or replace function public.whatsapp_message_received()
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.whatsapp_webhook_log (kind) values ('message');
  update public.whatsapp_config set last_status_at = now() where id;
$$;

-- ---------------------------------------------------------------------------
-- People: pause, resume, cancel the rest, test sends
-- ---------------------------------------------------------------------------
create or replace function public.whatsapp_campaign_pause(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_whatsapp('whatsapp.campaigns');
  update public.whatsapp_campaigns set status = 'paused', paused_at = now(), paused_by = auth.uid(), pause_reason = 'manual', updated_by = auth.uid()
   where id = p_id and status in ('approved', 'sending');
  if not found then raise exception 'WA_CAMPAIGN_STATE'; end if;
  perform app.whatsapp_campaign_event(p_id, 'paused', jsonb_build_object('reason', 'manual'));
  perform app.log_activity('whatsapp.campaign_paused', 'whatsapp_campaigns', p_id, '{}'::jsonb);
end;
$$;

create or replace function public.whatsapp_campaign_resume(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.whatsapp_campaigns;
begin
  perform app.require_whatsapp('whatsapp.campaigns');
  select * into v_c from public.whatsapp_campaigns where id = p_id for update;
  if not found or v_c.status <> 'paused' then raise exception 'WA_CAMPAIGN_STATE'; end if;
  if app.whatsapp_campaign_block(v_c) = 'template_problem' then raise exception 'WA_CAMPAIGN_TEMPLATE_STATUS'; end if;
  update public.whatsapp_campaigns
     set status = case when started_at is null then 'approved' else 'sending' end, paused_at = null, paused_by = null, pause_reason = null,
         updated_by = auth.uid()
   where id = p_id;
  -- People held back by a template problem try again now.
  update public.whatsapp_campaign_recipients set next_try_at = null where campaign_id = p_id and status = 'pending' and error_category = 'template';
  perform app.whatsapp_campaign_event(p_id, 'resumed', '{}'::jsonb);
  perform app.log_activity('whatsapp.campaign_resumed', 'whatsapp_campaigns', p_id, '{}'::jsonb);
  perform app.whatsapp_campaign_maybe_complete(p_id);
end;
$$;

-- Cancel (W4) now also stops a Sending or Paused campaign: everyone not yet sent is cancelled; sent messages stay.
create or replace function public.whatsapp_campaign_cancel(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.whatsapp_campaigns;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  perform app.require_whatsapp('whatsapp.campaigns');
  if length(v_reason) not between 3 and 300 then raise exception 'WA_CAMPAIGN_REASON'; end if;
  select * into v_c from public.whatsapp_campaigns where id = p_id for update;
  if not found then raise exception 'WA_NOT_FOUND'; end if;
  if v_c.status not in ('draft', 'pending', 'rejected', 'approved', 'sending', 'paused') then raise exception 'WA_CAMPAIGN_STATE'; end if;
  update public.whatsapp_campaigns
     set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = v_reason, paused_at = null, paused_by = null,
         pause_reason = null, updated_by = auth.uid()
   where id = p_id;
  update public.whatsapp_campaign_recipients set status = 'cancelled', status_at = now(), next_try_at = null
   where campaign_id = p_id and status = 'pending';
  perform app.whatsapp_campaign_event(p_id, 'cancelled', jsonb_build_object('reason', v_reason, 'from', v_c.status));
  perform app.log_activity('whatsapp.campaign_cancelled', 'whatsapp_campaigns', p_id, jsonb_build_object('from', v_c.status));
end;
$$;

-- What a test send needs: the mode, the test numbers, the template (approved by Meta) and the first person's values.
create or replace function public.whatsapp_campaign_test_info(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_c public.whatsapp_campaigns;
  v_cfg public.whatsapp_config;
  v_t public.whatsapp_templates;
  v_vars jsonb;
begin
  perform app.require_whatsapp('whatsapp.campaigns');
  select * into v_c from public.whatsapp_campaigns where id = p_id;
  if not found then raise exception 'WA_NOT_FOUND'; end if;
  select * into v_cfg from public.whatsapp_config where id;
  select * into v_t from public.whatsapp_templates where id = v_c.template_id;
  if v_cfg.mode = 'off' or cardinality(v_cfg.test_numbers) = 0 then raise exception 'WA_TEST_OFF'; end if;
  if v_t.status <> 'approved' or v_t.meta_name is null then raise exception 'WA_CAMPAIGN_TEMPLATE_WAITING'; end if;
  select r.vars into v_vars from public.whatsapp_campaign_recipients r where r.campaign_id = p_id and r.excluded is null order by r.full_name limit 1;
  if v_vars is null then
    v_vars := (app.whatsapp_campaign_summary(v_c.id, v_c.audience, v_c.filters, v_c.template_id) -> 'sample' -> 0 -> 'vars');
  end if;
  if v_vars is null then raise exception 'WA_CAMPAIGN_EMPTY'; end if;
  return jsonb_build_object('numbers', to_jsonb(v_cfg.test_numbers), 'vars', v_vars,
                            'template', jsonb_build_object('meta_name', v_t.meta_name, 'language', v_t.language, 'header', v_t.header, 'body', v_t.body));
end;
$$;

-- Record one test send (to a test number only) on the Meta log and the campaign's history.
create or replace function public.whatsapp_campaign_test_log(p_id uuid, p_phone text, p_ok boolean, p_http int, p_category text, p_code text, p_message_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_whatsapp('whatsapp.campaigns');
  if not exists (select 1 from public.whatsapp_campaigns where id = p_id) then raise exception 'WA_NOT_FOUND'; end if;
  if not exists (select 1 from public.whatsapp_config c where c.id and p_phone = any (c.test_numbers)) then raise exception 'WA_TEST_NUMBERS'; end if;
  insert into public.whatsapp_api_log (operation, ok, http_status, error_category, error_code, meta_message_id, details, actor_id)
  values ('campaign_test', coalesce(p_ok, false), p_http, case when p_ok then null else coalesce(p_category, 'unknown') end, left(p_code, 20),
          left(p_message_id, 200), jsonb_build_object('campaign_id', p_id), auth.uid());
  perform app.whatsapp_campaign_event(p_id, 'test_sent', jsonb_build_object('ok', coalesce(p_ok, false), 'category', p_category));
end;
$$;

-- ---------------------------------------------------------------------------
-- Reads: progress on the campaign page and list; the sender's state
-- ---------------------------------------------------------------------------
create or replace function app.whatsapp_campaign_progress(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'waiting', count(*) filter (where status in ('pending', 'sending')),
    'accepted', count(*) filter (where status = 'accepted'),
    'sent', count(*) filter (where status = 'sent'),
    'delivered', count(*) filter (where status = 'delivered'),
    'read', count(*) filter (where status = 'read'),
    'failed', count(*) filter (where status = 'failed'),
    'skipped', count(*) filter (where status = 'skipped'),
    'cancelled', count(*) filter (where status = 'cancelled'),
    'out', count(*) filter (where status in ('accepted', 'sent', 'delivered', 'read')),
    'retrying', count(*) filter (where status = 'pending' and next_try_at > now()))
  from public.whatsapp_campaign_recipients where campaign_id = p_id and excluded is null
$$;

create or replace function public.whatsapp_campaign_get(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_out jsonb;
begin
  if not app.is_active_user() or not (app.has_permission('whatsapp.campaigns') or app.has_permission('whatsapp.campaigns_approve')) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select jsonb_build_object(
           'campaign', to_jsonb(c) || jsonb_build_object(
             'audience_name', a.name, 'audience_active', a.is_active,
             'created_by_name', (select full_name from public.user_profiles where id = c.created_by),
             'submitted_by_name', (select full_name from public.user_profiles where id = c.submitted_by),
             'decided_by_name', (select full_name from public.user_profiles where id = c.decided_by),
             'cancelled_by_name', (select full_name from public.user_profiles where id = c.cancelled_by),
             'paused_by_name', (select full_name from public.user_profiles where id = c.paused_by)),
           'template', jsonb_build_object('id', t.id, 'name', t.name, 'status', t.status, 'is_active', t.is_active, 'category', t.category,
                                          'language', t.language, 'header', t.header, 'body', t.body, 'footer', t.footer),
           'progress', app.whatsapp_campaign_progress(c.id),
           'block', app.whatsapp_campaign_block(c),
           'sender', app.whatsapp_sender_state(),
           'events', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'action', e.action, 'details', e.details, 'occurred_at', e.occurred_at,
                                                                   'actor', u.full_name) order by e.occurred_at desc)
                               from public.whatsapp_campaign_events e left join public.user_profiles u on u.id = e.actor_id
                               where e.campaign_id = c.id), '[]'::jsonb))
    into v_out
  from public.whatsapp_campaigns c
  join public.whatsapp_audiences a on a.id = c.audience_id
  join public.whatsapp_templates t on t.id = c.template_id
  where c.id = p_id;
  return v_out;
end;
$$;

create or replace function public.whatsapp_campaign_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_active_user() or not (app.has_permission('whatsapp.campaigns') or app.has_permission('whatsapp.campaigns_approve')) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', c.id, 'name', c.name, 'audience', c.audience, 'audience_name', a.name, 'template_name', t.name, 'template_status', t.status,
             'send_at', c.send_at, 'status', c.status, 'eligible_count', c.eligible_count, 'created_by', c.created_by, 'submitted_by', c.submitted_by,
             'created_by_name', u.full_name, 'updated_at', c.updated_at,
             'sent_count', (select count(*) from public.whatsapp_campaign_recipients r
                            where r.campaign_id = c.id and r.status in ('accepted', 'sent', 'delivered', 'read'))) order by c.updated_at desc)
    from (select * from public.whatsapp_campaigns order by updated_at desc limit 300) c
    join public.whatsapp_audiences a on a.id = c.audience_id
    join public.whatsapp_templates t on t.id = c.template_id
    left join public.user_profiles u on u.id = c.created_by), '[]'::jsonb);
end;
$$;

-- Settings → WhatsApp: the sender's state and when Meta last sent an update (Super Admin).
create or replace function public.whatsapp_sender_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_whatsapp('whatsapp.settings');
  return app.whatsapp_sender_state() || jsonb_build_object(
    'last_status_at', (select last_status_at from public.whatsapp_config where id),
    'sending', (select count(*) from public.whatsapp_campaigns where status in ('approved', 'sending')));
end;
$$;

revoke all on function app.whatsapp_local_time(), app.whatsapp_sender_state(), app.whatsapp_campaign_block(public.whatsapp_campaigns),
  app.whatsapp_recheck(public.whatsapp_campaigns, public.whatsapp_campaign_recipients), app.whatsapp_campaign_auto_pause(public.whatsapp_campaigns),
  app.whatsapp_campaign_maybe_complete(uuid), app.whatsapp_campaign_progress(uuid) from public, anon;
-- Sender and webhook: service_role only (T-67).
revoke execute on function public.whatsapp_send_claim(int), public.whatsapp_send_result(uuid, boolean, text, int, text, text),
  public.whatsapp_status_update(text, text, timestamptz, text), public.whatsapp_stop_received(text), public.whatsapp_message_received()
  from public, anon, authenticated;
grant execute on function public.whatsapp_send_claim(int), public.whatsapp_send_result(uuid, boolean, text, int, text, text),
  public.whatsapp_status_update(text, text, timestamptz, text), public.whatsapp_stop_received(text), public.whatsapp_message_received()
  to service_role;
-- People: signed-in users through their permissions.
revoke execute on function public.whatsapp_config_save(text, text[], text, int), public.whatsapp_campaign_pause(uuid), public.whatsapp_campaign_resume(uuid),
  public.whatsapp_campaign_cancel(uuid, text), public.whatsapp_campaign_test_info(uuid),
  public.whatsapp_campaign_test_log(uuid, text, boolean, int, text, text, text), public.whatsapp_campaign_get(uuid), public.whatsapp_campaign_list(),
  public.whatsapp_sender_overview()
  from public, anon, authenticated, service_role;
grant execute on function public.whatsapp_config_save(text, text[], text, int), public.whatsapp_campaign_pause(uuid), public.whatsapp_campaign_resume(uuid),
  public.whatsapp_campaign_cancel(uuid, text), public.whatsapp_campaign_test_info(uuid),
  public.whatsapp_campaign_test_log(uuid, text, boolean, int, text, text, text), public.whatsapp_campaign_get(uuid), public.whatsapp_campaign_list(),
  public.whatsapp_sender_overview()
  to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20270102090000', 'whatsapp_sending');

commit;

select 'Applied 20270102090000_whatsapp_sending successfully' as result;
