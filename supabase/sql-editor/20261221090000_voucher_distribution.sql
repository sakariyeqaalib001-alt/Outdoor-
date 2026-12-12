-- =====================================================================================
-- Sogasho Outdoor — database change 20261221090000_voucher_distribution
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261221090000_voucher_distribution.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261221090000') then
    raise exception 'Already applied: 20261221090000_voucher_distribution. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261220100000') then
    raise exception 'Apply 20261220100000_voucher_all_customers first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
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
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261221090000', 'voucher_distribution');

commit;

select 'Applied 20261221090000_voucher_distribution successfully' as result;
