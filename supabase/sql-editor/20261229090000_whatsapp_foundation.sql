-- =====================================================================================
-- Sogasho Outdoor — database change 20261229090000_whatsapp_foundation
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261229090000_whatsapp_foundation.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261229090000') then
    raise exception 'Already applied: 20261229090000_whatsapp_foundation. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261228090000') then
    raise exception 'Apply 20261228090000_lead_report first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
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
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261229090000', 'whatsapp_foundation');

commit;

select 'Applied 20261229090000_whatsapp_foundation successfully' as result;
