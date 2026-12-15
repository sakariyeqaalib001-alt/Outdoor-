-- =====================================================================================
-- Sogasho Outdoor — database change 20270103090000_whatsapp_inbox
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20270103090000_whatsapp_inbox.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20270103090000') then
    raise exception 'Already applied: 20270103090000_whatsapp_inbox. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20270102090000') then
    raise exception 'Apply 20270102090000_whatsapp_sending first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
-- WhatsApp Customer Engagement W6 — the shared Inbox (owner "Agree, build W6", 15 Dec 2026; D-60, T-68).
--  * Customer replies arrive through Meta's webhook (W5) and are kept as conversations: one per phone number. Meta's
--    Cloud API supports this (VRD §9 dependency checked): incoming messages, free replies for 24 hours after the
--    customer's last message, delivered / read ticks, and media kept by Meta for about 30 days.
--  * The Follow-up Team answers (D-60); the Marketing Manager (and Super Admins) assign, reassign and take over.
--    Answer 1: the team sees New (unassigned) conversations and their own, and may Take one. Answer 2: New → Open →
--    Waiting for Customer → Resolved; a customer writing again reopens it. Answer 3: after 24 hours the reply box
--    closes (Meta allows only templates then). Answer 4: photos / voice / documents are opened from Meta when asked,
--    never copied; replies are text only. Answer 5: the person handling it marks the customer's messages read at Meta.
--    Answer 6: the handler is told once per batch of new messages; New conversations are counted for managers.
--    Answer 7: "Customer Asked to Stop" opts the number out.
--  * Only the person a conversation is assigned to replies; managers take it over first. Internal notes are never sent.
--  * The webhook (secret key, T-67) may now also call public.whatsapp_inbound_message (T-68).

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------
insert into public.permissions (key, module, description, sort_order) values
  ('whatsapp.inbox',        'whatsapp', 'Read and answer WhatsApp conversations (new ones and those assigned to you)', 197),
  ('whatsapp.inbox_assign', 'whatsapp', 'See every WhatsApp conversation; assign, reassign and take over', 198)
on conflict (key) do nothing;

insert into public.role_permissions (role_key, permission_key, scope) values
  ('super_admin',       'whatsapp.inbox',        'all'),
  ('super_admin',       'whatsapp.inbox_assign', 'all'),
  ('marketing_manager', 'whatsapp.inbox',        'all'),
  ('marketing_manager', 'whatsapp.inbox_assign', 'all'),
  ('follow_up',         'whatsapp.inbox',        'all')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.whatsapp_conversations (
  id               uuid primary key default gen_random_uuid(),
  phone            text not null unique check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  profile_name     text check (profile_name is null or length(profile_name) <= 100),
  status           text not null default 'new' check (status in ('new', 'open', 'waiting', 'resolved')),
  assigned_to      uuid references public.user_profiles (id),
  assigned_at      timestamptz,
  last_message_at  timestamptz not null default now(),
  last_inbound_at  timestamptz,
  last_outbound_at timestamptz,
  last_preview     text check (last_preview is null or length(last_preview) <= 140),
  unread_count     int not null default 0 check (unread_count >= 0),
  seen_at          timestamptz,
  notified_at      timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  updated_by       uuid,
  constraint whatsapp_conversations_new check ((status = 'new') = (assigned_to is null))
);
comment on table public.whatsapp_conversations is
  'WhatsApp conversations (W6, D-60): one per phone number, assigned to one person who answers. Never deleted.';
create index whatsapp_conversations_list_idx on public.whatsapp_conversations (status, last_message_at desc);
create index whatsapp_conversations_mine_idx on public.whatsapp_conversations (assigned_to, last_message_at desc);
create trigger whatsapp_conversations_touch before update on public.whatsapp_conversations for each row execute function app.touch_updated();
create trigger whatsapp_conversations_no_delete before delete on public.whatsapp_conversations for each row execute function app.prevent_change();

create table public.whatsapp_messages (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.whatsapp_conversations (id),
  direction       text not null check (direction in ('in', 'out')),
  kind            text not null check (kind in ('text', 'image', 'audio', 'video', 'document', 'sticker', 'location', 'contacts', 'button',
                                                 'interactive', 'reaction', 'unsupported')),
  body            text check (body is null or length(body) <= 4096),
  media_id        text check (media_id is null or media_id ~ '^[0-9A-Za-z_.-]{1,100}$'),
  media_mime      text check (media_mime is null or length(media_mime) <= 100),
  media_name      text check (media_name is null or length(media_name) <= 200),
  meta_message_id text unique check (meta_message_id is null or length(meta_message_id) <= 200),
  status          text check (status is null or status in ('sending', 'accepted', 'sent', 'delivered', 'read', 'failed')),
  status_at       timestamptz,
  error_category  text check (error_category is null or length(error_category) <= 30),
  error_code      text check (error_code is null or length(error_code) <= 20),
  sent_by         uuid references public.user_profiles (id),
  created_at      timestamptz not null default now(),
  constraint whatsapp_messages_out check ((direction = 'out') = (status is not null) and (direction = 'in' or sent_by is not null))
);
comment on table public.whatsapp_messages is
  'Messages of WhatsApp conversations (W6): customer messages and staff replies. Media stays at Meta (only its id is kept). Never deleted.';
create index whatsapp_messages_thread_idx on public.whatsapp_messages (conversation_id, created_at);
create trigger whatsapp_messages_no_delete before delete on public.whatsapp_messages for each row execute function app.prevent_change();
create trigger whatsapp_messages_no_truncate before truncate on public.whatsapp_messages for each statement execute function app.prevent_change();

create table public.whatsapp_conversation_events (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.whatsapp_conversations (id),
  action          text not null check (action in ('taken', 'assigned', 'unassigned', 'status', 'note', 'opt_out', 'reopened')),
  details         jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  note            text check (note is null or length(note) between 1 and 2000),
  actor_id        uuid references public.user_profiles (id),
  occurred_at     timestamptz not null default now(),
  constraint whatsapp_conversation_events_note check ((action = 'note') = (note is not null))
);
comment on table public.whatsapp_conversation_events is
  'History of each WhatsApp conversation (W6): who took or assigned it, status changes, internal notes (never sent), opt-outs. Append-only.';
create index whatsapp_conversation_events_idx on public.whatsapp_conversation_events (conversation_id, occurred_at);
create trigger whatsapp_conversation_events_append_only before update or delete on public.whatsapp_conversation_events for each row execute function app.prevent_change();
create trigger whatsapp_conversation_events_no_truncate before truncate on public.whatsapp_conversation_events for each statement execute function app.prevent_change();

-- Who may see a conversation: managers all; the team the New ones and their own.
create or replace function app.whatsapp_conversation_visible(p_assigned uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_active_user() and (app.has_permission('whatsapp.inbox_assign')
         or (app.has_permission('whatsapp.inbox') and (p_assigned is null or p_assigned = auth.uid())))
$$;

alter table public.whatsapp_conversations enable row level security;
alter table public.whatsapp_messages enable row level security;
alter table public.whatsapp_conversation_events enable row level security;
revoke all on public.whatsapp_conversations, public.whatsapp_messages, public.whatsapp_conversation_events from public, anon, authenticated;
grant select on public.whatsapp_conversations, public.whatsapp_messages, public.whatsapp_conversation_events to authenticated;
create policy whatsapp_conversations_read on public.whatsapp_conversations for select to authenticated
  using (app.is_active_user() and app.whatsapp_conversation_visible(assigned_to));
create policy whatsapp_messages_read on public.whatsapp_messages for select to authenticated
  using (app.is_active_user() and exists (select 1 from public.whatsapp_conversations c
                                          where c.id = conversation_id and app.whatsapp_conversation_visible(c.assigned_to)));
create policy whatsapp_conversation_events_read on public.whatsapp_conversation_events for select to authenticated
  using (app.is_active_user() and exists (select 1 from public.whatsapp_conversations c
                                          where c.id = conversation_id and app.whatsapp_conversation_visible(c.assigned_to)));
select app.enable_change_log('public.whatsapp_conversations');
select app.enable_change_log('public.whatsapp_messages');
select app.enable_change_log('public.whatsapp_conversation_events');

alter table public.whatsapp_api_log drop constraint whatsapp_api_log_operation_check;
alter table public.whatsapp_api_log add constraint whatsapp_api_log_operation_check
  check (operation in ('connection_check', 'test_message', 'template_submit', 'template_status', 'campaign_send', 'campaign_test', 'inbox_reply'));

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in ('sale_pending', 'sale_approved',
  'sale_rejected', 'switch_pending', 'switch_approved', 'switch_rejected', 'stock_to_accept', 'audit_alert', 'audit_case_assigned',
  'refund_pending', 'refund_approved', 'refund_rejected', 'refund_return',
  'leave_pending', 'leave_approved', 'leave_rejected', 'leave_cancelled', 'voucher_redeemed',
  'lead_follow_up_due', 'lead_converted', 'lead_assigned',
  'wa_campaign_pending', 'wa_campaign_approved', 'wa_campaign_rejected', 'wa_campaign_completed', 'wa_campaign_paused',
  'wa_inbox_message', 'wa_inbox_assigned'));
alter table public.notifications drop constraint notifications_entity_type_check;
alter table public.notifications add constraint notifications_entity_type_check
  check (entity_type in ('sales', 'product_switches', 'stock_transfers', 'audit_cases', 'refunds', 'leave_requests', 'vouchers', 'leads',
                         'whatsapp_campaigns', 'whatsapp_conversations'));

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function app.whatsapp_conversation_event(p_conversation uuid, p_action text, p_details jsonb, p_note text default null)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.whatsapp_conversation_events (conversation_id, action, details, note, actor_id)
  values (p_conversation, p_action, coalesce(p_details, '{}'::jsonb), p_note, auth.uid());
$$;

-- A short line for the list (never more than 140 characters).
create or replace function app.whatsapp_preview(p_kind text, p_body text)
returns text
language sql
immutable
set search_path = ''
as $$
  select left(coalesce(nullif(btrim(regexp_replace(coalesce(p_body, ''), '\s+', ' ', 'g')), ''), '[' || p_kind || ']'), 140)
$$;

-- The best name we have for a number: our customer, a lead, a voucher holder — else WhatsApp's profile name.
create or replace function app.whatsapp_contact_name(p_phone text, p_profile text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select c.full_name from public.customer_identifiers ci join public.customers c on c.id = ci.customer_id
      where ci.kind = 'phone' and ci.is_current and ci.value = p_phone limit 1),
    (select l.full_name from public.leads l where l.phone = p_phone order by l.created_at desc limit 1),
    (select v.customer_name from public.vouchers v where v.customer_phone = p_phone and v.customer_name is not null order by v.distributed_at desc nulls last limit 1),
    nullif(btrim(p_profile), ''))
$$;

-- What our records say about a number (answer: never copied, read each time).
create or replace function app.whatsapp_contact_context(p_phone text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with cust as (
    select c.id, c.full_name from public.customer_identifiers ci join public.customers c on c.id = ci.customer_id
    where ci.kind = 'phone' and ci.is_current and ci.value = p_phone limit 1
  ),
  sale as (
    select s.*, pr.code as product, br.name as branch, ct.name as city
    from public.sales s join cust on cust.id = s.customer_id
    join public.products pr on pr.id = s.product_id join public.branches br on br.id = s.branch_id join public.cities ct on ct.id = s.city_id
    where s.status in ('approved', 'pending_approval') order by coalesce(s.approved_at, s.submitted_at) desc limit 1
  )
  select jsonb_build_object(
    'customer', (select jsonb_build_object('id', cust.id, 'name', cust.full_name) from cust),
    'sale', (select jsonb_build_object('id', sale.id, 'status', sale.status, 'product', sale.product, 'branch', sale.branch, 'city', sale.city,
                                       'customer_type', sale.customer_type, 'approved_at', sale.approved_at, 'months_paid', sale.months_paid,
                                       'paid_until', case when sale.approved_at is not null then
                                         ((sale.approved_at at time zone 'Africa/Mogadishu')::date + make_interval(months => sale.months_paid))::date end,
                                       'follow_up', (select f.outcome from public.follow_ups f where f.sale_id = sale.id and f.outcome is not null
                                                     order by f.completed_at desc limit 1))
             from sale),
    'leads', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'lead_no', app.lead_number(l.lead_no), 'name', l.full_name, 'status', l.status,
                                                          'outcome', l.outcome) order by l.created_at desc)
                       from public.leads l where l.phone = p_phone), '[]'::jsonb),
    'vouchers', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'code', v.code, 'campaign', vc.name, 'status', v.status) order by v.distributed_at desc nulls last)
                          from public.vouchers v join public.voucher_campaigns vc on vc.id = v.campaign_id where v.customer_phone = p_phone), '[]'::jsonb),
    'campaigns', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'status', r.status, 'sent_at', r.sent_at) order by r.sent_at desc)
                           from public.whatsapp_campaign_recipients r join public.whatsapp_campaigns c on c.id = r.campaign_id
                           where r.phone = p_phone and r.sent_at is not null), '[]'::jsonb),
    'opted_out', exists (select 1 from public.whatsapp_opt_outs o where o.phone = p_phone and o.removed_at is null))
$$;

-- ---------------------------------------------------------------------------
-- The webhook (service_role only, T-68): keep one customer message
-- ---------------------------------------------------------------------------
-- p: { phone (digits as Meta sends), meta_id, kind, body, media_id, mime, filename, at, name }. A message Meta sends
-- again is kept once. Returns the conversation id (null when the number is not valid).
create or replace function public.whatsapp_inbound_message(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text := '+' || regexp_replace(coalesce(p ->> 'phone', ''), '\D', '', 'g');
  v_kind text := coalesce(p ->> 'kind', 'unsupported');
  v_body text := left(nullif(p ->> 'body', ''), 4096);
  v_at timestamptz;
  v_c public.whatsapp_conversations;
  v_media text := nullif(p ->> 'media_id', '');
begin
  if v_phone !~ '^\+[1-9][0-9]{7,14}$' then return null; end if;
  if v_kind not in ('text', 'image', 'audio', 'video', 'document', 'sticker', 'location', 'contacts', 'button', 'interactive', 'reaction') then
    v_kind := 'unsupported';
  end if;
  if v_media is not null and v_media !~ '^[0-9A-Za-z_.-]{1,100}$' then v_media := null; end if;
  begin
    v_at := least(coalesce(nullif(p ->> 'at', '')::timestamptz, now()), now());
  exception when others then
    v_at := now();
  end;
  if nullif(p ->> 'meta_id', '') is not null and exists (select 1 from public.whatsapp_messages where meta_message_id = left(p ->> 'meta_id', 200)) then
    return (select conversation_id from public.whatsapp_messages where meta_message_id = left(p ->> 'meta_id', 200));
  end if;

  insert into public.whatsapp_conversations (phone, profile_name, last_message_at)
  values (v_phone, left(nullif(btrim(p ->> 'name'), ''), 100), v_at)
  on conflict (phone) do update set profile_name = coalesce(left(nullif(btrim(excluded.profile_name), ''), 100), public.whatsapp_conversations.profile_name)
  returning * into v_c;

  insert into public.whatsapp_messages (conversation_id, direction, kind, body, media_id, media_mime, media_name, meta_message_id, created_at)
  values (v_c.id, 'in', v_kind, v_body, v_media, left(nullif(p ->> 'mime', ''), 100), left(nullif(p ->> 'filename', ''), 200),
          left(nullif(p ->> 'meta_id', ''), 200), v_at);

  update public.whatsapp_conversations
     set last_message_at = greatest(last_message_at, v_at), last_inbound_at = greatest(coalesce(last_inbound_at, v_at), v_at),
         last_preview = app.whatsapp_preview(v_kind, v_body), unread_count = unread_count + 1,
         status = case when status in ('waiting', 'resolved') then 'open' else status end
   where id = v_c.id;
  if v_c.status in ('waiting', 'resolved') then
    insert into public.whatsapp_conversation_events (conversation_id, action, details, actor_id) values (v_c.id, 'reopened', '{}'::jsonb, null);
  end if;

  -- The person handling it is told once per batch (answer 6): not again until they have opened it.
  if v_c.assigned_to is not null and (v_c.notified_at is null or v_c.notified_at <= coalesce(v_c.seen_at, '-infinity'::timestamptz)) then
    perform app.notify(v_c.assigned_to, 'wa_inbox_message', 'whatsapp_conversations', v_c.id,
                       jsonb_build_object('customer', coalesce(app.whatsapp_contact_name(v_phone, v_c.profile_name), '—')));
    update public.whatsapp_conversations set notified_at = now() where id = v_c.id;
  end if;

  insert into public.whatsapp_webhook_log (kind, matched) values ('message', true);
  update public.whatsapp_config set last_status_at = now() where id;
  return v_c.id;
end;
$$;

-- Statuses from Meta now also cover Inbox replies (W5 logic for campaign messages unchanged).
create or replace function public.whatsapp_status_update(p_message_id text, p_status text, p_at timestamptz, p_code text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_r public.whatsapp_campaign_recipients;
  v_m public.whatsapp_messages;
  v_rank int := case p_status when 'sent' then 1 when 'delivered' then 2 when 'read' then 3 else 0 end;
  v_now_rank int;
  v_at timestamptz := least(coalesce(p_at, now()), now());
begin
  if p_status is null or p_status not in ('sent', 'delivered', 'read', 'failed') or coalesce(p_message_id, '') = '' then return false; end if;
  select * into v_r from public.whatsapp_campaign_recipients where meta_message_id = left(p_message_id, 200) for update;
  if v_r.id is null then
    select * into v_m from public.whatsapp_messages where meta_message_id = left(p_message_id, 200) and direction = 'out' for update;
  end if;
  insert into public.whatsapp_webhook_log (kind, meta_message_id, status, error_code, matched)
  values ('status', left(p_message_id, 200), p_status, left(p_code, 20), v_r.id is not null or v_m.id is not null);
  update public.whatsapp_config set last_status_at = now() where id;

  if v_m.id is not null then
    v_now_rank := case v_m.status when 'sent' then 1 when 'delivered' then 2 when 'read' then 3 else 0 end;
    if p_status = 'failed' then
      if v_m.status in ('accepted', 'sent') then
        update public.whatsapp_messages set status = 'failed', status_at = v_at, error_category = 'provider', error_code = left(p_code, 20) where id = v_m.id;
      end if;
    elsif v_m.status in ('accepted', 'sent', 'delivered', 'read') and v_rank > v_now_rank then
      update public.whatsapp_messages set status = p_status, status_at = v_at where id = v_m.id;
    end if;
    return true;
  end if;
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

-- ---------------------------------------------------------------------------
-- People: list, open, take, assign, status, notes, replies, opt-out, media
-- ---------------------------------------------------------------------------
-- The list: tab mine · new · all (all = managers); optional status; search by name or 4+ digits of the number.
create or replace function public.whatsapp_inbox_list(p_tab text, p_status text default null, p_q text default '')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_manager boolean;
  v_digits text := regexp_replace(coalesce(p_q, ''), '\D', '', 'g');
  v_text text := lower(btrim(coalesce(p_q, '')));
begin
  perform app.require_whatsapp('whatsapp.inbox');
  v_manager := app.has_permission('whatsapp.inbox_assign');
  if p_tab is null or p_tab not in ('mine', 'new', 'all') or (p_tab = 'all' and not v_manager) then raise exception 'WA_INBOX_TAB'; end if;
  if p_status is not null and p_status not in ('new', 'open', 'waiting', 'resolved') then raise exception 'WA_INBOX_STATUS'; end if;
  if v_digits like '0%' then v_digits := substr(v_digits, 2); end if;
  return jsonb_build_object(
    'counts', jsonb_build_object(
      'new', (select count(*) from public.whatsapp_conversations where status = 'new'),
      'mine', (select count(*) from public.whatsapp_conversations where assigned_to = auth.uid() and status in ('open', 'waiting')),
      'mine_unread', (select count(*) from public.whatsapp_conversations where assigned_to = auth.uid() and unread_count > 0)),
    'rows', coalesce((
      select jsonb_agg(r order by (r ->> 'last_message_at') desc)
      from (
        select jsonb_build_object('id', c.id, 'phone', c.phone, 'name', app.whatsapp_contact_name(c.phone, c.profile_name), 'status', c.status,
                                  'assigned_to', c.assigned_to, 'assigned_name', u.full_name, 'last_message_at', c.last_message_at,
                                  'last_inbound_at', c.last_inbound_at, 'preview', c.last_preview, 'unread', c.unread_count) as r
        from public.whatsapp_conversations c
        left join public.user_profiles u on u.id = c.assigned_to
        where app.whatsapp_conversation_visible(c.assigned_to)
          and (p_tab <> 'mine' or c.assigned_to = auth.uid())
          and (p_tab <> 'new' or c.status = 'new')
          and (p_status is null or c.status = p_status)
          and (v_text = '' or (length(v_digits) >= 4 and c.phone like '%' || v_digits || '%')
               or lower(coalesce(app.whatsapp_contact_name(c.phone, c.profile_name), '')) like '%' || v_text || '%')
        order by c.last_message_at desc
        limit 200) x), '[]'::jsonb));
end;
$$;

-- One conversation: its messages (with our campaign messages to the number), history, notes, the 24-hour window and
-- what our records say about the number.
create or replace function public.whatsapp_inbox_get(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_c public.whatsapp_conversations;
begin
  perform app.require_whatsapp('whatsapp.inbox');
  select * into v_c from public.whatsapp_conversations where id = p_id;
  if not found or not app.whatsapp_conversation_visible(v_c.assigned_to) then return null; end if;
  return jsonb_build_object(
    'conversation', to_jsonb(v_c) || jsonb_build_object(
      'name', app.whatsapp_contact_name(v_c.phone, v_c.profile_name),
      'assigned_name', (select full_name from public.user_profiles where id = v_c.assigned_to),
      'window_ends_at', v_c.last_inbound_at + interval '24 hours',
      'can_reply', v_c.assigned_to = auth.uid() and v_c.last_inbound_at > now() - interval '24 hours',
      'mine', v_c.assigned_to = auth.uid()),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'direction', m.direction, 'kind', m.kind, 'body', m.body,
                                                             'has_media', m.media_id is not null, 'media_name', m.media_name, 'status', m.status,
                                                             'error_category', m.error_category, 'at', m.created_at, 'by', u.full_name)
                                          order by m.created_at, m.id)
                          from public.whatsapp_messages m left join public.user_profiles u on u.id = m.sent_by
                          where m.conversation_id = v_c.id), '[]'::jsonb),
    'campaign_messages', coalesce((select jsonb_agg(jsonb_build_object('campaign', c.name, 'campaign_id', c.id, 'at', r.sent_at, 'status', r.status,
                                                                      'header', t.header, 'body', t.body, 'footer', t.footer, 'vars', r.vars)
                                                   order by r.sent_at)
                                   from public.whatsapp_campaign_recipients r join public.whatsapp_campaigns c on c.id = r.campaign_id
                                   join public.whatsapp_templates t on t.id = c.template_id
                                   where r.phone = v_c.phone and r.sent_at is not null), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'action', e.action, 'details', e.details, 'note', e.note, 'at', e.occurred_at,
                                                           'actor', u.full_name,
                                                           'to', case when e.action = 'assigned' then (select full_name from public.user_profiles where id::text = e.details ->> 'to') end)
                                        order by e.occurred_at)
                        from public.whatsapp_conversation_events e left join public.user_profiles u on u.id = e.actor_id
                        where e.conversation_id = v_c.id), '[]'::jsonb),
    'context', app.whatsapp_contact_context(v_c.phone));
end;
$$;

-- Opened by the person handling it: nothing unread any more. Returns the newest customer message id so the app can
-- mark it read at Meta (answer 5); null for anyone else.
create or replace function public.whatsapp_inbox_seen(p_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.whatsapp_conversations;
begin
  perform app.require_whatsapp('whatsapp.inbox');
  select * into v_c from public.whatsapp_conversations where id = p_id for update;
  if not found or v_c.assigned_to is distinct from auth.uid() then return null; end if;
  update public.whatsapp_conversations set unread_count = 0, seen_at = now() where id = p_id;
  if v_c.unread_count = 0 then return null; end if;
  return (select m.meta_message_id from public.whatsapp_messages m
          where m.conversation_id = p_id and m.direction = 'in' and m.meta_message_id is not null order by m.created_at desc limit 1);
end;
$$;

-- Take a New conversation; a manager may take over any conversation.
create or replace function public.whatsapp_inbox_take(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.whatsapp_conversations;
begin
  perform app.require_whatsapp('whatsapp.inbox');
  select * into v_c from public.whatsapp_conversations where id = p_id for update;
  if not found or not app.whatsapp_conversation_visible(v_c.assigned_to) then raise exception 'WA_NOT_FOUND'; end if;
  if v_c.assigned_to = auth.uid() then return; end if;
  if v_c.assigned_to is not null and not app.has_permission('whatsapp.inbox_assign') then raise exception 'WA_INBOX_TAKEN'; end if;
  update public.whatsapp_conversations
     set assigned_to = auth.uid(), assigned_at = now(), status = case when status = 'new' then 'open' else status end, notified_at = null, seen_at = null
   where id = p_id;
  perform app.whatsapp_conversation_event(p_id, 'taken', jsonb_build_object('from', v_c.assigned_to));
end;
$$;

-- Assign to someone who may answer the Inbox (managers only); null hands it back to New.
create or replace function public.whatsapp_inbox_assign(p_id uuid, p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.whatsapp_conversations;
begin
  perform app.require_whatsapp('whatsapp.inbox_assign');
  select * into v_c from public.whatsapp_conversations where id = p_id for update;
  if not found then raise exception 'WA_NOT_FOUND'; end if;
  if p_user is not null and not exists (select 1 from app.users_with_permission('whatsapp.inbox') u where u = p_user) then
    raise exception 'WA_INBOX_PERSON';
  end if;
  if v_c.assigned_to is not distinct from p_user then return; end if;
  if p_user is null then
    update public.whatsapp_conversations set assigned_to = null, assigned_at = null, status = 'new', notified_at = null, seen_at = null where id = p_id;
    perform app.whatsapp_conversation_event(p_id, 'unassigned', jsonb_build_object('from', v_c.assigned_to));
    return;
  end if;
  update public.whatsapp_conversations
     set assigned_to = p_user, assigned_at = now(), status = case when status = 'new' then 'open' else status end, notified_at = now(), seen_at = null
   where id = p_id;
  perform app.whatsapp_conversation_event(p_id, 'assigned', jsonb_build_object('from', v_c.assigned_to, 'to', p_user));
  if p_user is distinct from auth.uid() then
    perform app.notify(p_user, 'wa_inbox_assigned', 'whatsapp_conversations', p_id,
                       jsonb_build_object('customer', coalesce(app.whatsapp_contact_name(v_c.phone, v_c.profile_name), '—')));
  end if;
end;
$$;

-- Open · Waiting for Customer · Resolved, by the person handling it or a manager.
create or replace function public.whatsapp_inbox_status(p_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.whatsapp_conversations;
begin
  perform app.require_whatsapp('whatsapp.inbox');
  if p_status is null or p_status not in ('open', 'waiting', 'resolved') then raise exception 'WA_INBOX_STATUS'; end if;
  select * into v_c from public.whatsapp_conversations where id = p_id for update;
  if not found or not app.whatsapp_conversation_visible(v_c.assigned_to) then raise exception 'WA_NOT_FOUND'; end if;
  if v_c.assigned_to is null then raise exception 'WA_INBOX_TAKE_FIRST'; end if;
  if v_c.assigned_to <> auth.uid() and not app.has_permission('whatsapp.inbox_assign') then raise exception 'WA_INBOX_TAKEN'; end if;
  if v_c.status = p_status then return; end if;
  update public.whatsapp_conversations set status = p_status where id = p_id;
  perform app.whatsapp_conversation_event(p_id, 'status', jsonb_build_object('from', v_c.status, 'to', p_status));
end;
$$;

-- An internal note (never sent to the customer).
create or replace function public.whatsapp_inbox_note(p_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.whatsapp_conversations;
  v_note text := btrim(coalesce(p_note, ''));
begin
  perform app.require_whatsapp('whatsapp.inbox');
  if length(v_note) not between 1 and 2000 then raise exception 'WA_INBOX_NOTE'; end if;
  select * into v_c from public.whatsapp_conversations where id = p_id;
  if not found or not app.whatsapp_conversation_visible(v_c.assigned_to) then raise exception 'WA_NOT_FOUND'; end if;
  perform app.whatsapp_conversation_event(p_id, 'note', '{}'::jsonb, v_note);
end;
$$;

-- Before a reply goes to Meta: only the person handling it, within 24 hours of the customer's last message, text only.
-- Returns the new message id and the number to send to.
create or replace function public.whatsapp_inbox_reply_prepare(p_id uuid, p_text text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.whatsapp_conversations;
  v_text text := btrim(coalesce(p_text, ''));
  v_id uuid;
begin
  perform app.require_whatsapp('whatsapp.inbox');
  if length(v_text) not between 1 and 4096 then raise exception 'WA_INBOX_TEXT'; end if;
  select * into v_c from public.whatsapp_conversations where id = p_id for update;
  if not found or not app.whatsapp_conversation_visible(v_c.assigned_to) then raise exception 'WA_NOT_FOUND'; end if;
  if v_c.assigned_to is distinct from auth.uid() then raise exception 'WA_INBOX_NOT_YOURS'; end if;
  if v_c.last_inbound_at is null or v_c.last_inbound_at <= now() - interval '24 hours' then raise exception 'WA_INBOX_WINDOW'; end if;
  insert into public.whatsapp_messages (conversation_id, direction, kind, body, status, status_at, sent_by)
  values (p_id, 'out', 'text', v_text, 'sending', now(), auth.uid())
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'phone', v_c.phone);
end;
$$;

-- What Meta answered for a reply (only its sender records it).
create or replace function public.whatsapp_inbox_reply_result(p_message uuid, p_ok boolean, p_meta_id text, p_http int, p_category text, p_code text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m public.whatsapp_messages;
begin
  perform app.require_whatsapp('whatsapp.inbox');
  select * into v_m from public.whatsapp_messages where id = p_message for update;
  if not found or v_m.sent_by is distinct from auth.uid() or v_m.status <> 'sending' then raise exception 'WA_NOT_FOUND'; end if;
  insert into public.whatsapp_api_log (operation, ok, http_status, error_category, error_code, meta_message_id, details, actor_id)
  values ('inbox_reply', coalesce(p_ok, false), p_http, case when p_ok then null else coalesce(p_category, 'unknown') end, left(p_code, 20),
          left(p_meta_id, 200), jsonb_build_object('conversation_id', v_m.conversation_id), auth.uid());
  if p_ok and coalesce(p_meta_id, '') <> '' then
    update public.whatsapp_messages set status = 'accepted', status_at = now(), meta_message_id = left(p_meta_id, 200) where id = p_message;
    update public.whatsapp_conversations
       set last_outbound_at = now(), last_message_at = now(), last_preview = app.whatsapp_preview('text', v_m.body)
     where id = v_m.conversation_id;
  else
    update public.whatsapp_messages set status = 'failed', status_at = now(), error_category = left(coalesce(p_category, 'unknown'), 30),
           error_code = left(p_code, 20)
     where id = p_message;
  end if;
end;
$$;

-- Customer Asked to Stop (answer 7): opted out like any other opt-out.
create or replace function public.whatsapp_inbox_opt_out(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.whatsapp_conversations;
begin
  perform app.require_whatsapp('whatsapp.inbox');
  select * into v_c from public.whatsapp_conversations where id = p_id;
  if not found or not app.whatsapp_conversation_visible(v_c.assigned_to) then raise exception 'WA_NOT_FOUND'; end if;
  if v_c.phone !~ '^\+252[1-9][0-9]{6,8}$' then raise exception 'WA_INBOX_PHONE'; end if;
  if exists (select 1 from public.whatsapp_opt_outs where phone = v_c.phone and removed_at is null) then raise exception 'WA_ALREADY_OPTED_OUT'; end if;
  insert into public.whatsapp_opt_outs (phone, reason, note, added_by) values (v_c.phone, 'customer_asked', 'From the WhatsApp Inbox', auth.uid());
  perform app.whatsapp_conversation_event(p_id, 'opt_out', '{}'::jsonb);
  perform app.log_activity('whatsapp.opt_out', 'whatsapp_conversations', p_id, jsonb_build_object('reason', 'customer_asked'));
end;
$$;

-- A customer's photo / voice note / document: its Meta media id, only for people who may see the conversation.
create or replace function public.whatsapp_inbox_media(p_message uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_out jsonb;
begin
  perform app.require_whatsapp('whatsapp.inbox');
  select jsonb_build_object('media_id', m.media_id, 'mime', m.media_mime, 'name', m.media_name) into v_out
  from public.whatsapp_messages m join public.whatsapp_conversations c on c.id = m.conversation_id
  where m.id = p_message and m.media_id is not null and app.whatsapp_conversation_visible(c.assigned_to);
  return v_out;
end;
$$;

-- People who may answer the Inbox (for Assign).
create or replace function public.whatsapp_inbox_people()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_whatsapp('whatsapp.inbox_assign');
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name) order by p.full_name)
                   from public.user_profiles p where p.id in (select u from app.users_with_permission('whatsapp.inbox') u)), '[]'::jsonb);
end;
$$;

revoke all on function app.whatsapp_conversation_visible(uuid), app.whatsapp_conversation_event(uuid, text, jsonb, text), app.whatsapp_preview(text, text),
  app.whatsapp_contact_name(text, text), app.whatsapp_contact_context(text) from public, anon;
grant execute on function app.whatsapp_conversation_visible(uuid) to authenticated;
-- Webhook: service_role only (T-68).
revoke execute on function public.whatsapp_inbound_message(jsonb) from public, anon, authenticated;
grant execute on function public.whatsapp_inbound_message(jsonb) to service_role;
-- People.
revoke execute on function public.whatsapp_inbox_list(text, text, text), public.whatsapp_inbox_get(uuid), public.whatsapp_inbox_seen(uuid),
  public.whatsapp_inbox_take(uuid), public.whatsapp_inbox_assign(uuid, uuid), public.whatsapp_inbox_status(uuid, text), public.whatsapp_inbox_note(uuid, text),
  public.whatsapp_inbox_reply_prepare(uuid, text), public.whatsapp_inbox_reply_result(uuid, boolean, text, int, text, text), public.whatsapp_inbox_opt_out(uuid),
  public.whatsapp_inbox_media(uuid), public.whatsapp_inbox_people()
  from public, anon, authenticated, service_role;
grant execute on function public.whatsapp_inbox_list(text, text, text), public.whatsapp_inbox_get(uuid), public.whatsapp_inbox_seen(uuid),
  public.whatsapp_inbox_take(uuid), public.whatsapp_inbox_assign(uuid, uuid), public.whatsapp_inbox_status(uuid, text), public.whatsapp_inbox_note(uuid, text),
  public.whatsapp_inbox_reply_prepare(uuid, text), public.whatsapp_inbox_reply_result(uuid, boolean, text, int, text, text), public.whatsapp_inbox_opt_out(uuid),
  public.whatsapp_inbox_media(uuid), public.whatsapp_inbox_people()
  to authenticated;
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20270103090000', 'whatsapp_inbox');

commit;

select 'Applied 20270103090000_whatsapp_inbox successfully' as result;
