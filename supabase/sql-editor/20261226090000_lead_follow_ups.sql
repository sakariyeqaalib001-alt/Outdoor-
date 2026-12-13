-- =====================================================================================
-- Sogasho Outdoor — database change 20261226090000_lead_follow_ups
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261226090000_lead_follow_ups.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261226090000') then
    raise exception 'Already applied: 20261226090000_lead_follow_ups. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261225090000') then
    raise exception 'Apply 20261225090000_leads first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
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
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261226090000', 'lead_follow_ups');

commit;

select 'Applied 20261226090000_lead_follow_ups successfully' as result;
