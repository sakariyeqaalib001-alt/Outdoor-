-- =====================================================================================
-- Sogasho Outdoor — database change 20261203090000_follow_up
-- HOW TO APPLY: Supabase → your project → SQL Editor → New query → paste this WHOLE file → Run.
-- Safe: runs all-or-nothing, refuses to run twice, and records itself as applied.
-- Generated from supabase/migrations/20261203090000_follow_up.sql — do not edit; run "npm run db:sql-editor".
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
  if exists (select 1 from supabase_migrations.schema_migrations where version = '20261203090000') then
    raise exception 'Already applied: 20261203090000_follow_up. Nothing was changed.';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '20261107090000') then
    raise exception 'Apply 20261107090000_refunds first. Nothing was changed.';
  end if;
end
$sogasho_guard$;

-- ---------------------------------- change starts ----------------------------------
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
-- ----------------------------------- change ends -----------------------------------

insert into supabase_migrations.schema_migrations (version, name) values ('20261203090000', 'follow_up');

commit;

select 'Applied 20261203090000_follow_up successfully' as result;
